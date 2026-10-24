import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  decomposeSeedreamImage,
  parseSeedreamLayerResponse,
  SeedreamLayerRequestError,
} from './seedream-layer-decomposition'
import { priceSeedreamLayerBundle } from './seedream-layer-pricing'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceSeedreamLayers } from '@/lib/costs/vendor-rates'
import type { SeedreamLayerOriginEnv } from './seedream-layer-runtime'
import { studioUrlForVendorFetch, VendorLinkSigningError } from '@/lib/storage/studio-signed-playback'

const BUCKET = 'image-layer-assets'
const MAX_ASSET_BYTES = 30 * 1024 * 1024
const MAX_BUNDLE_BYTES = 200 * 1024 * 1024
const MAX_ASSETS_PER_INVOCATION = 4
/**
 * ENG-588 — a picture whose link will not sign is retried (a storage hiccup passes), but not for
 * ever: a job still unsigned this long after it was queued, whose PREVIOUS attempt also failed to
 * sign, is released, so its reservation comes back and its slide stops "layering". Nothing was sent,
 * so nothing was charged. A job that waited this long for provider capacity always gets a retry.
 */
export const LAYER_SIGNING_RETRY_WINDOW_MS = 30 * 60_000
/** Starts the `error_message` of a job requeued because its link would not sign: the next attempt reads it. */
export const LAYER_SIGNING_FAILED_MARK = '[link not signed] '

type ClaimedJob = {
  id: string
  publisher_id: string
  source_image_url: string
  prompt: string | null
  size: 'auto' | '1K' | '1.5K' | '2K'
  claim_token: string
  provider_response: unknown
  created_at?: string | null
  error_message?: string | null
}

type LayerClaim = {
  decomposition_id: string
  claim_token: string
  resume_persistence: boolean
}

export type SeedreamLayerProcessingResult = {
  claimed: boolean
  id: string
  status: string
  error?: string
  /** Set when an unclaimed job is now bound to a different workflow run, or to none. */
  ownedElsewhere?: boolean
}

function dimensions(size: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(size)
  if (!match) throw new Error(`Invalid provider size: ${size}`)
  return { width: Number(match[1]), height: Number(match[2]) }
}

function pngHasAlpha(bytes: Uint8Array): boolean {
  const png = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 26 || png.some((byte, index) => bytes[index] !== byte)) return false
  return bytes[25] === 4 || bytes[25] === 6
}

