/**
 * Shared Seedream image generation utilities.
 * Used by both the AI Images API route and the carousel render pipeline.
 */

import {
  SEEDREAM_MODEL,
  SEEDREAM_ENDPOINT,
  isAllowedImageHost,
} from '@/lib/ai/ai-image-models'
import type { SupabaseClient } from '@supabase/supabase-js'

const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

const MAX_RETRIES = 3

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

/** Check if Seedream API is configured (API key present) */
export function isSeedreamConfigured(): boolean {
  return !!ARK_API_KEY
}

/** Generate a single image via BytePlus Seedream with retry logic.
 *  Defaults to Seedream 5.0 (SEEDREAM_MODEL). Pass `model` to override (e.g. 'seedream-4-5-251128'). */
export async function generateSingleImage(
  prompt: string,
  size: string,
  watermark: boolean,
  negativePrompt?: string,
  referenceImageUrls?: string[],
  model?: string,
): Promise<{ tempUrl: string }> {
  const effectiveModel = model || SEEDREAM_MODEL
  // output_format only supported by seedream-5-0-lite; 4.5/4.0 default to jpeg
  const is50 = effectiveModel.includes('5-0')

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(SEEDREAM_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(90_000), // 90s timeout per Seedream API call (reference images need more time)
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify({
        model: effectiveModel,
        prompt: prompt.trim(),
        size,
        response_format: 'url',
        ...(is50 ? { output_format: 'png' } : {}),
        sequential_image_generation: 'disabled',
        stream: false,
        watermark,
        ...(negativePrompt ? { negative_prompt: negativePrompt.trim() } : {}),
        ...(referenceImageUrls?.length ? { image: referenceImageUrls } : {}),
      }),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Unknown error')
      if (isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
        console.warn(`[Seedream] ${res.status} on attempt ${attempt + 1}, retrying...`)
        await sleepWithJitter(1000 * Math.pow(2, attempt))
        continue
      }
      throw new Error(`Seedream API error ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = await res.json()
    const tempUrl = data?.data?.[0]?.url
    if (!tempUrl) {
      throw new Error('No URL in Seedream response')
    }

    if (!isAllowedImageHost(tempUrl)) {
      throw new Error('SSRF blocked: unexpected host in response URL')
    }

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
