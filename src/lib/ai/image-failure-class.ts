/**
 * ENG-825 — why an image call failed, as one word a query can count.
 *
 * Measured 25 Sept 2026: 41 of 246 carousel story pictures failed in a week and every one was
 * recorded as `ai_generation_failed` with nothing else, so a moderation refusal, a provider outage
 * and our own deadline looked the same. The fix for each is different (change the prompt, add a
 * fallback, retry), so the class is recorded first and the fix is chosen from the numbers.
 *
 * The classes come from what the clients actually throw — read `seedream.ts`, `openrouter.ts`,
 * `gemini-image.ts`, `with-deadline.ts` and the ladder in `generate-graphic-image.ts` before
 * adding one. The ladder turns most provider errors into strings (`fellBackFrom[].error`), which
 * is why the message patterns below are anchored to the exact sentences those files write, and
 * why the ladder now keeps the raw error as `cause` so the object's own `name` can be read first.
 *
 * Record-only. Nothing here decides a retry or a fallback — the ladder's own moderation stop
 * (PR #898: never fall back to another image model on a refusal) is unchanged.
 *
 * Deliberately import-free apart from a type: `seedream.ts` reads it, and the ladder imports
 * `seedream.ts`, so this file must not import the ladder.
 */
import type { GraphicModel } from './graphic-ladder-limits'

export type ImageFailureClass =
  | 'moderation'
  | 'timeout'
  | 'http_5xx'
  | 'http_4xx'
  | 'fetch_failed'
  | 'invalid_response'
  | 'out_of_budget'
  | 'unknown'

export interface ImageErrorClassification {
  errorClass: ImageFailureClass
  httpStatus: number | null
}

/** What a failed picture's record carries (ENG-825). */
export interface PictureFailure {
  errorClass: ImageFailureClass
  /** Short, sanitized: no URLs beyond their host, no keys or tokens, at most 200 characters. */
  errorDetail: string
  provider: 'byteplus' | 'openrouter' | 'google' | 'unknown'
  /** The model whose failure decided the outcome — the last rung reached, or the one that refused. */
  model: string
  httpStatus?: number
}

/**
 * Signals that a provider REFUSED on content grounds rather than failing to answer. Matched loosely
 * on purpose: a false positive stops the ladder (safe — the operator gets a clear refusal), while a
 * false negative would shop the prompt to the next vendor (not safe).
 *
 * Moved here from `generate-graphic-image.ts` unchanged (ENG-825) so the Seedream client's meter
 * calls a failure what the ladder calls it. One matcher, not two.
 */
export function isModerationRefusal(message: string): boolean {
  return /moderation|content[_ -]?polic|safety|violat|blocked by|refus|not allowed|inappropriate|sensitive/i.test(
    message,
  )
}

/**
 * ENG-2231 PR B — the edit fallback's reading of an editor's DECLINE (`image-edit-fallback.ts`), kept here beside the
 * ladder's so there is one place that says what a refusal looks like. It also reads Gemini's `PROHIBITED_CONTENT`, a
 * Seedream copyright refusal and a "content filter" reply, which the ladder's {@link isModerationRefusal} files as
 * availability.
 */
export const IMAGE_DECLINE_REASON = /moderat|safety|blocked|refus|declin|content.?policy|PolicyViolation|sensitive|content.?filter|copyright|PROHIBITED/i

/**
 * ENG-2231 PR B — did the image model REFUSE this picture (on content grounds), by either reading? Used where a
 * refusal may be answered by a second model: today only a likeness of a named real person (Andre, 22 Nov). The
 * ladder keeps {@link isModerationRefusal}: widening it would stop ladders that today fall through on availability.
 */
export function isImageRefusal(error: unknown): boolean {
  if (!error) return false
  if ((error as { name?: string }).name === 'GraphicModerationError') return true
  const message = error instanceof Error ? error.message : String(error)
  return isModerationRefusal(message) || IMAGE_DECLINE_REASON.test(message)
}

