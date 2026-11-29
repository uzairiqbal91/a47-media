// ENG-571 — the usage meter. Zero-import module, so this file stays workflow-safe.
import {
  OPENROUTER_USAGE_ACCOUNTING,
  nowMs,
  parseOpenRouterUsage,
  recordAiUsage,
  shortError,
  type CostAttribution,
} from './usage-meter'

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const OPENROUTER_IMAGES_API_URL = 'https://openrouter.ai/api/v1/images'
/**
 * The model a caller gets when it names none.
 *
 * ENG-571 left this on Sonnet 4.5 deliberately. Roughly thirty jobs inherit it, only ten of which
 * were measured, so moving it would swap twenty jobs on no evidence — including the red-line judge
 * and onboarding, both of which the measurement says to keep. A job that has been
 * measured names its model in `text-models.ts` instead of changing this.
 */
export const DEFAULT_TEXT_MODEL = 'anthropic/claude-sonnet-4.5'
const MODEL = DEFAULT_TEXT_MODEL
// For document/image brand analysis — Llama 4 Maverick (high-res vision)
export const VISION_MODEL = 'meta-llama/llama-4-maverick'
// For YouTube frame analysis — Llama 3.2 90B Vision
export const YOUTUBE_VISION_MODEL = 'meta-llama/llama-3.2-90b-vision-instruct'
// Shared fast multimodal Gemini model. Keep this centralized: the previous 2.0 Flash pin was
// removed from OpenRouter, and hardcoded callers silently drifted onto a model with zero endpoints.
export const GEMINI_FLASH_MODEL = 'google/gemini-3.6-flash'
// OpenRouter's moving alias for the newest model in the Gemini Flash family. Use only where
// automatic upgrades are intentional; measurement-sensitive paths remain pinned above.
export const GEMINI_FLASH_LATEST_MODEL = '~google/gemini-flash-latest'
/** Dedicated, pinned model for the bounded AI Image Auto ranking request. */
export const IMAGE_AUTO_ROUTER_MODEL = 'google/gemini-3.1-flash-lite'
// For native video analysis ("watch this video"). A CONSTANT, never the `~latest` alias: this is
// a measurement-sensitive path. Re-pinned 2026-09-07 (ENG-565, docs/probes/2026-09-07-multimodal-
// watch): 2.5-flash spends ~295 tokens per second of video, so a 53-minute YouTube video took 199 s
// against the tool's 200 s timeout and 80 minutes overflowed the 1M context; 3.8-flash spends
// ~88 tokens/s (Gemini 3.x samples 70 tokens per frame, not 258), reading two hours in 90 s for the
// same money per minute, with the correct closing line and timestamp on every probe video.
// ENG-1317 (Andre, 15 Oct: "100% Argon for all") — Gemini 4 Argon for every video: the moments of
// each video we cut (assessed on 8 videos: no failures where 3.8 Flash had 2, coherent stories cut
// from long-form video; ~3× the cost), the agent's watch_video tool and style learning (Andre, same
// day). Re-measured on a long YouTube video before the switch (see the PR).
export const GEMINI_VIDEO_MODEL = 'google/gemini-4-argon'
// ENG-2464 (Andre, 28 Nov) — CUTTING a short video runs on Gemini 4 Hydrogen: the reel window
// (`watchReel`) and the one-video carousel and highlight storyboard (`pickStoryMoments`). ENG-2336
// (Ken, 27 Nov, 8 videos × those 3 jobs through the real code): no failures, as with Argon, tighter
// edges, the same speed, ~45% cheaper once Argon's price doubles on 1 Dec. It wrote English headlines
// on a Malay video, so the storyboard now names the video's language (`videoLanguageRule`).
// ENG-2467 (Andre, 28 Nov) — a carousel, highlight reel or trailer cut from a LONG YouTube video's
// transcript (`pickTalkMoments`) runs on Hydrogen too; its words follow the operator's own words, or
// the video's language when they gave none (`talkLanguageRule`).
// ENG-2476 (Andre, 29 Nov) — the one-moment pick from a transcript (`pickMoment`: a reel from a story
// on a YouTube or X video, and the chat stills' topic) and the YouTube quote bank run on Hydrogen too.
// Both copy the transcript's own words, so their language does not change.
// Watching (`watch_video`), ad checks, style learning and reel template reading stay on Argon above.
// Gemini 4 Neon is banned on our OpenRouter organisation (403), so it is not an option. Should
// Hydrogen lose its provider the same way, every cut asks Argon instead (`isDeadModelPinError`).
export const GEMINI_VIDEO_CUT_MODEL = 'google/gemini-4-hydrogen'
// Used ONLY when OpenRouter reports the pinned model has no provider ("No allowed providers" /
// "No endpoints found") — the dead-pin failure class that took `gemini-2.0-flash-001` down
// silently. Never on a 404 that means the VIDEO is unavailable.
// ENG-2409 — must be served on BOTH Google Vertex (uploaded and social videos) and Google AI
// Studio (YouTube links). 2.5 Flash lost its Vertex endpoint (404 "No allowed providers", 24 and
// 26 Nov 2026), so it could not stand in for those watches. 3.8 Flash was the video model before
// Argon (see above), is on both routes, and on 26 Nov watched a reel's bytes on Vertex and a
// YouTube link on AI Studio through OpenRouter, transcript and breakdown intact.
export const GEMINI_VIDEO_FALLBACK_MODEL = 'google/gemini-3.8-flash'
// Provider slugs for the `provider` routing field. The video split (probe-verified 2026-07-22 and
// re-measured 2026-09-07): YouTube URLs → AI Studio ONLY (Vertex 404s). Base64 data URLs → BOTH,
// but with different REQUEST-BODY caps: AI Studio 20,000,000 bytes (~14 MB of video), Vertex
// 100,000,000 bytes (~74 MB of video). A plain https URL to an MP4 is refused by both. So bytes
// are pinned to Vertex; see MAX_INLINE_VIDEO_BYTES in src/lib/agent/watch-video.ts.
export const OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO = 'google-ai-studio'
export const OPENROUTER_PROVIDER_GOOGLE_VERTEX = 'google-vertex'

/**
 * OpenRouter provider routing — pins a request to specific upstream providers.
 * `{ only: [slug], allow_fallbacks: false }` forces exactly one provider; an impossible
 * route (e.g. a YouTube video_url to Vertex) fails fast with a clean 404 at the gateway
 * instead of silently rerouting.
 */
export interface OpenRouterProviderRouting {
  only?: string[]
  order?: string[]
  allow_fallbacks?: boolean
  require_parameters?: boolean
}

// For Perplexity web search pre-pass (enhance prompt context)
export const PERPLEXITY_SONAR_MODEL = 'perplexity/sonar'
// For Grok live web search (the `:online` suffix enables real-time search). This was pinned to
// `x-ai/grok-4.1-fast:online` in five separate files; xAI deprecated that model (OpenRouter 404s it),
// which silently broke every search path. Centralised here so the next model bump is one line.
export const GROK_SEARCH_MODEL = 'x-ai/grok-4.3:online'
// For lightweight classification (topic classifier gate)
export const HAIKU_MODEL = 'anthropic/claude-haiku-4.5'
// Naming the typeface on a finished slide, for Prepare for Canva (ENG-802). Gemini Flash reads the
// words well but names fonts 15-20% too wide (Montserrat for a narrow grotesque, Sora for Archivo),
// and the wrong name drags the size down with it. This is a separate, small call on the lettering
// alone, so the model can be changed here without touching the layer pass. Not 3.5 Sonnet: that one
// is retired, and OpenRouter answers "No endpoints found" rather than routing it anywhere.
export const FONT_VISION_MODEL = 'qwen/qwen3-vl-235b-a22b-instruct'
const MAX_RETRIES = 3
const RETRY_DELAY = 1000 // 1 second

export type OpenRouterTextPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export interface OpenRouterMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | OpenRouterTextPart[]
}

type VisionContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  // `url` is a public URL (YouTube → google-ai-studio only) or a base64 data URL
  // (data:video/mp4;base64,... → google-vertex or google-ai-studio). Probe-verified split.
  | { type: 'video_url'; video_url: { url: string } }
  // ENG-1551 — a PDF read by the model itself (text and page pictures), base64 data URL.
  | { type: 'file'; file: { filename: string; file_data: string } }

interface OpenRouterVisionMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | VisionContentPart[]
}

type OpenRouterResponseFormat = { type: 'json_object' } | {
  type: 'json_schema'
  json_schema: {
    name: string
    strict: true
    schema: Record<string, unknown>
  }
}

