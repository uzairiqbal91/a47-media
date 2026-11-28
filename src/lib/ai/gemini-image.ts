/**
 * Nano Banana Pro and Nano Banana Flash — DIRECT Google provider adapter.
 *
 * This is one of two deliberate exceptions to the repo's "all AI via OpenRouter" rule (Seedream via
 * BytePlus/Ark is the other). Going direct means `GEMINI_API_KEY` is the credential and a provider
 * error arrives as Google wrote it, rather than reshaped by a gateway.
 */
/**
 * GOOGLE'S model id, used only in the request URL. Deliberately its own constant rather than an
 * alias of `NANO_BANANA_PRO_MODEL` (`ai-image-models.ts`): that one is the value stored in
 * `ai_image_generations.model` and is pinned by a DB CHECK, so if Google versions or renames this
 * endpoint (a `-preview`/`-002` suffix) only this line moves — no migration, and existing rows keep
 * a provenance id that still means what it meant when they were written.
 */
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { priceImages } from '@/lib/costs/vendor-rates'

export const GEMINI_NANO_BANANA_PRO_API_MODEL = 'gemini-3-pro-image'
export const GEMINI_NANO_BANANA_FLASH_API_MODEL = 'gemini-3.1-flash-image'

type GeminiImageModel = 'nano-banana-pro' | 'nano-banana-flash'

/**
 * Ceiling on the combined base64 length of the references we inline into one `generateContent`
 * request. Measured on the ENCODED strings, which is what actually crosses the wire — Google caps
 * the whole inline request at 20MB, and 15MB of references leaves the prompt and JSON envelope
 * room they will never come close to needing.
 *
 * Enforced here, at the provider boundary, rather than at each call site: a caller knows how many
 * references the user attached, but only this function knows what the wire can carry — and without
 * it an oversized set comes back as a bare `HTTP 400` the user cannot act on.
 *
 * The auto graphics ladder can still exceed this: `generate-graphic-image.ts` allows 4 references
 * at up to 4MB each, which encodes to ~21MB. That set legitimately does not fit in one Gemini
 * request, and failing it here is what lets the ladder fall through to Seedream with a reason
 * attached instead of burning the rung on a 400.
 */
export const MAX_INLINE_REFERENCE_BYTES = 15 * 1024 * 1024

/** Spacing between retries of a genuinely retryable failure (429 / 5xx). */
const RETRY_DELAY_MS = 1_000

export interface GeminiImageReference {
  base64: string
  mimeType: string
}

export interface GeminiImageOptions {
  /** Server-owned selection, never passed through from a request body. */
  model?: GeminiImageModel
  aspectRatio?: string
  /** ENG-2445 — the output size ('1K' when absent, about 928 × 1152 at 4:5). Flash given a size uses the v1beta request. */
  imageSize?: '1K' | '2K'
  referenceImageBase64s?: GeminiImageReference[]
  timeoutMs?: number
  maxRetries?: number
  /** ENG-860 — the caller no longer wants this image: abort the request in flight, never retry. */
  signal?: AbortSignal
  /** ENG-1141 — the run / task / workspace / user this image served, on its cost row. */
  attribution?: CostAttribution
}

export interface GeminiImageResult {
  base64Data: string
  mimeType: string
}

/**
 * A failure the ladder must NOT re-attempt: an invalid request stays invalid, and a safety refusal
 * is a content verdict, not an outage. Retrying either burns the caller's budget to arrive at the
 * same answer — and re-attempting a refusal is the provider-shopping `generate-graphic-image.ts`
 * exists to prevent.
 */
class GeminiNonRetryableError extends Error {
  readonly nonRetryable = true
}

const GEMINI_FLASH_ASPECT_RATIOS = {
  '1:1': 'ASPECT_RATIO_ONE_BY_ONE',
  '9:16': 'ASPECT_RATIO_NINE_BY_SIXTEEN',
  '16:9': 'ASPECT_RATIO_SIXTEEN_BY_NINE',
} as const