/** The status sentences the image clients write, and only those — a bare 3-digit number is not one. */
const STATUS_PATTERNS: RegExp[] = [
  /Seedream API error (\d{3})\b/, // seedream.ts
  /OpenRouter Image API error: (\d{3})\b/, // openrouter.ts, Images API non-2xx
  /OpenRouter error (\d{3})\b/, // openrouter.ts, error in a 200 body
  /\(HTTP (\d{3})\)/, // gemini-image.ts
]
/** The ladder's download of a finished Seedream picture (`generate-graphic-image.ts`). */
const DOWNLOAD_FAILED = /image download failed: (\d{3})\b/i
/** `withDeadline` ("… exceeded the image budget") and `AbortSignal.timeout` ("… aborted due to timeout"). */
const TIMEOUT = /exceeded the image budget|aborted due to timeout|timed out|\btimeout\b/i
/**
 * Every abort in these clients comes from `AbortSignal.timeout`; undici reports some of them as a
 * plain abort once the body is being read.
 */
const ABORTED = /operation was aborted/i
const TRANSPORT = /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|other side closed|network error/i
const INVALID = /No URL in Seedream response|SSRF blocked: unexpected host|Invalid response format|No image data|unsupported image format|Input buffer|Unexpected token|Unexpected end of JSON|is not valid JSON/i
/** The ladder's own note for a rung it never started (`generate-graphic-image.ts`). */
const SKIPPED_OUT_OF_TIME = /skipped: out of time budget/

function statusFrom(message: string): number | null {
  for (const pattern of STATUS_PATTERNS) {
    const match = message.match(pattern)
    if (match) return Number.parseInt(match[1], 10)
  }
  return null
}

/** Classify one error by its name (when known) and message. Order matters: see each step. */
export function classifyImageErrorMessage(message: string, name?: string): ImageErrorClassification {
  // What the ladder would call a refusal IS a refusal here: the ladder stopped on it.
  if (name === 'GraphicModerationError' || isModerationRefusal(message)) {
    return { errorClass: 'moderation', httpStatus: statusFrom(message) }
  }
  if (SKIPPED_OUT_OF_TIME.test(message)) return { errorClass: 'out_of_budget', httpStatus: null }
  // The picture was made; fetching it back failed. A transport failure, whatever the status.
  const download = message.match(DOWNLOAD_FAILED)
  if (download) return { errorClass: 'fetch_failed', httpStatus: Number.parseInt(download[1], 10) }
  // Before the timeout words: a 504 whose body says "timeout" is the provider's 5xx, not our clock.
  const status = statusFrom(message)
  if (status !== null && status >= 500) return { errorClass: 'http_5xx', httpStatus: status }
  if (status !== null && status >= 400) return { errorClass: 'http_4xx', httpStatus: status }
  if (name === 'TimeoutError' || TIMEOUT.test(message)) return { errorClass: 'timeout', httpStatus: null }
  if (name === 'AbortError' || ABORTED.test(message)) return { errorClass: 'timeout', httpStatus: null }
  if (TRANSPORT.test(message)) return { errorClass: 'fetch_failed', httpStatus: null }
  if (name === 'SyntaxError' || INVALID.test(message)) return { errorClass: 'invalid_response', httpStatus: null }
  return { errorClass: 'unknown', httpStatus: status }
}

function errorName(error: unknown): string | undefined {
  const name = (error as { name?: unknown } | null)?.name
  return typeof name === 'string' ? name : undefined
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' ? message : String(error)
}

/**
 * Classify an error object. The raw error the ladder kept as `cause` is read first — its `name`
 * (`TimeoutError`, `SyntaxError`) says more than the sentence wrapped around it — and the wrapper's
 * own message only when the cause says nothing.
 */
export function classifyImageError(error: unknown): ImageErrorClassification {
  const cause = (error as { cause?: unknown } | null)?.cause
  if (cause !== undefined && cause !== null) {
    const fromCause = classifyImageError(cause)
    if (fromCause.errorClass !== 'unknown') return fromCause
  }
  return classifyImageErrorMessage(errorMessage(error), errorName(error))
}

/** The account a model is billed on — the three image vendors this repo calls (see the ladder's note). */
export function imageProviderFor(model: string): PictureFailure['provider'] {
  // `includes`, not `startsWith`: the Pro model's provider id is `dola-seedream-…`.
  if (model.includes('seedream')) return 'byteplus'
  if (model.startsWith('gpt-image') || model.startsWith('openai/')) return 'openrouter'
  if (model.startsWith('nano-banana') || model.startsWith('gemini')) return 'google'
  return 'unknown'
}