interface OpenRouterRequest {
  model: string
  messages: OpenRouterMessage[]
  temperature?: number
  max_tokens?: number
  stream?: boolean
  reasoning?: OpenRouterReasoning
}

/**
 * How much silent thinking the model does before it answers (ENG-571).
 *
 * Reasoning tokens are billed as output AND spend the `max_tokens` budget, so on any caller whose
 * budget was sized for a non-reasoning model they arrive as truncation, not as thought. Measured on
 * the caption shortener: `gemini-3.8-flash` spent ~575 tokens of a 600-token budget thinking and
 * returned 12 of 12 captions cut off mid-word.
 *
 * ⚠ `effort: 'none'` is NOT universally honoured. `google/gemini-3.8-flash` rejects it outright with
 * `HTTP 400 "Reasoning is mandatory for this endpoint and cannot be disabled"`. Only send it on a
 * model where it has been measured — see `src/lib/ai/text-models.ts`.
 *
 * ⚠ "Anthropic models emit no reasoning tokens at all, so the option is inert for them" — THIS LINE
 * USED TO STAND HERE AND IT IS FALSE FROM SONNET 5 ONWARDS. It was true of every Anthropic model in
 * the repo when it was written, which is exactly why it survived the ENG-552 model swap unread: the
 * morning run left `reasoning` unset on the assumption it could not matter, and
 * `anthropic/claude-sonnet-5` spent 15,331 of a 16,000-token budget thinking. Every editorial
 * routine failed all three attempts on 2026-09-08 and no client got a card. Treat "inert for this
 * vendor" as a claim with an expiry date: measure per MODEL, never per family.
 *
 * ⚠ `{ max_tokens: N }` is a shape OpenRouter documents and this model IGNORED — measured at 12,041
 * reasoning tokens against a 2,000 cap. `effort` is the control that actually bound it here.
 */
export type OpenRouterReasoning = {
  effort: 'none' | 'minimal' | 'low' | 'medium' | 'high'
  exclude?: boolean
}

export interface OpenRouterUrlCitation {
  url: string
  title?: string
  content?: string
}

export interface OpenRouterResponseWithCitations {
  content: string
  citations: OpenRouterUrlCitation[]
}

interface StreamOptions {
  onChunk?: (chunk: string) => void
  onComplete?: (fullText: string) => void
  onError?: (error: Error) => void
}

/** Non-retryable HTTP status codes (client errors that won't succeed on retry) */
function isNonRetryable(status: number): boolean {
  return status >= 400 && status < 500
}

type SafeOpenRouterOutcome = 'http_error' | 'provider_error' | 'invalid_response' | 'transport_error' | 'timeout'

class SafeOpenRouterError extends Error {
  constructor(
    message: string,
    readonly outcome: SafeOpenRouterOutcome,
    readonly status: number | null,
  ) {
    super(message)
    this.name = 'SafeOpenRouterError'
  }
}

/**
 * ENG-2467 — the fixed words an error carries when OpenRouter says the MODEL cannot be served: no
 * provider (404 "No allowed providers" / "No endpoints found"), banned on our organisation (403, as
 * Gemini 4 Neon) or not a model (400). The provider's own text is never kept (it is untrusted), so
 * without these words no caller could tell a dead pin from any other 4xx, and every fallback to
 * another model (`isDeadModelPinError`) stayed silent (probed 28 Nov: the error read only
 * "OpenRouter API error: 403").
 */
export const DEAD_MODEL_PIN_NOTE = 'the model cannot be served'
// Only the MODEL cases: "No endpoints found that support image input" / "matching your data policy" are
// the request's shape, never another model's job.
const DEAD_MODEL_PIN_BODY = /No allowed providers are available for the selected model|No endpoints found for \S+|is not a valid model ID|Model \S{1,120} is banned/i
/** The statuses a dead pin comes with: only their bodies are read (a 429 or 5xx is retried at once, unread). */
const DEAD_MODEL_PIN_STATUSES = new Set([400, 403, 404])

/** " (the model cannot be served)" when the provider's error text says so, else nothing. PURE. */
export function deadModelPinSuffix(providerText: unknown): string {
  return typeof providerText === 'string' && DEAD_MODEL_PIN_BODY.test(providerText.slice(0, 4_000)) ? ` (${DEAD_MODEL_PIN_NOTE})` : ''
}

/** A 400/403/404's body, for `deadModelPinSuffix` only: at most 3 s, else nothing. */
async function errorBodyText(response: Response): Promise<string> {
  if (!DEAD_MODEL_PIN_STATUSES.has(response.status) || typeof response.text !== 'function') return ''
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve(''), 3_000) })
    return (await Promise.race([response.text().catch(() => ''), late])).slice(0, 4_000)
  } finally {
    clearTimeout(timer)
  }
}

function safeProviderStatus(value: unknown): number | null {
  const status = typeof value === 'number' && Number.isInteger(value)
    ? value
    : typeof value === 'string' && /^\d{3}$/.test(value)
      ? Number(value)
      : null
  return status !== null && status >= 100 && status <= 599 ? status : null
}

function safeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/** A completion with its safe transport metadata. `finishReason` is OpenRouter's normalized value
 *  ('stop', 'length', …) or null when the provider omitted it. */
export interface OpenRouterCompletion {
  content: string
  finishReason: string | null
  model: string | null
  usage: {
    promptTokens: number | null
    completionTokens: number | null
    totalTokens: number | null
  } | null
  /**
   * ENG-482 — the `url_citation` URLs the live-search plugin actually retrieved, in order.
   *
   * ⚠ THIS IS THE SEARCH ENVELOPE, NOT THE MODEL'S ANSWER. Measured on 2026-09-03: a scan that
   * correctly reported finding nothing still carried 8 x.com citations, and a Reddit scan that
   * refused carried 29. Rendering this array as "what the answer is based on" therefore shows
   * evidence under a result that has none.
   *
   * Its one honest use is the reverse: as an allow-list of URLs search genuinely returned, against
   * which a URL the MODEL wrote can be checked before it is shown to anyone.
   *
   * OPTIONAL on the type, always emitted by the caller. A pure widening: every fixture that built an
   * `OpenRouterCompletion` before this field existed still type-checks, and a consumer that treats a
   * missing array as "search corroborated nothing" fails in the safe direction.
   */
  annotationUrls?: readonly string[]
  /**
   * ENG-1041 — what OpenRouter says this completion cost, and its request id, so a caller that must
   * charge the call to a client (`workspace_cost_ledger`) can. Null when the provider sent no cost:
   * that is a MISSING cost, never a free call. Optional for the same reason as `annotationUrls`.
   */
  costUsd?: number | null
  requestId?: string | null
}

/**
 * Shared retry + fetch logic for all non-streaming OpenRouter calls.
 * Returns the message content string from the first successful response.
 */
async function callOpenRouterBase(
  payload: object,
  timeout: number,
  label: string,
  maxRetries: number = MAX_RETRIES,
  tag?: string | null,
  attribution?: CostAttribution,
): Promise<string> {
  return (await callOpenRouterBaseDetailed(payload, timeout, label, maxRetries, tag, attribution)).content
}

/** ENG-1141 — one attribution from the older `workspaceId` option and the newer `attribution`. */
function withWorkspace(attribution: CostAttribution | undefined, workspaceId: string | null | undefined): CostAttribution | undefined {
  if (!attribution && !workspaceId) return undefined
  return { ...attribution, workspaceId: attribution?.workspaceId ?? workspaceId ?? null }
}

/** The tags already warned about a `maxRetries` below 1 — once per tag, so each caller is named. */
const warnedZeroAttemptTags = new Set<string>()

/**
 * `maxRetries` counts ATTEMPTS: the loop sends the request that many times. A value below 1 used to
 * send nothing and throw "after 0 attempts" before the network — a trap that shipped four times (the
 * master-lens and guideline-lens coherence passes, the watched-story beat judge, and every ENG-892
 * learning call), each read by its caller as "the provider was down". It now means one attempt, with
 * a warning the first time each tag does it. Used by every OpenRouter loop here (chat and image).
 */
export function attemptBudget(requested: number, tag?: string | null): number {
  if (Number.isFinite(requested) && requested >= 1) return Math.floor(requested)
  const key = tag ?? '(untagged)'
  if (!warnedZeroAttemptTags.has(key)) {
    warnedZeroAttemptTags.add(key)
    console.warn('[openrouter] maxRetries counts attempts; a value below 1 is sent as ONE attempt', { requested, tag: tag ?? null })
  }
  return 1
}