async function persistAssets(client: SupabaseClient, job: ClaimedJob, response: unknown): Promise<boolean> {
  const parsed = parseSeedreamLayerResponse(response)
  const assets = [parsed.base, ...parsed.layers]
  const { data: persisted, error: persistedError } = await client
    .from('image_layer_assets')
    .select('z_index,byte_size')
    .eq('decomposition_id', job.id)
  if (persistedError) throw new Error(`Layer bundle state could not be loaded: ${persistedError.message}`)
  const persistedIndexes = new Set((persisted ?? []).map(row => Number(row.z_index)))
  let totalBytes = (persisted ?? []).reduce((sum, row) => sum + Number(row.byte_size ?? 0), 0)
  const pending = assets
    .filter(asset => !persistedIndexes.has(asset.zIndex))
    .slice(0, MAX_ASSETS_PER_INVOCATION)

  for (const asset of pending) {
    const download = await fetch(asset.url, { signal: AbortSignal.timeout(30_000) })
    if (!download.ok) throw new Error(`Layer download failed: ${download.status}`)
    const bytes = new Uint8Array(await download.arrayBuffer())
    totalBytes += bytes.byteLength
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ASSET_BYTES || totalBytes > MAX_BUNDLE_BYTES) {
      throw new Error('Layer bundle exceeds storage limits')
    }
    if (asset.zIndex > 0 && !pngHasAlpha(bytes)) throw new Error(`Layer ${asset.zIndex} is not an alpha PNG`)

    const extension = asset.outputFormat === 'jpeg' ? 'jpg' : 'png'
    const storagePath = `${job.publisher_id}/${job.id}/${asset.zIndex}.${extension}`
    const { error: uploadError } = await client.storage.from(BUCKET).upload(storagePath, bytes, {
      contentType: asset.outputFormat === 'jpeg' ? 'image/jpeg' : 'image/png',
      // A hard stop can happen after upload but before metadata insert. The deterministic path and
      // provider checkpoint make overwriting that orphan on resume safer than stranding the bundle.
      upsert: true,
    })
    if (uploadError) throw new Error(`Layer upload failed: ${uploadError.message}`)

    const { width, height } = dimensions(asset.size)
    const { error: insertError } = await client.from('image_layer_assets').insert({
      decomposition_id: job.id,
      kind: asset.zIndex === 0 ? 'base' : 'layer',
      storage_bucket: BUCKET,
      storage_path: storagePath,
      z_index: asset.zIndex,
      name: asset.name ?? null,
      description: asset.description ?? null,
      width,
      height,
      output_format: asset.outputFormat,
      bounding_box_absolute: asset.boundingBox?.absolute ?? null,
      bounding_box_normalized: asset.boundingBox?.normalized ?? null,
      checksum_sha256: createHash('sha256').update(bytes).digest('hex'),
      byte_size: bytes.byteLength,
    })
    if (insertError) {
      throw new Error(`Layer metadata insert failed: ${insertError.message}`)
    }
  }

  const { count, error: countError } = await client
    .from('image_layer_assets')
    .select('*', { count: 'exact', head: true })
    .eq('decomposition_id', job.id)
  if (countError) throw new Error(`Layer bundle count failed: ${countError.message}`)
  if (count !== assets.length) return false

  const price = priceSeedreamLayerBundle(assets.map(asset => asset.size))
  const { error: settleError } = await client.rpc('settle_image_layer_credits', {
    p_decomposition_id: job.id,
    p_claim_token: job.claim_token,
    p_credits_charged: price.creditsToCharge,
    p_provider_item_count: assets.length,
    p_provider_estimated_cost_usd: price.providerCostUsd,
  })
  if (settleError) throw new Error(`Layer billing settlement failed: ${settleError.message}`)
  return true
}