function geminiFlashAspectRatio(aspectRatio: string | undefined): string {
  const selected = aspectRatio ?? '1:1'
  const providerValue = GEMINI_FLASH_ASPECT_RATIOS[selected as keyof typeof GEMINI_FLASH_ASPECT_RATIOS]
  if (!providerValue) throw new GeminiNonRetryableError(`Unsupported Gemini Flash aspect ratio: ${selected}`)
  return providerValue
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function responseMessage(data: GeminiResponse): string | undefined {
  const safety = data.promptFeedback?.blockReason
  if (safety) return `Gemini blocked the prompt: ${safety}`
  return data.candidates
    ?.flatMap((candidate) => candidate.content?.parts ?? [])
    .find((part) => typeof part.text === 'string')
    ?.text
}

interface GeminiResponse {
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
  candidates?: Array<{
    finishReason?: string
    content?: {
      parts?: Array<{
        text?: string
        inlineData?: { data?: string; mimeType?: string }
        inline_data?: { data?: string; mime_type?: string }
      }>
    }
  }>
}

/** Generate an image through Google's Gemini API, without routing through OpenRouter. */
export async function callGeminiImageGen(
  prompt: string,
  options: GeminiImageOptions = {},
): Promise<GeminiImageResult> {
  assertLiveVendorCallsAllowed('gemini')
  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured')

  const maxRetries = Math.max(1, options.maxRetries ?? 1)
  const timeoutMs = options.timeoutMs ?? 90_000
  const references = options.referenceImageBase64s ?? []
  const model = options.model ?? 'nano-banana-pro'

  const inlineBytes = references.reduce((total, reference) => total + reference.base64.length, 0)
  if (inlineBytes > MAX_INLINE_REFERENCE_BYTES) {
    throw new GeminiNonRetryableError(
      `Reference images encode to ${(inlineBytes / 1024 / 1024).toFixed(1)}MB, above the ` +
        `${MAX_INLINE_REFERENCE_BYTES / 1024 / 1024}MB we inline into one Gemini request — ` +
        'remove or shrink some references and try again',
    )
  }

  const parts: Array<Record<string, unknown>> = [
    { text: prompt },
    ...references.map((reference) => ({
      inlineData: { data: reference.base64, mimeType: reference.mimeType },
    })),
  ]

  let lastError: Error | undefined
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    options.signal?.throwIfAborted()
    const isFinalAttempt = attempt >= maxRetries - 1
    try {
      // ENG-2445 — Flash asked for a size (a carousel photo's mend) takes the v1beta image config, as Pro does: any
      // of the ten ratios, and 2K. Without one it keeps its v1 request (three ratios), unchanged for its other callers.
      const flashV1 = model === 'nano-banana-flash' && !options.imageSize
      const apiVersion = flashV1 ? 'v1' : 'v1beta'
      const apiModel = model === 'nano-banana-flash'
        ? GEMINI_NANO_BANANA_FLASH_API_MODEL
        : GEMINI_NANO_BANANA_PRO_API_MODEL
      const generationConfig = flashV1
        ? {
            responseFormat: { image: { aspectRatio: geminiFlashAspectRatio(options.aspectRatio) } },
          }
        : {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: options.aspectRatio ?? '1:1', ...(options.imageSize ? { imageSize: options.imageSize } : {}) },
          }
      const response = await fetch(
        `https://generativelanguage.googleapis.com/${apiVersion}/models/${apiModel}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig,
          }),
          signal: options.signal
            ? AbortSignal.any([AbortSignal.timeout(timeoutMs), options.signal])
            : AbortSignal.timeout(timeoutMs),
        },
      )

      const data = await response.json().catch(() => ({})) as GeminiResponse & {
        error?: { message?: string }
      }
      if (!response.ok) {
        const message =
          `Gemini image generation failed (HTTP ${response.status}): ${data.error?.message ?? 'unknown error'}`
        if (!isRetryableStatus(response.status)) throw new GeminiNonRetryableError(message)
        lastError = new Error(message)
        if (isFinalAttempt) throw lastError
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)))
        continue
      }

      const imagePart = data.candidates
        ?.flatMap((candidate) => candidate.content?.parts ?? [])
        .find((part) => part.inlineData?.data || part.inline_data?.data)
      const inline = imagePart?.inlineData
      const legacyInline = imagePart?.inline_data
      const base64Data = inline?.data ?? legacyInline?.data
      if (!base64Data) {
        const message = responseMessage(data)
        // "refused" is load-bearing, not phrasing: `isModerationRefusal` (image-failure-class.ts, used by
        // `generate-graphic-image.ts`) matches /refus/ but neither "declined" nor "blocked the", so a
        // `blockReason` of OTHER or PROHIBITED_CONTENT used to read as an outage and the ladder
        // shopped the prompt to the next vendor — exactly what that ladder exists to prevent.
        throw new GeminiNonRetryableError(message
          ? `Gemini refused: ${message.slice(0, 300)}`
          : 'Gemini refused: returned no image; the prompt or reference may have been blocked by safety filters')
      }

      // ENG-1141 — priced per image from the list; Google's token counts are kept beside it.
      recordVendorCost({
        provider: 'google',
        operation: 'image_generation',
        // ENG-2445 review — a 2K Flash image is dearer than a 1K one (Pro is one price up to 2K).
        ...priceImages('google', model === 'nano-banana-flash' ? (options.imageSize === '2K' ? 'nanoBananaFlash2K' : 'nanoBananaFlash') : 'nanoBananaPro'),
        units: {
          model: apiModel,
          images: 1,
          ...(data.usageMetadata?.promptTokenCount != null ? { prompt_tokens: data.usageMetadata.promptTokenCount } : {}),
          ...(data.usageMetadata?.candidatesTokenCount != null ? { output_tokens: data.usageMetadata.candidatesTokenCount } : {}),
        },
        attribution: options.attribution,
      })
      return {
        base64Data,
        mimeType: inline?.mimeType ?? legacyInline?.mime_type ?? 'image/png',
      }
    } catch (error) {
      // A verdict or a malformed request survives a retry unchanged — surface it as-is. Only
      // transport and availability failures (a timeout abort, a socket reset) get another attempt.
      if (error instanceof GeminiNonRetryableError) throw error
      if (options.signal?.aborted) throw error
      lastError = error instanceof Error ? error : new Error(String(error))
      if (isFinalAttempt) throw lastError
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * (attempt + 1)))
    }
  }

  // Unreachable: every path above either returns or throws on the final attempt. Kept as a typed
  // backstop so a future edit to the loop cannot fall out of it silently.
  throw lastError ?? new Error('Gemini image generation failed')
}