/** ENG-1929 — raw bytes to splice, base64-encoded, where `placeholder` sits in the JSON body. */
interface InlineBytes {
  placeholder: string
  bytes: Uint8Array
}

/** Bytes encoded per chunk; a multiple of 3, so each chunk's base64 has no padding mid-stream. */
const INLINE_CHUNK_BYTES = 3 * 256 * 1024

/**
 * ENG-1929 — the JSON body with one large base64 field, encoded a chunk at a time as fetch reads it.
 *
 * A 40 MB clip used to sit in memory about six times while it was sent: the bytes, their base64
 * string, the data URL, the JSON string, and fetch's encoded copy (measured: ~274 MB above the
 * bytes). Streaming the same body holds the bytes plus one chunk. The body is byte-for-byte what
 * `JSON.stringify` produced before, and its exact length goes in Content-Length so the vendor is
 * sent an ordinary request, not a chunked one. Exported for the test that pins that equality.
 */
export function jsonBodyWithInlineBytes(json: string, inline: InlineBytes): { body: ReadableStream<Uint8Array>; length: number } {
  const at = json.indexOf(inline.placeholder)
  if (at < 0 || json.indexOf(inline.placeholder, at + 1) >= 0) throw new Error('inline media placeholder must appear exactly once')
  const encoder = new TextEncoder()
  const head = encoder.encode(json.slice(0, at))
  const tail = encoder.encode(json.slice(at + inline.placeholder.length))
  const bytes = Buffer.from(inline.bytes.buffer, inline.bytes.byteOffset, inline.bytes.byteLength)
  let offset = 0
  let stage: 'head' | 'bytes' | 'tail' = 'head'
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (stage === 'head') {
        controller.enqueue(head)
        stage = 'bytes'
      } else if (stage === 'bytes' && offset < bytes.length) {
        const end = Math.min(offset + INLINE_CHUNK_BYTES, bytes.length)
        controller.enqueue(new Uint8Array(Buffer.from(bytes.toString('base64', offset, end), 'latin1')))
        offset = end
      } else {
        controller.enqueue(tail)
        controller.close()
      }
    },
  }, { highWaterMark: 0 })
  return { body, length: head.length + 4 * Math.ceil(bytes.length / 3) + tail.length }
}

/**
 * The same call, returning the completion WITH its finish_reason (ENG-250 review F6).
 *
 * The enforcement loop must refuse a truncated rewrite BEFORE parsing: a `length`-terminated JSON
 * body run through a tolerant repair parser becomes a plausible, silently amputated piece — the
 * repair layer exists for unescaped quotes, not for missing tails, and finish_reason is the one
 * definitive signal the two cases cannot fake. Content-only callers keep `callOpenRouterBase`.
 */