/**
 * A provider error trimmed for a durable record: first 200 characters, whitespace collapsed, URLs
 * reduced to their host (a signed URL's query is a credential), data URIs, bearer tokens, key-like
 * strings and long opaque runs removed.
 */
export function sanitizeErrorDetail(text: string, max = 200): string {
  return text
    .replace(/data:[a-z/+.-]+;base64,[A-Za-z0-9+/=]+/gi, '<data>')
    .replace(/\bhttps?:\/\/[^\s"'<>)]+/gi, (url) => {
      try {
        return `<${new URL(url).hostname}>`
      } catch {
        return '<url>'
      }
    })
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>')
    .replace(/\b(api[_-]?key|access[_-]?token|token|signature|secret|x-goog-api-key)(["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi, '$1$2<redacted>')
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '<redacted>')
    .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, '<redacted>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** The reason code a failed picture adds to its asset's `reasonCodes`, so code counts see the class. */
export function pictureFailureReasonCode(errorClass: ImageFailureClass): string {
  return `picture_failed_${errorClass}`
}

const SELECTED_MODEL = /^Selected image model (\S+) failed/

/**
 * ENG-825 — what a content picture's failure goes on the record as. Reads the ladder's errors by
 * NAME, never `instanceof`: the renderer's tests replace the ladder module wholesale, and a class
 * reached through a mock is not the class that was thrown.
 *
 * - `GraphicModerationError`: the refusing model, class `moderation`.
 * - `GraphicLadderExhaustedError`: every rung failed on availability; the LAST one decided the
 *   outcome, so its model and class are recorded and the detail keeps the whole sentence.
 * - "Selected image model X failed: …": one named model, no fallback (the painted path's Seedream).
 * - `producedBy` set: the provider answered and the failure came after (the resize), so the model
 *   is the one that produced the bytes.
 */
export function describeGraphicFailure(
  error: unknown,
  options: { requestedModel?: string; producedBy?: string } = {},
): PictureFailure {
  const name = errorName(error)
  const message = errorMessage(error)
  let model = options.producedBy ?? options.requestedModel ?? 'unknown'
  let classification: ImageErrorClassification

  if (options.producedBy) {
    classification = classifyImageError(error)
    if (classification.errorClass === 'unknown') classification = { errorClass: 'invalid_response', httpStatus: null }
  } else if (name === 'GraphicModerationError') {
    const refusing = (error as { model?: unknown }).model
    if (typeof refusing === 'string') model = refusing
    classification = { errorClass: 'moderation', httpStatus: statusFrom(message) }
  } else if (name === 'GraphicLadderExhaustedError') {
    const rungs = (error as { fellBackFrom?: Array<{ model?: unknown; error?: unknown }> }).fellBackFrom ?? []
    const last = rungs[rungs.length - 1]
    if (typeof last?.model === 'string') model = last.model
    const lastError = typeof last?.error === 'string' ? last.error : message
    const cause = (error as { cause?: unknown }).cause
    classification = cause !== undefined && !SKIPPED_OUT_OF_TIME.test(lastError)
      ? classifyImageError(cause)
      : classifyImageErrorMessage(lastError)
    if (classification.errorClass === 'unknown') classification = classifyImageErrorMessage(lastError)
  } else {
    const selected = message.match(SELECTED_MODEL)
    if (selected) model = selected[1]
    classification = classifyImageError(error)
  }

  return {
    errorClass: classification.errorClass,
    errorDetail: sanitizeErrorDetail(message),
    provider: imageProviderFor(model),
    model,
    ...(classification.httpStatus !== null ? { httpStatus: classification.httpStatus } : {}),
  }
}

/** The record's own casing, for the render metadata of both renderers. */
export function pictureFailureRecord(failure: PictureFailure): Record<string, unknown> {
  return {
    error_class: failure.errorClass,
    error_detail: failure.errorDetail,
    provider: failure.provider,
    model: failure.model,
    ...(failure.httpStatus !== undefined ? { http_status: failure.httpStatus } : {}),
  }
}
