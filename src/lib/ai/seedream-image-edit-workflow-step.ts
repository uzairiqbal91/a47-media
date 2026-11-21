import type { SupabaseClient } from '@supabase/supabase-js'

import { createServiceClient } from '@/lib/supabase/service'
import { buildSeedreamCarouselEditPrompt, seedreamEditSelectionSchema, seedreamBoundingBoxSelectionSchema } from '@/lib/content/carousel-seedream-edit'
import { persistSeedreamCarouselEditResult } from '@/lib/content/edit-seedream-carousel-variant'
import { applySeedreamCarouselEdit } from '@/lib/content/apply-seedream-carousel-edit'
import { persistSeedreamAiImageEditResult } from './persist-seedream-ai-image-edit'
import { seedreamEditSourceForVendor, submitSeedreamTargetedEdit, SeedreamTargetedEditError } from './seedream-targeted-edit'
import { assertSeedreamLayerRuntimeSafe, seedreamLayerProviderConcurrency } from './seedream-layer-runtime'
import { IMAGE_EDIT_FALLBACK_MODELS, ImageEditFallbackExhaustedError, anyEditorRefused, runImageEditFallback, type ImageEditFallbackModel } from './image-edit-fallback'
import { STORAGE_BUCKET } from './ai-image-models'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceImages } from '@/lib/costs/vendor-rates'
import { safeFetch } from '@/lib/net/safe-fetch'
import { ALL_EDITORS_REFUSED_PREFIX, BACKUPS_FAILED_PREFIX } from '@/lib/content/slide-edit-card'

type EditJob = Record<string, any> & { id: string; claim_token: string }
type ProviderResponse = { url?: string; model?: string; fell_back_from?: string; seedream_refusal?: string; storage_path?: string } | null


/** A step's own function budget is 300 s; the fallback editors stop starting new calls before this. */
const FALLBACK_STEP_BUDGET_MS = 270_000
/** ENG-2231 — a step's whole function budget: the saved edit's people checks must finish well inside it. */
const STEP_FUNCTION_BUDGET_MS = 300_000
const FALLBACK_SOURCE_MAX_BYTES = 30 * 1024 * 1024

function fallbackModelFor(id: string | undefined): ImageEditFallbackModel | undefined {
  return IMAGE_EDIT_FALLBACK_MODELS.find((model) => model.id === id)
}

/**
 * From a checkpointed provider answer to a finished edit: persist the picture, put a carousel edit
 * in use, settle the reservation. Shared by the Seedream step and the ENG-2027 fallback step, so a
 * fallback edit is saved, switched in and charged exactly like a Seedream one.
 */
async function persistClaimedEdit(client: SupabaseClient, job: EditJob, checkpointed: ProviderResponse, stepDeadlineAt: number) {
  if (!checkpointed?.url) throw new Error('Seedream edit persistence has no provider result.')
  let resultUrl: string = checkpointed.url
  // ENG-2027 — a fallback picture sits in our own bucket: a resume re-signs it, so a retry after the
  // checkpointed 24-hour link expired still finds the picture.
  if (checkpointed.storage_path) {
    const { data: signed, error: signError } = await client.storage.from(STORAGE_BUCKET).createSignedUrl(checkpointed.storage_path, 3_600)
    if (signError || !signed?.signedUrl) throw new Error(`The saved fallback edit could not be linked: ${signError?.message ?? 'no link'}`)
    resultUrl = signed.signedUrl
  }
  const editor = fallbackModelFor(checkpointed.model)
  let resultVariantId: string | null = null
  let resultImageGenerationId: string | null = null
  if (job.source_kind === 'carousel_slide') {
    const { data: sourceVariant, error: sourceError } = await client.from('content_render_variants')
      .select('content_output_id').eq('id', job.source_variant_id).single()
    if (sourceError || !sourceVariant) throw new Error('Source carousel render could not be reauthorized.')
    const variant = await persistSeedreamCarouselEditResult({
      client, workspaceId: job.workspace_id, contentOutputId: sourceVariant.content_output_id,
      resultVariantId: job.id,
      sourceVariantId: job.source_variant_id, slideIndex: job.source_slide_number - 1,
      instruction: job.instruction, selection: seedreamEditSelectionSchema.parse(job.selection),
      protectedAreas: job.protected_areas.map((area: unknown) => seedreamBoundingBoxSelectionSchema.parse(area)),
      resultUrl,
      ...(editor ? { editor } : {}),
      stepDeadlineAt,
    })
    resultVariantId = variant.id
  } else if (job.source_kind === 'ai_image') {
    const { data: sourceImage, error: sourceError } = await client.from('ai_image_generations')
      .select('*')
      .eq('id', job.source_image_generation_id)
      .eq('publisher_id', job.publisher_id)
      .eq('status', 'completed')
      .is('deleted_at', null)
      .single()
    if (sourceError || !sourceImage?.image_url) throw new Error('Source AI image could not be reauthorized.')
    const resultImage = await persistSeedreamAiImageEditResult({
      client,
      editId: job.id,
      publisherId: job.publisher_id,
      source: sourceImage,
      instruction: job.instruction,
      resultUrl,
      ...(editor ? { editorModel: editor.id } : {}),
    })
    resultImageGenerationId = resultImage.id
  } else {
    throw new Error('Seedream edit source kind is invalid.')
  }
  const { data: resultCheckpoint, error: resultError } = await client.from('seedream_image_edits').update({
    result_variant_id: resultVariantId,
    result_image_generation_id: resultImageGenerationId,
  })
    .eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'persisting').select('id').maybeSingle()
  if (resultError || !resultCheckpoint) throw new Error(`Edit result checkpoint failed: ${resultError?.message ?? 'claim lost'}`)
  // ENG-2010 — put the edited slide in use (stacked on the version showing) BEFORE the edit reads
  // `ready`, so whoever sees it ready also sees whether it is showing. Never throws: the edit is
  // made either way, and a version kept aside says why.
  if (resultVariantId) {
    await applySeedreamCarouselEdit(client, { editId: job.id, resultVariantId, actorUserId: job.publisher_id ?? null })
  }
  const { error: settleError } = await client.rpc('settle_seedream_image_edit', { p_edit_id: job.id, p_claim_token: job.claim_token })
  if (settleError) throw new Error(`Edit settlement failed: ${settleError.message}`)
  return { editId: job.id, status: 'ready' as const, resultVariantId, resultImageGenerationId }
}

