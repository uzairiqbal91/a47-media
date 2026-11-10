import { createServiceClient } from '@/lib/supabase/service'
import { buildSeedreamCarouselEditPrompt, seedreamEditSelectionSchema, seedreamBoundingBoxSelectionSchema } from '@/lib/content/carousel-seedream-edit'
import { persistSeedreamCarouselEditResult } from '@/lib/content/edit-seedream-carousel-variant'
import { applySeedreamCarouselEdit } from '@/lib/content/apply-seedream-carousel-edit'
import { persistSeedreamAiImageEditResult } from './persist-seedream-ai-image-edit'
import { seedreamEditSourceForVendor, submitSeedreamTargetedEdit, SeedreamTargetedEditError } from './seedream-targeted-edit'
import { assertSeedreamLayerRuntimeSafe, seedreamLayerProviderConcurrency } from './seedream-layer-runtime'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceImages } from '@/lib/costs/vendor-rates'

export async function processSeedreamImageEditStep(input: { editId: string; workflowRunId: string }) {
  'use step'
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
    let providerResponse = job.provider_response as { url?: string } | null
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
    if (!providerResponse?.url) throw new Error('Seedream edit persistence has no provider result.')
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
        resultUrl: providerResponse.url,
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
        resultUrl: providerResponse.url,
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
    return { editId: job.id, status: 'ready', resultVariantId, resultImageGenerationId }
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason)
    if (checkpointed) {
      const { error: persistenceError } = await client.from('seedream_image_edits')
        .update({ status: 'persistence_incomplete', error_message: message.slice(0, 2000) })
        .eq('id', job.id).eq('claim_token', job.claim_token)
      if (persistenceError) throw new Error(`Edit persistence recovery checkpoint failed: ${persistenceError.message}`)
      return { editId: job.id, status: 'persistence_incomplete' }
    }
    if (reason instanceof SeedreamTargetedEditError && reason.outcome === 'rejected') {
      const { error: releaseError } = await client.rpc('release_seedream_image_edit', {
        p_edit_id: job.id,
        p_claim_token: job.claim_token,
        p_reason: message,
      })
      if (releaseError) throw new Error(`Edit reservation release failed: ${releaseError.message}`)
      return { editId: job.id, status: 'failed' }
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