async function callOpenRouterBaseDetailed(
  payload: object,
  timeout: number,
  label: string,
  requestedAttempts: number = MAX_RETRIES,
  tag?: string | null,
  attribution?: CostAttribution,
  inline?: InlineBytes,
): Promise<OpenRouterCompletion> {
  const maxRetries = attemptBudget(requestedAttempts, tag)
  let lastError: Error | null = null
  const requestedModel = typeof (payload as { model?: unknown }).model === 'string'
    ? (payload as { model: string }).model
    : 'unknown'
  const meterBase = {
    ...attribution,
    label: `chat:${label}`,
    tag: tag ?? null,
    requestedModel,
    workspaceId: attribution?.workspaceId ?? null,
  }

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    // ENG-571 — one meter row per ATTEMPT. `recorded` stops the catch block from writing a second
    // row for a failure already recorded on the HTTP / wrapped-200 path.
    const started = nowMs()
    let recorded = false
    const recordFailure = (httpStatus: number | null, error: unknown) => {
      if (recorded) return
      recorded = true
      recordAiUsage({
        ...meterBase,
        status: 'error',
        httpStatus,
        errorMessage: shortError(error),
        durationMs: nowMs() - started,
        attempt: attempt + 1,
      })
    }
    try {
      // `usage.include` asks the gateway to return its own cost figure with the token counts.
      const json = JSON.stringify({ ...OPENROUTER_USAGE_ACCOUNTING, ...payload })
      // ENG-1929 — a fresh stream per attempt: a stream body can be read once.
      const streamed = inline ? jsonBodyWithInlineBytes(json, inline) : null
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
          // A stream body is sent chunked unless its length is given; the vendor sees the same request.
          ...(streamed ? { 'Content-Length': String(streamed.length) } : {}),
        },
        body: streamed ? streamed.body : json,
        ...(streamed ? { duplex: 'half' } : {}),
        signal: AbortSignal.timeout(timeout),
      } as RequestInit)

      if (!response.ok) {
        const err = new SafeOpenRouterError(
          `OpenRouter ${label} error: ${response.status}${deadModelPinSuffix(await errorBodyText(response))}`,
          'http_error',
          response.status,
        )
        recordFailure(response.status, err)
        // Don't retry 4xx client errors — they will never succeed
        if (isNonRetryable(response.status)) throw err
        throw err
      }

      const data = await response.json()

      // OpenRouter sometimes returns errors with HTTP 200 + an error in the body.
      // Mirror the pattern in callOpenRouterImageGen (lines 376-394) so all OpenRouter
      // callers surface upstream rate-limit / provider failures instead of swallowing
      // them as "Invalid response format".
      if (data.error) {
        const errCode = safeProviderStatus(typeof data.error === 'object' ? data.error.code : undefined)
        const isRetryable = errCode === 429 || errCode === 502 || errCode === 503
        const userHint = errCode === 429
          ? ' (rate limited — try again in a moment)'
          : errCode === 502 || errCode === 503
            ? ' (upstream provider temporarily unavailable — try again)'
            : ''
        const error = new SafeOpenRouterError(
          `OpenRouter ${label} error${errCode === null ? '' : `: ${errCode}`}${userHint}${deadModelPinSuffix(typeof data.error === 'object' ? data.error.message : data.error)}`,
          'provider_error',
          errCode,
        )
        recordFailure(errCode, error)
        if (isRetryable && attempt < maxRetries - 1) {
          lastError = error
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
          continue
        }
        throw error
      }

      if (!data.choices || !data.choices[0] || !data.choices[0].message) {
        throw new SafeOpenRouterError(
          `Invalid response format from OpenRouter ${label}`,
          'invalid_response',
          null,
        )
      }

      const messageContent = data.choices[0].message.content
      const parsedUsage = parseOpenRouterUsage(data.usage)
      const usage = parsedUsage
        ? {
            promptTokens: parsedUsage.promptTokens,
            completionTokens: parsedUsage.completionTokens,
            totalTokens: parsedUsage.totalTokens,
          }
        : null

      // Provider strings and objects are untrusted. Retain only fixed outcomes and validated
      // transport/token scalars in this diagnostic.
      if (typeof messageContent !== 'string') {
        console.warn(`[openrouter] ${label} returned non-string content — ENG-271`, {
          outcome: 'non_string_content',
          status: safeProviderStatus(response.status),
          promptTokens: usage?.promptTokens ?? null,
          completionTokens: usage?.completionTokens ?? null,
          totalTokens: usage?.totalTokens ?? null,
        })
      }

      recorded = true
      recordAiUsage({
        ...meterBase,
        status: 'ok',
        httpStatus: response.status,
        durationMs: nowMs() - started,
        attempt: attempt + 1,
        returnedModel: typeof data.model === 'string' ? data.model : null,
        promptTokens: parsedUsage?.promptTokens,
        completionTokens: parsedUsage?.completionTokens,
        reasoningTokens: parsedUsage?.reasoningTokens,
        cachedTokens: parsedUsage?.cachedTokens,
        costUsd: parsedUsage?.costUsd,
        finishReason: data.choices[0].finish_reason ?? null,
        requestId: typeof data.id === 'string' ? data.id : null,
      })
      // ENG-482 — the live-search citation envelope. Absent on every non-search call, so this is
      // an empty array for the existing callers rather than a shape change they can notice.
      const rawAnnotations = data.choices[0].message.annotations
      const annotationUrls: string[] = Array.isArray(rawAnnotations)
        ? rawAnnotations
            .map((a: unknown) => {
              if (!a || typeof a !== 'object') return null
              const entry = a as { type?: unknown; url_citation?: { url?: unknown } }
              if (entry.type !== 'url_citation') return null
              const url = entry.url_citation?.url
              return typeof url === 'string' && url.length > 0 && url.length <= 4_000 ? url : null
            })
            .filter((u): u is string => u !== null)
        : []

      return {
        content: messageContent,
        finishReason: data.choices[0].finish_reason ?? null,
        model: typeof data.model === 'string' ? data.model : null,
        usage,
        annotationUrls,
        costUsd: parsedUsage?.costUsd ?? null,
        requestId: typeof data.id === 'string' ? data.id : null,
      }
    } catch (error) {
      const safeError = error instanceof SafeOpenRouterError
        ? error
        : new SafeOpenRouterError(
            `OpenRouter ${label} ${error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timed out' : 'transport failure'}`,
            error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'transport_error',
            null,
          )
      lastError = safeError
      console.error(`[openrouter] ${label} request failed`, {
        attempt: attempt + 1,
        outcome: safeError.outcome,
        status: safeError.status,
      })
      recordFailure(safeError.status, safeError)

      // A provider's safe numeric status is enough to decide whether retrying can help.
      if (safeError.status !== null && isNonRetryable(safeError.status)) {
        break
      }
      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed ${label} after ${maxRetries} attempts. ${lastError?.message || ''}`
  )
}

/**
 * Call an OpenRouter web-grounded model and preserve its standardized URL citations.
 *
 * Most callers only need the answer text, so the shared base intentionally returns a string.
 * Visual-source discovery is different: downstream code must fetch the actual cited pages rather
 * than trust URLs repeated in model prose. Keep this narrow helper explicit so citation provenance
 * is not silently discarded.
 */
export async function callOpenRouterWithCitations(
  systemPrompt: string,
  userPrompt: string,
  options: {
    model?: string
    temperature?: number
    maxTokens?: number
    timeout?: number
    maxResults?: number
    /** The web plugin's search engine. Exa returns article pages; Perplexity is the long-standing default. */
    engine?: 'perplexity' | 'exa'
    /** ENG-571 — the job name recorded on the usage meter. */
    tag?: string | null
    /** ENG-1141 — the run / task / plan item / user this call served. */
    attribution?: CostAttribution
  } = {},
): Promise<OpenRouterResponseWithCitations> {
  const {
    model = PERPLEXITY_SONAR_MODEL,
    temperature = 0.1,
    maxTokens = 1600,
    timeout = 45_000,
    maxResults = 10,
    engine = 'perplexity',
  } = options
  const started = nowMs()
  const meterBase = { ...options.attribution, label: 'citations', tag: options.tag ?? null, requestedModel: model }
  let response: Response
  try {
    response = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
        'X-Title': 'Publisher Lens',
      },
      body: JSON.stringify({
        ...OPENROUTER_USAGE_ACCOUNTING,
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        temperature,
        max_tokens: maxTokens,
        stream: false,
        plugins: [{ id: 'web', engine, max_results: maxResults }],
      }),
      signal: AbortSignal.timeout(timeout),
    })
  } catch (error) {
    recordAiUsage({ ...meterBase, status: 'error', errorMessage: shortError(error), durationMs: nowMs() - started })
    throw error
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok || data.error) {
    const detail = data.error?.message || data.error || JSON.stringify(data)
    const error = new Error(`OpenRouter cited search error: ${response.status} - ${detail}`)
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: shortError(error), durationMs: nowMs() - started })
    throw error
  }
  const message = data.choices?.[0]?.message
  if (!message || typeof message.content !== 'string') {
    const error = new Error('Invalid response format from OpenRouter cited search')
    recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: shortError(error), durationMs: nowMs() - started })
    throw error
  }
  const parsedUsage = parseOpenRouterUsage(data.usage)
  recordAiUsage({
    ...meterBase,
    status: 'ok',
    httpStatus: response.status,
    durationMs: nowMs() - started,
    returnedModel: typeof data.model === 'string' ? data.model : null,
    promptTokens: parsedUsage?.promptTokens,
    completionTokens: parsedUsage?.completionTokens,
    reasoningTokens: parsedUsage?.reasoningTokens,
    cachedTokens: parsedUsage?.cachedTokens,
    costUsd: parsedUsage?.costUsd,
    finishReason: data.choices?.[0]?.finish_reason ?? null,
    requestId: typeof data.id === 'string' ? data.id : null,
  })

  const citations: OpenRouterUrlCitation[] = []
  const seen = new Set<string>()
  for (const annotation of Array.isArray(message.annotations) ? message.annotations : []) {
    const citation = annotation?.type === 'url_citation' ? annotation.url_citation : null
    if (!citation || typeof citation.url !== 'string') continue
    try {
      const url = new URL(citation.url)
      if (!['http:', 'https:'].includes(url.protocol) || seen.has(url.toString())) continue
      seen.add(url.toString())
      citations.push({
        url: url.toString(),
        title: typeof citation.title === 'string' ? citation.title : undefined,
        content: typeof citation.content === 'string' ? citation.content : undefined,
      })
    } catch {
      // Ignore malformed provider annotations.
    }
  }

  return { content: message.content, citations }
}

/**
 * Call OpenRouter API with a full messages array (multi-turn).
 * Used by help/chat routes.
 */
export async function callOpenRouterWithMessages(
  messages: OpenRouterMessage[],
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
    responseFormat?: OpenRouterResponseFormat
    provider?: OpenRouterProviderRouting
    /** ENG-571 — the job name recorded on the usage meter ('writer.article', 'judge.red-line', …). */
    tag?: string | null
    /** Desk this call is for. Recorded on `ai_call_usage.workspace_id`. */
    workspaceId?: string | null
    /** ENG-1141 — the run / task / plan item / user this call served, on its `ai_call_usage` row. */
    attribution?: CostAttribution
    /** ENG-571 — see {@link OpenRouterReasoning}. Omitted entirely when not set. */
    reasoning?: OpenRouterReasoning
  } = {}
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096, model, timeout = 180_000, responseFormat, provider, tag, workspaceId, reasoning, attribution } = options

  const payload = {
    model: model || MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(responseFormat && { response_format: responseFormat }),
    ...(provider && { provider }),
    ...(reasoning && { reasoning }),
  }

  return callOpenRouterBase(payload, timeout, 'Messages API', undefined, tag, withWorkspace(attribution, workspaceId))
}

/**
 * Call OpenRouter API with retry logic
 */
export async function callOpenRouter(
  systemPrompt: string,
  userPrompt: string,
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
    responseFormat?: OpenRouterResponseFormat
    maxRetries?: number
    provider?: OpenRouterProviderRouting
    /** ENG-571 — the job name recorded on the usage meter ('writer.article', 'judge.red-line', …). */
    tag?: string | null
    /** Desk this call is for. Recorded on `ai_call_usage.workspace_id`. */
    workspaceId?: string | null
    /** ENG-1141 — the run / task / plan item / user this call served, on its `ai_call_usage` row. */
    attribution?: CostAttribution
    /** ENG-571 — see {@link OpenRouterReasoning}. Omitted entirely when not set. */
    reasoning?: OpenRouterReasoning
  } = {}
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096, model, timeout = 180_000, responseFormat, maxRetries, provider, tag, workspaceId, reasoning, attribution } = options

  const payload: OpenRouterRequest & { response_format?: OpenRouterResponseFormat; provider?: OpenRouterProviderRouting } = {
    model: model || MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(responseFormat && { response_format: responseFormat }),
    ...(provider && { provider }),
    ...(reasoning && { reasoning }),
  }

  return callOpenRouterBase(payload, timeout, 'API', maxRetries, tag, withWorkspace(attribution, workspaceId))
}

/**
 * `callOpenRouter`, returning the completion WITH its finish_reason (ENG-250 review F6).
 *
 * For callers that must distinguish a complete response from a truncated one before trusting the
 * content — the enforcement loop rejects any rewrite whose finish_reason is not 'stop'. Same
 * payload shape, retries and error handling as `callOpenRouter`.
 */
export async function callOpenRouterWithFinishReason(
  systemPrompt: string,
  userPrompt: string,
  options: {
    temperature?: number
    maxTokens?: number
    model?: string
    timeout?: number
    responseFormat?: OpenRouterResponseFormat
    maxRetries?: number
    provider?: OpenRouterProviderRouting
    /** ENG-571 — the job name recorded on the usage meter ('writer.article', 'judge.red-line', …). */
    tag?: string | null
    /** ENG-571 — see {@link OpenRouterReasoning}. Omitted entirely when not set. */
    reasoning?: OpenRouterReasoning
    /** ENG-1038 — the client the call is for, on its `ai_call_usage` row. */
    workspaceId?: string | null
    /** ENG-1141 — the run / task / plan item / user this call served, on its `ai_call_usage` row. */
    attribution?: CostAttribution
  } = {}
): Promise<OpenRouterCompletion> {
  const { temperature = 0.7, maxTokens = 4096, model, timeout = 180_000, responseFormat, maxRetries, provider, tag, reasoning, workspaceId, attribution } = options
  const payload: OpenRouterRequest & { response_format?: OpenRouterResponseFormat; provider?: OpenRouterProviderRouting } = {
    model: model || MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(responseFormat && { response_format: responseFormat }),
    ...(provider && { provider }),
    ...(reasoning && { reasoning }),
  }
  return callOpenRouterBaseDetailed(payload, timeout, 'API', maxRetries, tag, withWorkspace(attribution, workspaceId))
}

/**
 * ENG-482 — a live-search completion that keeps its citations.
 *
 * ── Why this is not an option on `callOpenRouter` ──
 * `plugins` and `x_search_filter` are search-only request fields, and the thing that makes them
 * worth a separate entry point is the RETURN: every other caller throws the citation envelope away,
 * and a trend scan is the one caller that must inspect it. Keeping it separate means no existing
 * caller's payload grows a field the gateway would price.
 *
 * ── `x_search_filter` is why the window is a server value ──
 * OpenRouter adds xAI's native `x_search` tool for Grok models, and `from_date`/`to_date` are the
 * only enforceable recency bound available on any of these platforms. They are ISO dates, which is
 * exactly the shape `research_topic`'s schema carries a scar about (ENG-335 R2: the model guessed
 * the year, guessed wrong, and search returned a 17-month-old story). So the dates are DERIVED FROM
 * THE CLOCK by the caller and never accepted from the model.
 */
export interface OpenRouterLiveSearchOptions {
  temperature?: number
  maxTokens?: number
  model?: string
  timeout?: number
  maxRetries?: number
  responseFormat?: OpenRouterResponseFormat
  /** Server-derived ISO dates (YYYY-MM-DD). Applies to X search only; other hosts ignore it. */
  xSearchFilter?: { from_date?: string; to_date?: string }
  /** ENG-571 — the job name recorded on the usage meter. */
  tag?: string | null
  /** ENG-1141 — the run / task / plan item / user this call served. */
  attribution?: CostAttribution
}

export async function callOpenRouterLiveSearch(
  systemPrompt: string,
  userPrompt: string,
  options: OpenRouterLiveSearchOptions = {},
): Promise<OpenRouterCompletion> {
  const {
    temperature = 0.2,
    maxTokens = 4096,
    model = GROK_SEARCH_MODEL,
    timeout = 120_000,
    maxRetries,
    responseFormat,
    xSearchFilter,
    tag,
    attribution,
  } = options

  const payload = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: false,
    plugins: [{ id: 'web' }],
    ...(responseFormat && { response_format: responseFormat }),
    ...(xSearchFilter && { x_search_filter: xSearchFilter }),
  }

  return callOpenRouterBaseDetailed(payload, timeout, 'live-search', maxRetries, tag, attribution)
}

/**
 * Call OpenRouter API with streaming
 */
export async function callOpenRouterStream(
  systemPrompt: string,
  userPrompt: string,
  streamOptions: StreamOptions = {},
  options: {
    temperature?: number
    maxTokens?: number
    /** ENG-571 — the job name recorded on the usage meter. */
    tag?: string | null
    /** ENG-1141 — the run / task / plan item / user this call served. */
    attribution?: CostAttribution
  } = {}
): Promise<ReadableStream> {
  const { temperature = 0.7, maxTokens = 4096 } = options
  const { onChunk, onComplete, onError } = streamOptions

  const payload: OpenRouterRequest = {
    model: MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature,
    max_tokens: maxTokens,
    stream: true,
  }

  let fullText = ''
  let lastError: Error | null = null
  const meterBase = { ...options.attribution, label: 'stream', tag: options.tag ?? null, requestedModel: payload.model, streamed: true }

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const started = nowMs()
    /** Set by whichever site already wrote this attempt's meter row. Per-attempt, so a retry that
     *  fails differently still records. */
    let recorded = false
    let ttft: number | null = null
    let streamedUsage: ReturnType<typeof parseOpenRouterUsage> = null
    let streamedModel: string | null = null
    let streamedId: string | null = null
    let streamedFinish: string | null = null
    try {
      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
        },
        body: JSON.stringify({ ...OPENROUTER_USAGE_ACCOUNTING, ...payload }),
        signal: AbortSignal.timeout(180_000), // 180s timeout for streaming
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        const error = new Error(`OpenRouter API error: ${response.status} - ${JSON.stringify(errorData)}`)
        recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: shortError(error), durationMs: nowMs() - started, attempt: attempt + 1 })
        recorded = true
        throw error
      }

      if (!response.body) {
        const error = new Error('No response body from OpenRouter')
        recordAiUsage({ ...meterBase, status: 'error', httpStatus: response.status, errorMessage: shortError(error), durationMs: nowMs() - started, attempt: attempt + 1 })
        recorded = true
        throw error
      }

      // Create a transform stream to process chunks
      const transformStream = new TransformStream({
        async transform(chunk, controller) {
          if (ttft === null) ttft = nowMs() - started
          const text = new TextDecoder().decode(chunk)
          const lines = text.split('\n').filter(line => line.trim() !== '')

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6)

              if (data === '[DONE]') {
                recordAiUsage({
                  ...meterBase,
                  status: 'ok',
                  httpStatus: response.status,
                  durationMs: nowMs() - started,
                  ttftMs: ttft,
                  attempt: attempt + 1,
                  returnedModel: streamedModel,
                  promptTokens: streamedUsage?.promptTokens,
                  completionTokens: streamedUsage?.completionTokens,
                  reasoningTokens: streamedUsage?.reasoningTokens,
                  cachedTokens: streamedUsage?.cachedTokens,
                  costUsd: streamedUsage?.costUsd,
                  finishReason: streamedFinish,
                  requestId: streamedId,
                })
                if (onComplete) {
                  onComplete(fullText)
                }
                continue
              }

              try {
                const parsed = JSON.parse(data)
                if (parsed.usage) streamedUsage = parseOpenRouterUsage(parsed.usage)
                if (typeof parsed.model === 'string') streamedModel = parsed.model
                if (typeof parsed.id === 'string') streamedId = parsed.id
                if (typeof parsed.choices?.[0]?.finish_reason === 'string') streamedFinish = parsed.choices[0].finish_reason
                const content = parsed.choices?.[0]?.delta?.content

                if (content) {
                  fullText += content
                  if (onChunk) {
                    onChunk(content)
                  }
                  controller.enqueue(chunk)
                }
              } catch (e) {
                console.error('Error parsing stream chunk:', e)
              }
            }
          }
        },
      })

      return response.body.pipeThrough(transformStream)
    } catch (error) {
      lastError = error as Error
      // A failure before the response arrived (timeout, network) has no row yet; the two HTTP-level
      // throws above already recorded theirs and say so with `recorded`.
      //
      // This used to test the message text for the prefix those throws happen to use. Any upstream
      // error whose message began the same way — one re-thrown by a wrapper, or a provider echoing
      // our own string back — was then treated as already-recorded and never reached the meter, so
      // the failure was invisible in the table that exists to make failures visible. A flag the
      // recording site sets cannot be spoofed by an error's wording. Same form as
      // `callOpenRouterBaseDetailed`.
      if (!recorded) {
        recordAiUsage({ ...meterBase, status: 'error', errorMessage: shortError(error), durationMs: nowMs() - started, attempt: attempt + 1 })
      }
      console.error(`OpenRouter stream attempt ${attempt + 1} failed:`, error)

      if (onError) {
        onError(lastError)
      }

      // Don't retry on the last attempt
      if (attempt < MAX_RETRIES - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed to generate content after ${MAX_RETRIES} attempts. Please try again later. ${lastError?.message || ''}`
  )
}

