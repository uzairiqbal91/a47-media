/**
 * Shared Seedream image generation utilities.
 * Used by both the AI Images API route and the carousel render pipeline.
 */

import {
  SEEDREAM_MODEL,
  SEEDREAM_ENDPOINT,
  SEEDREAM_PRO_MAX_REFERENCE_IMAGES,
  isAllowedImageHost,
} from '@/lib/ai/ai-image-models'
import type { SupabaseClient } from '@supabase/supabase-js'
import { assertLiveVendorCallsAllowed, previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import { nowMs, recordAiUsage, type CostAttribution } from '@/lib/ai/usage-meter'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceImages } from '@/lib/costs/vendor-rates'
import { classifyImageError, classifyImageErrorMessage, sanitizeErrorDetail } from '@/lib/ai/image-failure-class'

const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

const MAX_RETRIES = 3

// Pro is slower, especially with reference images (live probe: 148.5s with 2 refs).
// A client-side timeout after BytePlus completes still bills the image, so give it headroom.
const SEEDREAM_PRO_TIMEOUT_MS = 180_000
const SEEDREAM_TIMEOUT_MS = 90_000

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

/** Check if Seedream API is configured (API key present) */
export function isSeedreamConfigured(): boolean {
  if (previewVendorsMustMock()) return true
  return !!ARK_API_KEY
}

/** Generate a single image via BytePlus Seedream with retry logic.
 *  Defaults to Seedream 5.0 (SEEDREAM_MODEL). Pass `model` to override (e.g. 'seedream-4-5-251128').
 *
 *  ENG-825 — every attempt is metered in `ai_call_usage` (label `image`, `tag` from `meter`), as
 *  the OpenRouter image calls are: one row per HTTP attempt, the failure's class leading its
 *  `error_message` ("moderation: …", "http_5xx: …"). BytePlus reports no price, so `cost_usd` stays
 *  null there; ENG-1141 records the image's list price in `workspace_cost_ledger` instead, under
 *  `meter.attribution`. Recording never changes what this function returns, throws or retries. */
export async function generateSingleImage(
  prompt: string,
  size: string,
  watermark: boolean,
  negativePrompt?: string,
  referenceImageUrls?: string[],
  model?: string,
  meter?: { tag?: string | null; attribution?: CostAttribution },
): Promise<{ tempUrl: string }> {
  assertLiveVendorCallsAllowed('byteplus')
  const effectiveModel = model || SEEDREAM_MODEL
  // output_format ('png') is supported by any Seedream 5.0 model (Lite + Pro); 4.5/4.0 default to jpeg
  const is50 = effectiveModel.includes('5-0')
  // Pro hard-errors on batch/stream params and has no negative_prompt — the negative
  // rides inline as a trailing `Avoid:` line (same pattern as the Seedance 2.0 kit)
  const isPro = effectiveModel.includes('5-0-pro')

  const trimmedNegative = negativePrompt?.trim()
  const effectivePrompt =
    isPro && trimmedNegative
      ? `${prompt.trim()}\nAvoid: ${trimmedNegative}`
      : prompt.trim()
  const refs = isPro
    ? referenceImageUrls?.slice(0, SEEDREAM_PRO_MAX_REFERENCE_IMAGES)
    : referenceImageUrls
  const vendorRefs = refs?.length
    ? await Promise.all(refs.map((url) => studioUrlForVendorFetch(url)))
    : undefined

  const meterBase = { label: 'image', tag: meter?.tag ?? null, requestedModel: effectiveModel }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const started = nowMs()
    const recordFailure = (message: string, httpStatus: number | null, error?: unknown) => {
      const { errorClass } = error === undefined ? classifyImageErrorMessage(message) : classifyImageError(error)
      recordAiUsage({
        ...meterBase,
        status: 'error',
        httpStatus,
        errorMessage: `${errorClass}: ${sanitizeErrorDetail(message)}`,
        durationMs: nowMs() - started,
        attempt: attempt + 1,
      })
    }
    let res: Response
    try {
      res = await fetch(SEEDREAM_ENDPOINT, {
        method: 'POST',
        signal: AbortSignal.timeout(isPro ? SEEDREAM_PRO_TIMEOUT_MS : SEEDREAM_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${ARK_API_KEY}`,
        },
        body: JSON.stringify({
          model: effectiveModel,
          prompt: effectivePrompt,
          size,
          response_format: 'url',
          ...(is50 ? { output_format: 'png' } : {}),
          ...(isPro ? {} : { sequential_image_generation: 'disabled', stream: false }),
          watermark,
          ...(!isPro && negativePrompt ? { negative_prompt: negativePrompt.trim() } : {}),
          ...(vendorRefs?.length ? { image: vendorRefs } : {}),
        }),
      })
    } catch (error) {
      recordFailure(error instanceof Error ? error.message : String(error), null, error)
      throw error
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Unknown error')
      const message = `Seedream API error ${res.status}: ${errText.slice(0, 200)}`
      recordFailure(message, res.status)
      if (isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
        console.warn(`[Seedream] ${res.status} on attempt ${attempt + 1}, retrying...`)
        await sleepWithJitter(1000 * Math.pow(2, attempt))
        continue
      }
      throw new Error(message)
    }

    let data: { model?: unknown; data?: Array<{ url?: string }> } | null
    try {
      data = await res.json()
    } catch (error) {
      recordFailure(error instanceof Error ? error.message : String(error), res.status, error)
      throw error
    }
    const tempUrl = data?.data?.[0]?.url
    if (!tempUrl) {
      recordFailure('No URL in Seedream response', res.status)
      throw new Error('No URL in Seedream response')
    }

    if (!isAllowedImageHost(tempUrl)) {
      recordFailure('SSRF blocked: unexpected host in response URL', res.status)
      throw new Error('SSRF blocked: unexpected host in response URL')
    }

    recordAiUsage({
      ...meterBase,
      status: 'ok',
      httpStatus: res.status,
      returnedModel: typeof data?.model === 'string' ? data.model : null,
      durationMs: nowMs() - started,
      attempt: attempt + 1,
    })
    recordVendorCost({
      provider: 'byteplus',
      operation: 'image_generation',
      ...priceImages('byteplus', isPro ? 'seedreamPro' : 'seedream'),
      units: { model: effectiveModel, images: 1, size },
      attribution: meter?.attribution,
    })
    return { tempUrl }
  }

  throw new Error('Seedream API: max retries exceeded')
}

/**
 * Download an image from a temporary CDN URL and re-upload to Supabase storage.
 * Returns the permanent public URL.
 */
export async function downloadAndReupload(
  tempUrl: string,
  storagePath: string,
  serviceClient: SupabaseClient,
  bucket: string,
): Promise<string> {
  const imageRes = await fetch(tempUrl)
  if (!imageRes.ok) {
    throw new Error(`Failed to download image: ${imageRes.status}`)
  }

  const buffer = Buffer.from(await imageRes.arrayBuffer())
  const contentType = imageRes.headers.get('content-type') || 'image/png'

  const { error: uploadError } = await serviceClient.storage
    .from(bucket)
    .upload(storagePath, buffer, {
      contentType,
      upsert: false,
    })

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`)
  }

  const { data: publicUrlData } = serviceClient.storage
    .from(bucket)
    .getPublicUrl(storagePath)

  return publicUrlData.publicUrl
}