/** A failure AFTER the provider answer was checkpointed: the picture exists, so resume, never refund. */
async function markPersistenceIncomplete(client: SupabaseClient, job: EditJob, message: string) {
  const { error } = await client.from('seedream_image_edits')
    .update({ status: 'persistence_incomplete', error_message: message.slice(0, 2000) })
    .eq('id', job.id).eq('claim_token', job.claim_token)
  if (error) throw new Error(`Edit persistence recovery checkpoint failed: ${error.message}`)
  return { editId: job.id, status: 'persistence_incomplete' as const }
}

async function releaseEdit(client: SupabaseClient, job: EditJob, reason: string) {
  const { error } = await client.rpc('release_seedream_image_edit', {
    p_edit_id: job.id,
    p_claim_token: job.claim_token,
    p_reason: reason,
  })
  if (error) throw new Error(`Edit reservation release failed: ${error.message}`)
  return { editId: job.id, status: 'failed' as const }
}

export async function processSeedreamImageEditStep(input: { editId: string; workflowRunId: string }) {
  'use step'
  const stepStartedAt = Date.now()
  const { originEnv } = assertSeedreamLayerRuntimeSafe()
  const client = await createServiceClient()
  const { data: claims, error: claimError } = await client.rpc('claim_seedream_image_edit_by_id', {
    p_edit_id: input.editId, p_workflow_run_id: input.workflowRunId, p_origin_env: originEnv,
    p_provider_concurrency_limit: seedreamLayerProviderConcurrency(),
  })
  if (claimError) throw new Error(`Seedream edit claim failed: ${claimError.message}`)
  const claim = Array.isArray(claims) ? claims[0] : claims
  if (!claim) {
    const { data } = await client.from('seedream_image_edits').select('status').eq('id', input.editId).maybeSingle()
    return { editId: input.editId, status: String(data?.status ?? 'queued') }
  }
  const { data: job, error } = await client.from('seedream_image_edits').select('*')
    .eq('id', input.editId).eq('claim_token', claim.claim_token).single()
  if (error || !job) throw new Error('Claimed Seedream edit could not be loaded.')
  let checkpointed = Boolean(job.provider_response)
  try {
    // rpc-trycatch-ok: checked settlement errors use the shared recovery path below.
    let providerResponse = job.provider_response as ProviderResponse
    if (!claim.resume_persistence) {
      // Signed BEFORE the "sent" mark (as the layer queue does): a picture that cannot be signed is
      // a refused edit with nothing sent, and the row never claims a request went out.
      const vendorSourceUrl = await seedreamEditSourceForVendor(job.source_image_url)
      const { data: submitted, error: submittedError } = await client.from('seedream_image_edits').update({
        provider_submitted_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing').select('id').maybeSingle()
      if (submittedError || !submitted) throw new Error(`Provider submission checkpoint failed: ${submittedError?.message ?? 'claim lost'}`)
      const selection = seedreamEditSelectionSchema.parse(job.selection)
      const protectedAreas = Array.isArray(job.protected_areas)
        ? job.protected_areas.map((area: unknown) => seedreamBoundingBoxSelectionSchema.parse(area)) : []
      const result = await submitSeedreamTargetedEdit({
        vendorSourceUrl,
        prompt: buildSeedreamCarouselEditPrompt({ selection, instruction: job.instruction, protectedAreas }),
        size: job.size,
      })
      providerResponse = { url: result.url }
      // ENG-1141 — the edit is billed once BytePlus returns it; keyed on the edit so a resume is one row.
      recordVendorCost({
        provider: 'byteplus',
        operation: 'image_edit',
        ...priceImages('byteplus', 'seedreamEdit'),
        externalId: `seedream_edit:${job.id}`,
        units: { model: result.model ?? null, images: 1, size: job.size },
        attribution: { workspaceId: job.workspace_id ?? null, publisherId: job.publisher_id ?? null },
      })
      const { data: checkpoint, error: checkpointError } = await client.from('seedream_image_edits').update({
        status: 'persisting', provider_response: providerResponse,
        provider_urls_expire_at: new Date(Date.now() + 86_400_000).toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing').select('id').maybeSingle()
      if (checkpointError || !checkpoint) throw new Error(`Provider response checkpoint failed: ${checkpointError?.message ?? 'claim lost'}`)
      checkpointed = true
    }
    return await persistClaimedEdit(client, job, providerResponse, stepStartedAt + STEP_FUNCTION_BUDGET_MS)
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason)
    if (checkpointed) return markPersistenceIncomplete(client, job, message)
    if (reason instanceof SeedreamTargetedEditError && reason.outcome === 'rejected') {
      // ENG-2027 — a CONTENT refusal goes to the fallback editors (Andre's written exception to the
      // no-provider-shopping rule, edits only). The row stays `processing` under this claim, so the
      // fallback step can still release it; nothing else here changes.
      if (reason.contentRefused) {
        return { editId: job.id, status: 'content_refused' as const, claimToken: job.claim_token as string, refusal: message }
      }
      return releaseEdit(client, job, message)
    }
    const { error: unknownError } = await client.rpc('mark_seedream_image_edit_unknown', {
      p_edit_id: job.id,
      p_claim_token: job.claim_token,
    })
    if (unknownError) throw new Error(`Edit reconciliation checkpoint failed: ${unknownError.message}`)
    return { editId: job.id, status: 'provider_unknown' }
  }
}

processSeedreamImageEditStep.maxRetries = 0

/**
 * ENG-2027 — Seedream refused the edit on content grounds: try the fallback editors (GPT Image 2.5
 * Flare, then Nano Banana Pro). Its own step, so it gets its own function budget after Seedream's.
 *
 * - A fallback picture is uploaded to private storage and checkpointed (`persisting`, provider
 *   response = a 24-hour signed link + the model that made it) BEFORE it is persisted, so a crash
 *   after that resumes through the Seedream step's persistence path, never re-calls a vendor.
 * - No fallback picture (every editor declined, failed or ran out of time): the hold is released,
 *   as for any refused edit. Nothing reached the person, so no charge stands.
 * - The person pays the quoted edit price either way; A47 absorbs a dearer editor (Andre, 11 Nov).
 */
export async function processImageEditFallbackStep(input: { editId: string; claimToken: string; refusal: string }) {
  'use step'
  const startedAt = Date.now()
  assertSeedreamLayerRuntimeSafe()
  const client = await createServiceClient()
  const { data: job, error } = await client.from('seedream_image_edits').select('*')
    .eq('id', input.editId).eq('claim_token', input.claimToken).maybeSingle()
  if (error) throw new Error(`Fallback edit could not be loaded: ${error.message}`)
  if (!job || job.status !== 'processing') return { editId: input.editId, status: String(job?.status ?? 'lost') }
  // The stale sweep (`reconcile_stale_seedream_image_edits`) takes back a `processing` edit claimed
  // over 6 minutes ago. Seedream's try plus this step can pass that, so the claim is renewed here;
  // this step stops starting vendor calls well inside the next 6 minutes. While it runs, the edit
  // still counts as a provider call in flight (`SEEDREAM_LAYER_PROVIDER_CONCURRENCY`), on purpose.
  const { data: renewed, error: renewError } = await client.from('seedream_image_edits')
    .update({ claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing').select('id').maybeSingle()
  if (renewError) throw new Error(`Fallback edit claim renewal failed: ${renewError.message}`)
  if (!renewed) return { editId: input.editId, status: 'lost' }
  const seedreamReason = `Seedream: ${input.refusal}`.slice(0, 600)
  let checkpointed = false
  try {
    let fallback: Awaited<ReturnType<typeof runImageEditFallback>>
    try {
      const sourceUrl = await seedreamEditSourceForVendor(job.source_image_url)
      const response = await safeFetch(sourceUrl, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`The source picture could not be read (${response.status}).`)
      const source = Buffer.from(await response.arrayBuffer())
      if (source.byteLength === 0 || source.byteLength > FALLBACK_SOURCE_MAX_BYTES) throw new Error('The source picture had an invalid size.')
      fallback = await runImageEditFallback({
        source,
        selection: seedreamEditSelectionSchema.parse(job.selection),
        instruction: job.instruction,
        protectedAreas: Array.isArray(job.protected_areas)
          ? job.protected_areas.map((area: unknown) => seedreamBoundingBoxSelectionSchema.parse(area)) : [],
        deadlineAt: startedAt + FALLBACK_STEP_BUDGET_MS,
        attribution: { workspaceId: job.workspace_id ?? null, publisherId: job.publisher_id ?? null },
      })
    } catch (fallbackError) {
      // The card says "the image AIs would not make this change" only when a backup editor actually
      // DECLINED too; an outage, a timeout or an unreadable picture is said plainly instead.
      if (fallbackError instanceof ImageEditFallbackExhaustedError) {
        const detail = fallbackError.reasons.map((r) => `${r.model}: ${r.reason}`).join('; ')
        return await releaseEdit(client, job, anyEditorRefused(fallbackError.reasons)
          ? `${ALL_EDITORS_REFUSED_PREFIX}. ${seedreamReason}; ${detail}`
          : `${BACKUPS_FAILED_PREFIX} make it. ${seedreamReason}; ${detail}`)
      }
      const message = fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      return await releaseEdit(client, job, `${BACKUPS_FAILED_PREFIX} be given the picture: ${message}. ${seedreamReason}`)
    }
    const extension = fallback.mimeType.includes('jpeg') ? 'jpg' : 'png'
    const path = `edit-fallbacks/${job.id}.${extension}`
    const { error: uploadError } = await client.storage.from(STORAGE_BUCKET).upload(path, fallback.bytes, {
      contentType: fallback.mimeType.includes('jpeg') ? 'image/jpeg' : 'image/png',
      upsert: true,
    })
    if (uploadError) {
      return await releaseEdit(client, job, `The fallback edit by ${fallback.model.label} could not be saved: ${uploadError.message}`)
    }
    const { data: signed, error: signError } = await client.storage.from(STORAGE_BUCKET).createSignedUrl(path, 86_400)
    if (signError || !signed?.signedUrl) {
      return await releaseEdit(client, job, `The fallback edit by ${fallback.model.label} could not be linked: ${signError?.message ?? 'no link'}`)
    }
    const providerResponse: ProviderResponse = {
      url: signed.signedUrl,
      storage_path: path,
      model: fallback.model.id,
      fell_back_from: 'seedream-pro',
      seedream_refusal: input.refusal.slice(0, 500),
    }
    const { data: checkpoint, error: checkpointError } = await client.from('seedream_image_edits').update({
      status: 'persisting', provider_response: providerResponse, model: fallback.model.id,
      provider_urls_expire_at: new Date(Date.now() + 86_400_000).toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing').select('id').maybeSingle()
    if (checkpointError || !checkpoint) throw new Error(`Fallback response checkpoint failed: ${checkpointError?.message ?? 'claim lost'}`)
    checkpointed = true
    return await persistClaimedEdit(client, { ...job, status: 'persisting', provider_response: providerResponse }, providerResponse, startedAt + STEP_FUNCTION_BUDGET_MS)
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason)
    if (checkpointed) return markPersistenceIncomplete(client, job, message)
    // The checkpoint write itself failed: the picture is in storage but the row does not say so.
    // Hold the charge for reconciliation instead of refunding an edit that may be shown.
    const { error: unknownError } = await client.rpc('mark_seedream_image_edit_unknown', {
      p_edit_id: job.id,
      p_claim_token: job.claim_token,
    })
    if (unknownError) throw new Error(`Fallback edit reconciliation checkpoint failed: ${unknownError.message}`)
    return { editId: job.id, status: 'provider_unknown' }
  }
}

processImageEditFallbackStep.maxRetries = 0