export const GPT_IMAGE_2_OPENROUTER_MODEL = 'openai/gpt-image-2'
export const GPT_IMAGE_25_FLARE_OPENROUTER_MODEL = 'openai/gpt-image-2.5-flare'
export const GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL = 'openai/gpt-image-2.5-sunburst'
export type OpenRouterGptImageModel =
  | typeof GPT_IMAGE_2_OPENROUTER_MODEL
  | typeof GPT_IMAGE_25_FLARE_OPENROUTER_MODEL
  | typeof GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL

const GPT_IMAGE_OPENROUTER_MODELS = new Set<string>([
  GPT_IMAGE_2_OPENROUTER_MODEL,
  GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
])

const GPT_IMAGE_SUPPORTED_ASPECT_RATIOS = new Set([
  '1:1',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '16:9',
  '9:16',
  '21:9',
  'auto',
])

/**
 * GPT Image 2 exposes a smaller ratio vocabulary than the carousel renderer. Keep the public
 * render contract at 4:5 and translate only at the provider boundary; the caller normalizes the
 * returned image to the exact 1080x1350 canvas.
 */
function gptImageAspectRatio(aspectRatio: string): string {
  if (GPT_IMAGE_SUPPORTED_ASPECT_RATIOS.has(aspectRatio)) return aspectRatio
  if (aspectRatio === '4:5') return '3:4'
  return 'auto'
}