async function processClaimedSeedreamLayerJob(
  client: SupabaseClient,
  claim: LayerClaim,
): Promise<SeedreamLayerProcessingResult> {
  const { data, error } = await client.from('image_layer_decompositions')
    .select('id,publisher_id,source_image_url,prompt,size,claim_token,provider_response,created_at,error_message')
    .eq('id', claim.decomposition_id)
    .eq('claim_token', claim.claim_token)
    .single()
  if (error || !data) throw new Error('Claimed layer job could not be loaded')
  const job = data as ClaimedJob
  let providerCheckpointed = Boolean(job.provider_response)
  let providerAttempted = false
  let signingFailure: unknown = null

  try {
    let providerResponse = job.provider_response
    if (!claim.resume_persistence) {
      // AI images live in a private bucket: Seedream needs a signed link. Signed before the
      // submit mark, so a signing failure is never mistaken for a sent request.
      let sourceImageUrl: string
      try {
        sourceImageUrl = await studioUrlForVendorFetch(job.source_image_url)
      } catch (error) {
        signingFailure = error
        throw error
      }
      const { data: submitted, error: submittedError } = await client.from('image_layer_decompositions').update({
        provider_submitted_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing')
        .select('id').maybeSingle()
      if (submittedError) throw new Error(`Provider submission could not be recorded: ${submittedError.message}`)
      if (!submitted) {
        throw new Error('Provider submission claim was lost before the Seedream request')
      }
      providerAttempted = true
      const parsed = await decomposeSeedreamImage({
        imageUrls: [sourceImageUrl], prompt: job.prompt ?? undefined,
        size: job.size, timeoutMs: 210_000,
      })
      // ENG-1141 — the split is billed per returned asset; keyed on the job so a resume is one row.
      const layerCost = priceSeedreamLayers([parsed.base, ...parsed.layers].map(asset => asset.size))
      if (layerCost) {
        recordVendorCost({
          provider: 'byteplus',
          operation: 'image_layers',
          ...layerCost,
          externalId: `seedream_layers:${job.id}`,
          units: { model: parsed.model ?? null, assets: 1 + parsed.layers.length, ...(parsed.usage ? { output_tokens: parsed.usage.outputTokens } : {}) },
          attribution: { publisherId: job.publisher_id },
        })
      }
      providerResponse = {
        data: [parsed.base, ...parsed.layers].map(asset => ({
          url: asset.url, size: asset.size, output_format: asset.outputFormat,
          z_index: asset.zIndex, name: asset.name, description: asset.description,
          bounding_box: asset.boundingBox ? {
            absolute: asset.boundingBox.absolute, normalized: asset.boundingBox.normalized,
          } : undefined,
        })),
        usage: parsed.usage ? {
          generated_images: parsed.usage.generatedImages, input_images: parsed.usage.inputImages,
          output_tokens: parsed.usage.outputTokens, total_tokens: parsed.usage.totalTokens,
        } : undefined,
        model: parsed.model, created: parsed.created,
      }
      const { data: checkpointed, error: responseError } = await client.from('image_layer_decompositions').update({
        status: 'persisting',
        provider_response: providerResponse,
        provider_urls_expire_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        expected_asset_count: 1 + parsed.layers.length, usage: parsed.usage ?? null,
        updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing')
        .select('id').maybeSingle()
      if (responseError) throw new Error(`Provider response could not be checkpointed: ${responseError.message}`)
      if (!checkpointed) throw new Error('Provider response claim was lost before checkpointing')
      providerCheckpointed = true
    }
    if (!providerResponse) throw new Error('Persistence resume has no provider response')
    const complete = await persistAssets(client, job, providerResponse)
    if (!complete) {
      const { error: partialError } = await client.from('image_layer_decompositions').update({
        status: 'persistence_incomplete', error_message: null, updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token)
      if (partialError) throw new Error(`Layer persistence checkpoint failed: ${partialError.message}`)
      return { claimed: true, id: job.id, status: 'persistence_incomplete' }
    }
    return { claimed: true, id: job.id, status: 'ready' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (providerCheckpointed) {
      const { error: partialError } = await client.from('image_layer_decompositions').update({
        status: 'persistence_incomplete', error_message: message.slice(0, 2000),
        updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token)
      if (partialError) {
        throw new Error(`${message}; persistence checkpoint failed: ${partialError.message}`)
      }
      return { claimed: true, id: job.id, status: 'persistence_incomplete', error: message }
    } else if (!providerAttempted && !claim.resume_persistence) {
      // ENG-588 — the picture's link could not be signed, so nothing was sent. A picture storage says
      // is gone never signs, and a retry window that has run out means none will: release the
      // reservation (the job fails, usage comes back) instead of queueing it again for ever.
      const missing = signingFailure instanceof VendorLinkSigningError && signingFailure.missing
      const createdAtMs = job.created_at ? Date.parse(job.created_at) : NaN
      const failedToSignBefore = typeof job.error_message === 'string' && job.error_message.startsWith(LAYER_SIGNING_FAILED_MARK)
      const windowSpent = signingFailure !== null && failedToSignBefore && Number.isFinite(createdAtMs)
        && Date.now() - createdAtMs > LAYER_SIGNING_RETRY_WINDOW_MS
      if (missing || windowSpent) {
        const reason = missing
          ? 'The picture to split is no longer in storage, so nothing was sent to Seedream.'
          : `The picture's link could not be prepared for ${Math.round(LAYER_SIGNING_RETRY_WINDOW_MS / 60_000)} minutes, so nothing was sent to Seedream: ${message}`
        const { error: releaseError } = await client.rpc('release_image_layer_reservation', {
          p_decomposition_id: job.id, p_claim_token: job.claim_token, p_reason: reason,
        })
        if (releaseError) throw new Error(`${message}; pre-submission release failed: ${releaseError.message}`)
        return { claimed: true, id: job.id, status: 'failed', error: reason }
      }
      const { error: requeueError } = await client.from('image_layer_decompositions').update({
        status: 'queued', claim_token: null, claimed_at: null,
        error_message: `${signingFailure !== null ? LAYER_SIGNING_FAILED_MARK : ''}${message}`.slice(0, 2000),
        updated_at: new Date().toISOString(),
      }).eq('id', job.id).eq('claim_token', job.claim_token).eq('status', 'processing')
      if (requeueError) throw new Error(`${message}; pre-submission requeue failed: ${requeueError.message}`)
      return { claimed: true, id: job.id, status: 'queued', error: message }
    } else if (error instanceof SeedreamLayerRequestError && error.outcome === 'rejected') {
      const { error: releaseError } = await client.rpc('release_image_layer_reservation', {
        p_decomposition_id: job.id, p_claim_token: job.claim_token, p_reason: message,
      })
      if (releaseError) throw new Error(`${message}; layer rejection release failed: ${releaseError.message}`)
      return { claimed: true, id: job.id, status: 'failed', error: message }
    } else {
      const { error: unknownError } = await client.rpc('mark_image_layer_provider_unknown', {
        p_decomposition_id: job.id, p_claim_token: job.claim_token,
      })
      if (unknownError) {
        throw new Error(`${message}; provider-unknown checkpoint failed: ${unknownError.message}`)
      }
      return { claimed: true, id: job.id, status: 'provider_unknown', error: message }
    }
  }
}

async function loadSeedreamLayerJobState(
  client: SupabaseClient,
  decompositionId: string,
): Promise<{ status: string; workflowRunId: string | null }> {
  const { data, error } = await client
    .from('image_layer_decompositions')
    .select('status,workflow_run_id')
    .eq('id', decompositionId)
    .maybeSingle()
  if (error || !data?.status) throw new Error('Layer job status could not be loaded')
  return {
    status: String(data.status),
    workflowRunId: typeof data.workflow_run_id === 'string' ? data.workflow_run_id : null,
  }
}

export async function processSeedreamLayerJob(
  client: SupabaseClient,
  input: {
    decompositionId: string
    workflowRunId: string
    originEnv: SeedreamLayerOriginEnv
    providerConcurrency: number
  },
): Promise<SeedreamLayerProcessingResult> {
  const { data: claims, error: claimError } = await client.rpc(
    'claim_image_layer_decomposition_by_id',
    {
      p_decomposition_id: input.decompositionId,
      p_workflow_run_id: input.workflowRunId,
      p_origin_env: input.originEnv,
      p_provider_concurrency_limit: input.providerConcurrency,
    },
  )
  if (claimError) throw new Error(`Layer workflow claim failed: ${claimError.message}`)
  const claim = (Array.isArray(claims) ? claims[0] : claims) as LayerClaim | undefined
  if (!claim) {
    const state = await loadSeedreamLayerJobState(client, input.decompositionId)
    return {
      claimed: false,
      id: input.decompositionId,
      status: state.status,
      ownedElsewhere: state.workflowRunId !== input.workflowRunId.trim(),
    }
  }
  return await processClaimedSeedreamLayerJob(client, claim)
}

export async function drainSeedreamLayerQueue(
  client: SupabaseClient,
): Promise<{ claimed: boolean; id?: string; status?: string }> {
  const { data: claims, error: claimError } = await client.rpc('claim_image_layer_decomposition')
  if (claimError) throw new Error(`Layer queue claim failed: ${claimError.message}`)
  const claim = (Array.isArray(claims) ? claims[0] : claims) as LayerClaim | undefined
  if (!claim) return { claimed: false }
  return await processClaimedSeedreamLayerJob(client, claim)
}