export interface ImageGenOptions {
  /**
   * REQUIRED, deliberately. This function serves two different vendors on two different request
   * contracts — GPT Image models through the dedicated Images API, and chat-completions image models
   * through `messages` + `modalities`. They differ in price, default timeout, retry count and
   * aspect-ratio handling (`gptImageAspectRatio` silently rewrites 4:5 to 3:4 for GPT and nothing
   * for the others). A default here decides all of that on a caller's behalf without it saying so,
   * which is how a fallback ends up quietly billing a different vendor. Name the model.
   */
  model: string
  aspectRatio?: string     // Both Gemini and GPT Image 2: '9:16' | '1:1' | '16:9' etc.
  quality?: 'low' | 'medium' | 'high'  // GPT Image 2 only
  /** Dedicated Images API resolution tier. Defaults to 2K to preserve existing studio quality. */
  resolution?: '512' | '1K' | '2K' | '4K'
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>  // GPT Image 2: up to 10 input images
  /**
   * Per-attempt timeout, overriding the per-model default below.
   *
   * The defaults assume the image call is the WHOLE request. Inside an agent chat turn it is not:
   * research, verification and synthesis have already spent part of the 300s function budget before
   * the render starts. Measured 2026-07-26 — GPT Image 2 returned its image and the function was then
   * killed at 300s with the result in hand, twice, stranding both runs in `generating` forever.
   * A caller that knows how much budget is left has to be able to say so.
   */
  timeoutMs?: number
  /** Per-call attempt cap, overriding the per-model default. Same reasoning as {@link timeoutMs}. */
  maxRetries?: number
  /** ENG-825 — the job this image is for, written as `ai_call_usage.tag`. Recording only. */
  tag?: string | null
  /** ENG-1141 — the run / task / plan item / user this image served. Recording only. */
  attribution?: CostAttribution
  /**
   * ENG-860 — the caller no longer wants this image (the carousel's other paint of the same slide
   * won). Aborts the request in flight; the attempt is still metered (`status: 'error'`, the abort
   * reason as `error_message`) and is never retried. An already-aborted signal sends nothing.
   */
  signal?: AbortSignal
}

export async function callOpenRouterImageGen(
  prompt: string,
  options: ImageGenOptions,
): Promise<{
  base64Data: string
  mimeType: string
  textResponse?: string
}> {
  const {
    model,
    aspectRatio = '9:16',
    quality,
    resolution = '2K',
    referenceImageBase64s,
    timeoutMs: timeoutOverride,
    maxRetries: retriesOverride,
  } = options

  const isGptImage = GPT_IMAGE_OPENROUTER_MODELS.has(model)
  const providerAspectRatio = isGptImage ? gptImageAspectRatio(aspectRatio) : aspectRatio

  // Chat-based Gemini models keep OpenRouter's multimodal message contract. GPT Image models are served
  // by the dedicated Images API, whose request contract is prompt + input_references rather than
  // messages + modalities. Mixing those two shapes caused the provider request to sit until our
  // 180-second abort instead of reaching the intended GPT Image 2 endpoint.
  //
  // NO IN-REPO CALLER takes the non-GPT branch today: Nano Banana Pro moved to a direct Google call
  // (`gemini-image.ts`) on 2026-08-26, leaving GPT Image 2 as the only model routed here. The branch
  // is kept because it is the whole of this function's multi-vendor contract and re-deriving it
  // costs more than keeping it — but it is held honest ONLY by
  // `__tests__/openrouter-image-gen.test.ts`'s chat-completions case. Delete that test and this
  // becomes sixty lines of live-looking dead code. Delete the branch and delete the test with it.
  const imageConfig = { aspect_ratio: aspectRatio }

  // Build message content: reference images (as base64 data URIs) + text prompt
  const contentParts: Array<{ type: string; text?: string; image_url?: { url: string } }> = []

  // Reference images, as base64 data URIs. Attached for EVERY image model that accepts image input,
  // not just GPT Image 2 — the Gemini/Nano Banana family does too (`input_modalities: ['image',
  // 'text']`). While this was GPT-only, a fallback from GPT to Nano Banana Pro silently dropped the
  // operator's style reference and produced an unconditioned image that LOOKED like a successful
  // render: the silent-drop class this repo keeps re-learning.
  if (referenceImageBase64s?.length) {
    for (const ref of referenceImageBase64s.slice(0, 10)) {
      contentParts.push({
        type: 'image_url',
        image_url: { url: `data:${ref.mimeType};base64,${ref.base64}` },
      })
    }
  }

  contentParts.push({ type: 'text', text: prompt })

  const payload = isGptImage
    ? {
        model,
        prompt,
        n: 1,
        resolution,
        aspect_ratio: providerAspectRatio,
        quality: quality ?? 'medium',
        output_format: 'png',
        ...(referenceImageBase64s?.length
          ? {
              input_references: referenceImageBase64s.slice(0, 10).map((ref) => ({
                type: 'image_url',
                image_url: { url: `data:${ref.mimeType};base64,${ref.base64}` },
              })),
            }
          : {}),
      }
    : {
        model,
        messages: [{ role: 'user', content: contentParts }],
        modalities: ['image', 'text'],
        image_config: imageConfig,
        stream: false,
      }

  // GPT Image 2 needs longer timeout (high quality can take 60-120s) but fewer retries.
  // 270s leaves ~30s post-success headroom under Vercel's 300s maxDuration for upload + DB write + refund path.
  const timeoutMs = timeoutOverride ?? (isGptImage ? 270_000 : 90_000)   // 270s for GPT Image 2 (observed p99 ~164s), 90s for Gemini
  // 2 attempts for GPT (502s come back fast, worth retrying once). A count below 1 is one attempt.
  const maxRetries = attemptBudget(retriesOverride ?? (isGptImage ? 2 : MAX_RETRIES), options.tag)

  let lastError: Error | null = null
  const meterBase = { ...options.attribution, label: 'image', tag: options.tag ?? null, requestedModel: model }

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    // ENG-860 — abandoned before this request went out: nothing is sent, so nothing is metered.
    options.signal?.throwIfAborted()
    const started = nowMs()
    // ENG-571 — one row per attempt; success is recorded where the image is returned, failure in
    // the catch below (every throw in this try lands there).
    const recordImageSuccess = (data: { usage?: unknown; model?: unknown; id?: unknown }, httpStatus: number) => {
      const parsedUsage = parseOpenRouterUsage(data.usage)
      recordAiUsage({
        ...meterBase,
        status: 'ok',
        httpStatus,
        durationMs: nowMs() - started,
        attempt: attempt + 1,
        returnedModel: typeof data.model === 'string' ? data.model : null,
        promptTokens: parsedUsage?.promptTokens,
        completionTokens: parsedUsage?.completionTokens,
        costUsd: parsedUsage?.costUsd,
        requestId: typeof data.id === 'string' ? data.id : null,
      })
    }
    try {
      const response = await fetch(isGptImage ? OPENROUTER_IMAGES_API_URL : OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
          'X-Title': 'Publisher Lens',
        },
        body: JSON.stringify(payload),
        signal: options.signal
          ? AbortSignal.any([AbortSignal.timeout(timeoutMs), options.signal])
          : AbortSignal.timeout(timeoutMs),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        throw new Error(`OpenRouter Image API error: ${response.status} - ${JSON.stringify(errorData)}`)
      }

      const data = await response.json()

      if (isGptImage) {
        // Dedicated Images API response: { data: [{ b64_json, media_type }], usage }.
        // It does not return chat choices/message.images.
        if (data.error) {
          const errCode = typeof data.error === 'object' ? data.error.code : undefined
          const errMsg = typeof data.error === 'string'
            ? data.error
            : (data.error.message || JSON.stringify(data.error))
          throw new Error(`OpenRouter error ${errCode || ''}: ${errMsg}`)
        }

        const image = data.data?.[0]
        if (!image?.b64_json) {
          const debugStr = JSON.stringify(data).slice(0, 500)
          console.error('[OpenRouter Images] Unexpected response structure:', debugStr)
          throw new Error('Invalid response format from OpenRouter Images API')
        }

        recordImageSuccess(data, response.status)
        return {
          base64Data: image.b64_json,
          mimeType: image.media_type || 'image/png',
        }
      }

      // Log raw response structure for debugging (keys only, no image data)
      console.log('[OpenRouter Image] Response keys:', JSON.stringify({
        id: data.id,
        model: data.model,
        hasChoices: !!data.choices,
        choicesLength: data.choices?.length,
        firstChoiceKeys: data.choices?.[0] ? Object.keys(data.choices[0]) : null,
        messageKeys: data.choices?.[0]?.message ? Object.keys(data.choices[0].message) : null,
        error: data.error,
      }))

      // OpenRouter sometimes returns errors with 200 HTTP status but error in body
      if (data.error) {
        const errCode = typeof data.error === 'object' ? data.error.code : undefined
        const errMsg = typeof data.error === 'string' ? data.error : (data.error.message || JSON.stringify(data.error))
        const isRetryable = errCode === 429 || errCode === 502 || errCode === 503
        const userHint = errCode === 429
          ? ' (rate limited — try again in a moment)'
          : errCode === 502 || errCode === 503
            ? ' (upstream provider temporarily unavailable — try again)'
            : ''
        console.error(`[OpenRouter Image] Error in response body: code=${errCode}, message=${errMsg}`)
        const error = new Error(`OpenRouter error ${errCode || ''}: ${errMsg}${userHint}`)
        if (isRetryable && attempt < maxRetries - 1) {
          lastError = error
          recordAiUsage({
            ...meterBase,
            status: 'error',
            httpStatus: typeof errCode === 'number' ? errCode : null,
            errorMessage: shortError(error),
            durationMs: nowMs() - started,
            attempt: attempt + 1,
          })
          console.log(`[OpenRouter Image] Retryable error (${errCode}), attempt ${attempt + 1}/${maxRetries}`)
          await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
          continue
        }
        throw error
      }

      if (!data.choices || !data.choices[0] || !data.choices[0].message) {
        // Log full response (truncated) to diagnose format issues
        const debugStr = JSON.stringify(data).slice(0, 500)
        console.error('[OpenRouter Image] Unexpected response structure:', debugStr)
        throw new Error('Invalid response format from OpenRouter Image API')
      }

      const message = data.choices[0].message

      // Extract image from response
      let base64Data = ''
      let mimeType = 'image/png'

      if (message.images && message.images.length > 0) {
        const imageUrl = message.images[0].image_url?.url || ''
        // Format: data:image/png;base64,<data>
        const [header, data64] = imageUrl.split(',')
        base64Data = data64 || ''
        const mimeMatch = header?.match(/data:(.*?);/)
        if (mimeMatch) mimeType = mimeMatch[1]
      }

      // Extract any text response (may contain refusal reason)
      let textResponse: string | undefined
      if (Array.isArray(message.content)) {
        const textParts = (message.content as VisionContentPart[]).filter(
          (part): part is Extract<VisionContentPart, { type: 'text' }> => part.type === 'text'
        )
        if (textParts.length > 0) {
          textResponse = textParts.map((part) => part.text).join('\n')
        }
      } else if (typeof message.content === 'string') {
        textResponse = message.content
      }

      if (!base64Data) {
        // Content policy refusal — GPT Image 2 returns text instead of image
        const reason = message.refusal || textResponse || 'No image data in OpenRouter response'
        throw new Error(`Image generation refused: ${reason.slice(0, 200)}`)
      }

      recordImageSuccess(data, response.status)
      return { base64Data, mimeType, textResponse }
    } catch (error) {
      lastError = error as Error
      const statusFromMessage = lastError.message.match(/OpenRouter API error:? (\d{3})/)
      recordAiUsage({
        ...meterBase,
        status: 'error',
        // Matched ONCE. This is a last-resort reading of the status out of an error's prose, so it
        // is anchored to the message this file throws ("OpenRouter API error: 429 - …") rather than
        // to `error` anywhere in the string: a provider saying "generation error: 512 px is not a
        // supported size" would otherwise be recorded as HTTP 512, a status that never happened.
        httpStatus: typeof statusFromMessage?.[1] === 'string'
          ? parseInt(statusFromMessage[1], 10)
          : null,
        errorMessage: shortError(error),
        durationMs: nowMs() - started,
        attempt: attempt + 1,
      })
      // ENG-860 — the caller abandoned it: metered above, never retried.
      if (options.signal?.aborted) throw error
      console.error(`OpenRouter Image attempt ${attempt + 1} failed:`, error)

      if (attempt < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY * (attempt + 1)))
      }
    }
  }

  throw new Error(
    `Failed to generate image after ${maxRetries} attempts. ${lastError?.message || ''}`
  )
}

/**
 * Parse JSON from AI response with 3-layer fallback.
 * Uses generic overload for gradual type safety migration.
 *
 * Layer 1: Direct JSON.parse (fastest path)
 * Layer 2: Strip markdown fences (```json ... ```)
 * Layer 3: jsonrepair (fixes truncated JSON, missing quotes, trailing commas, extra text)
 *
 * Returns null instead of throwing on truly invalid input.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseAIResponse<T = any>(response: string): T | null {
  // A NON-STRING is "truly invalid input", so it returns null like everything else this function
  // refuses — it does not throw. The type says `string`, but the value reaching here comes from
  // `data.choices[0].message.content`, which the API returns as **null** when a reasoning model
  // emits only reasoning (or a refusal) and no message content. TypeScript cannot see that, and
  // `null.trim()` threw a TypeError out of every caller that trusted the contract.
  //
  // MEASURED, in the ENG-270 claim-check re-measurement: 14 of 40 real judgements crashed here.
  // In `grounded-judge.ts` the throw escapes the try/catch around the model call (the parse sits
  // outside it), so `checkClaims` recorded `judgeFailed: true` and blocked the piece
  // NON-OVERRIDABLY. The failure direction was safe; the crash meant a handled outage was reported
  // as an exception, and an operator could not even acknowledge it.
  if (typeof response !== 'string') return null
  const text = response.trim()

  // Layer 1: Direct JSON.parse (fastest path)
  try {
    return JSON.parse(text) as T
  } catch {
    // continue to next layer
  }

  // Layer 2: Strip markdown fences (```json ... ```)
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as T
    } catch {
      // continue to next layer
    }
  }

  // Layer 3: jsonrepair (handles trailing text, missing quotes, truncated JSON, etc.)
  try {
    const { jsonrepair } = require('jsonrepair')
    return JSON.parse(jsonrepair(text)) as T
  } catch {
    // all layers exhausted
  }

  console.error('Failed to parse AI response as JSON after 3-layer fallback')
  console.error('Response (first 500 chars):', text.substring(0, 500))
  return null
}

type OpenRouterVisionOptions = {
  temperature?: number
  maxTokens?: number
  model?: string
  timeout?: number
  provider?: OpenRouterProviderRouting
  responseFormat?: OpenRouterResponseFormat
  maxRetries?: number
  reasoning?: OpenRouterReasoning
  /** Usage-meter tag (`ai_call_usage.tag`), so a caller's spend can be read apart. ENG-709. */
  tag?: string | null
  /** ENG-1141 — the run / task / plan item / user this call served. */
  attribution?: CostAttribution
}

/**
 * Call OpenRouter API with vision (multimodal) support.
 * Accepts base64-encoded images or image URLs alongside text.
 */
export async function callOpenRouterVision(
  systemPrompt: string,
  /**
   * `label`, when given, is emitted as a text part immediately BEFORE the image ("Slide 3 of 8:").
   * Anthropic's and Google's own guidance for multi-image prompts: name each image before the model
   * sees it, or "the third image" is a guess about ordering. ENG-567.
   */
  images: Array<({ base64: string; mimeType?: string } | { url: string }) & { label?: string }>,
  userText: string,
  options: OpenRouterVisionOptions = {},
): Promise<string> {
  return (await callOpenRouterVisionDetailed(systemPrompt, images, userText, options)).content
}

/**
 * Vision completion with transport metadata for callers that need bounded routing telemetry.
 * `callOpenRouterVision` remains the content-only compatibility wrapper for existing callers.
 */
export async function callOpenRouterVisionDetailed(
  systemPrompt: string,
  images: Array<({ base64: string; mimeType?: string } | { url: string }) & { label?: string }>,
  userText: string,
  options: OpenRouterVisionOptions = {},
): Promise<OpenRouterCompletion> {
  return callOpenRouterVisionWithFinishReason(systemPrompt, images, userText, options)
}

/**
 * The same vision call, returning finish_reason (ENG-250).
 *
 * A `length` stop must be refused before `parseAIResponse`: jsonrepair turns a truncated body into
 * a plausible amputated object, which is how ENG-527's describer recorded `styleDescribed: true`
 * from a palette-only fragment.
 */
export async function callOpenRouterVisionWithFinishReason(
  systemPrompt: string,
  /**
   * `label`, when given, is emitted as a text part immediately BEFORE the image ("Slide 3 of 8:").
   * Same contract as {@link callOpenRouterVision} — and it has to be spelled here too, because
   * these two are twins that share a body shape and drift apart silently.
   *
   * ⚠ THIS TYPE WAS THE ONE ENG-567 MISSED, AND IT BROKE EVERY PRODUCTION DEPLOY. That change added
   * `label`, updated BOTH function bodies to read `img.label`, and widened only the sibling's
   * signature. `tsc` had nothing to say about the body until the build type-checked it, so three
   * consecutive production deploys failed on `Property 'label' does not exist` while every preview
   * and the whole vitest suite stayed green.
   */
  images: Array<({ base64: string; mimeType?: string } | { url: string }) & { label?: string }>,
  userText: string,
  options: OpenRouterVisionOptions = {},
): Promise<OpenRouterCompletion> {
  const {
    temperature = 0.3,
    maxTokens = 4096,
    model,
    timeout = 180_000,
    provider,
    responseFormat,
    maxRetries,
    reasoning,
  } = options

  const contentParts: VisionContentPart[] = []
  for (const img of images) {
    if (img.label) contentParts.push({ type: 'text' as const, text: img.label })
    if ('url' in img) {
      contentParts.push({ type: 'image_url' as const, image_url: { url: img.url } })
    } else {
      const mime = img.mimeType || 'image/jpeg'
      contentParts.push({ type: 'image_url' as const, image_url: { url: `data:${mime};base64,${img.base64}` } })
    }
  }

  contentParts.push({ type: 'text' as const, text: userText })

  const messages: OpenRouterVisionMessage[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: contentParts },
  ]

  const payload = {
    model: model || VISION_MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(provider && { provider }),
    ...(responseFormat && { response_format: responseFormat }),
    ...(reasoning && { reasoning }),
  }

  return callOpenRouterBaseDetailed(payload, timeout, 'Vision API', maxRetries, options.tag, options.attribution)
}

/**
 * ENG-1551 — a PDF read natively by the model: its text AND what its pages show (colour swatches,
 * type specimens), which text extraction alone misses. OpenRouter's `file-parser` plugin with the
 * `native` engine hands the file to models that read PDFs themselves (Gemini); it is not converted
 * to text first. One attempt by default: the file is the whole payload, and a retry resends it.
 */
export async function callOpenRouterPdf(
  systemPrompt: string,
  pdf: { base64: string; filename: string },
  userText: string,
  // A model that reads PDFs itself is required: the default vision model does not.
  options: OpenRouterVisionOptions & { model: string },
): Promise<OpenRouterCompletion> {
  const { temperature = 0, maxTokens = 4096, model, timeout = 120_000, provider, responseFormat, maxRetries = 1, reasoning } = options
  const messages: OpenRouterVisionMessage[] = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        { type: 'text' as const, text: userText },
        { type: 'file' as const, file: { filename: pdf.filename, file_data: `data:application/pdf;base64,${pdf.base64}` } },
      ],
    },
  ]
  const payload = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }],
    ...(provider && { provider }),
    ...(responseFormat && { response_format: responseFormat }),
    ...(reasoning && { reasoning }),
  }
  return callOpenRouterBaseDetailed(payload, timeout, 'PDF API', maxRetries, options.tag, options.attribution)
}

/**
 * Call OpenRouter API with a native video input (the "watch this video" path).
 * Accepts a public URL or a base64 clip and returns the model's analysis text.
 *
 * PROVIDER SPLIT (probe-verified 2026-07-22, scripts/test-gemini-video-openrouter.mjs):
 * a YouTube URL routes ONLY to google-ai-studio (Vertex 404s at the gateway); a base64 data
 * URL routes to google-vertex (and, empirically, google-ai-studio at small sizes). The caller
 * MUST pass the matching `provider` pin — without one, OpenRouter may route to a provider
 * that cannot accept the input shape. Longer timeout than vision: ingestion is server-side.
 *
 * RETRIES: defaults to 1 (a single attempt). Same reasoning as callOpenRouterImageGen's GPT
 * path — a 240s timeout already sits close to Vercel's 300s maxDuration, so a second full
 * attempt (480s) can never complete in a serverless window, and retrying a video-ingest
 * timeout with the same large payload is low-value. Callers with a shorter per-call `timeout`
 * can opt into more via `maxRetries`.
 */
export async function callOpenRouterVideo(
  systemPrompt: string,
  video: OpenRouterVideoInput,
  userText: string,
  options: CallOpenRouterVideoOptions = {}
): Promise<string> {
  return (await callOpenRouterVideoDetailed(systemPrompt, video, userText, options)).content
}

/** A public URL, a base64 clip, or (ENG-1929) the clip's raw bytes, streamed into the body. */
export type OpenRouterVideoInput =
  | { url: string }
  | { base64: string; mimeType?: string }
  | { bytes: Uint8Array; mimeType?: string }

export interface CallOpenRouterVideoOptions {
  temperature?: number
  maxTokens?: number
  model?: string
  timeout?: number
  provider?: OpenRouterProviderRouting
  maxRetries?: number
  /**
   * ENG-778 — see {@link OpenRouterReasoning}. The video model is a THINKING model and its thinking
   * spends `max_tokens`: measured on a 53-minute video, 7,866 of an 8,192 budget went to reasoning
   * and the visible transcript stopped after ninety seconds with `finish_reason: length`.
   */
  reasoning?: OpenRouterReasoning
  /** ENG-779 — the job name on the `ai_call_usage` row (e.g. `watch.safety_retry`). */
  tag?: string | null
  /** ENG-1041 — the client the call is for, on its `ai_call_usage` row. */
  workspaceId?: string | null
  /** ENG-1141 — the run / task / plan item / user this call served. */
  attribution?: CostAttribution
  /**
   * ENG-2015 — more parts sent after the video in the same message, e.g. close-together frames as
   * pictures with a line saying which seconds they cover. Base64 images only.
   */
  extraParts?: Array<{ type: 'text'; text: string } | { type: 'image'; base64: string; mimeType: string }>
}

/**
 * The same video call, returning the completion WITH its finish_reason (ENG-778).
 *
 * A transcript that ends because the answer budget ran out is not a transcript of the video; it is
 * a transcript of its opening. `finish_reason` is the one signal that cannot be faked by a reply
 * that happens to end on a full stop, so the watch path reads it and marks the result partial.
 */
export async function callOpenRouterVideoDetailed(
  systemPrompt: string,
  video: OpenRouterVideoInput,
  userText: string,
  options: CallOpenRouterVideoOptions = {}
): Promise<OpenRouterCompletion> {
  const { temperature = 0.3, maxTokens = 4096, model, timeout = 240_000, provider, maxRetries = 1, reasoning, tag, workspaceId, attribution, extraParts = [] } = options

  // ENG-1929 — raw bytes are encoded into the body as it streams, never held as one big string.
  let inline: InlineBytes | undefined
  let videoUrl: string
  if ('url' in video) {
    videoUrl = video.url
  } else if ('bytes' in video) {
    inline = { placeholder: `a47-inline-video-${crypto.randomUUID()}`, bytes: video.bytes }
    videoUrl = `data:${video.mimeType || 'video/mp4'};base64,${inline.placeholder}`
  } else {
    videoUrl = `data:${video.mimeType || 'video/mp4'};base64,${video.base64}`
  }
  const videoPart: VisionContentPart = { type: 'video_url' as const, video_url: { url: videoUrl } }

  const messages: OpenRouterVisionMessage[] = [
    { role: 'system', content: systemPrompt },
    {
      role: 'user',
      content: [
        videoPart,
        ...extraParts.map((p): VisionContentPart =>
          p.type === 'text' ? p : { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.base64}` } }),
        { type: 'text' as const, text: userText },
      ],
    },
  ]

  const payload = {
    model: model || GEMINI_VIDEO_MODEL,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
    ...(provider && { provider }),
    ...(reasoning && { reasoning }),
  }

  return callOpenRouterBaseDetailed(payload, timeout, 'Video API', maxRetries, tag, withWorkspace(attribution, workspaceId), inline)
}
