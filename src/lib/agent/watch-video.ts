/**
 * watch_video (plan 2026-07-22-005 U3 — YouTube leg; extended 2026-09-07 by ENG-565 to video
 * BYTES) — the "watch this video" half. Mirrors the read-image-url.ts split: pure validation + the
 * vendor orchestration live here; the metered executor (deduct → try → refund) lives in
 * agent-tools.ts.
 *
 * ─── Two ways in, one prompt out ───
 *
 * `analyzeYouTubeVideo(url)` hands a PUBLIC URL to Gemini and Gemini fetches it — which is exactly
 * why the host allowlist is the security boundary: without it, the tool would be an open redirect
 * that drives Gemini to fetch an arbitrary attacker-supplied URL. So a non-YouTube host is refused
 * HERE, before any spend and before the URL is ever forwarded (AE5).
 *
 * `analyzeVideoBytes(bytes)` sends the video itself, base64-encoded, for everything that is NOT a
 * YouTube URL: a TikTok or Instagram clip we fetched through Apify, or a file the operator dropped
 * into the chat. It never fetches anything — acquisition is the caller's job and happens behind the
 * caller's own host allowlists (downloadBoundedVideo). Measured 2026-09-07: a plain https URL to an
 * MP4 is refused by both Google providers through OpenRouter ("Cannot fetch content from the
 * provided URL"), so bytes are the only transport, and they are pinned to google-vertex because
 * AI Studio's request-body cap is 20,000,000 bytes (~14 MB of video) while Vertex's is
 * 100,000,000 (~74 MB). An unpinned request routed to AI Studio and 413'd at 22 MB.
 *
 * Both legs return the same two text sections (`## TRANSCRIPT` / `## BREAKDOWN`) that every reader
 * already handles; the devil review of the plan cut a structured JSON shape as premature.
 */

import {
  callOpenRouterVideoDetailed,
  GEMINI_VIDEO_FALLBACK_MODEL,
  GEMINI_VIDEO_MODEL,
  OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
  type OpenRouterProviderRouting,
} from '@/lib/ai/openrouter'
import { WATCH_VIDEO_CREDIT_COST } from './tool-costs'
import { WATCH_VIDEO_SYSTEM } from '@/lib/ai/youtube-prompts'

/** Metered per call, before the vendor request (KTD4/R22). A native-video read is heavier than a
 *  single image read (10–50× the input tokens) but far cheaper than generation — see the plan's
 *  cost appendix. Flat: one Gemini call, no duration lookup. */
export { WATCH_VIDEO_CREDIT_COST }

/**
 * The most video we will base64 into one request. 70 MiB (73.4 MB) encodes to ~97.9 MB, under
 * Vertex's measured 100,000,000-byte body cap with room for the prompt. (The probe's 73.7 MB clip
 * became a 103 MB body and 413'd — base64 adds a third.) Anything larger must be shrunk first
 * (prepare-video.ts) or refused — never sent and 413'd after the credits were charged.
 */
export const MAX_INLINE_VIDEO_BYTES = 70 * 1024 * 1024

/**
 * Above this the caller shrinks the video before sending. Not the cap — a margin: a 70 MB body plus
 * its base64 copy plus the JSON envelope is ~240 MB of function memory, and a 15-minute clip at
 * 480p / 2 fps / mono lands near 25 MB anyway, so shrinking costs nothing the model would miss
 * (Gemini samples one frame per second regardless).
 */
export const SHRINK_ABOVE_BYTES = 40 * 1024 * 1024

/** Andre's agreed scope (2026-09-07 D2): uploads and social clips up to about fifteen minutes. */
export const MAX_VIDEO_SECONDS = 15 * 60

/**
 * ENG-778 — the most YouTube the watch can take, refused BEFORE the vendor call when the length is
 * known. Measured 2026-09-21: Gemini ingests ~91 tokens per second of video, so ~3 h 10 m fills the
 * 1,048,576-token context and the call dies with a bare 400 after ~40 s; a 2 h 03 m video ingested
 * in 75 s. Two and a half hours leaves the answer room inside the 200 s call budget.
 */
export const MAX_YOUTUBE_SECONDS = 150 * 60

/**
 * ENG-778 — from here the transcript is CONDENSED rather than verbatim. A verbatim transcript of a
 * two-hour conversation is ~25k tokens, which the model cannot write inside the call budget; a
 * timestamped condensation that reaches the ending is what a writer can actually use, and it is
 * honest about being one (`transcriptMode`). Under this the transcript stays verbatim, as before.
 */
export const LONG_VIDEO_SECONDS = 30 * 60

/**
 * ENG-778 — the answer budget. It was 8,192, and on a 53-minute video 7,866 of those went to the
 * model's own thinking (`finish_reason: length`, transcript of the first ninety seconds, tool said
 * success). Reasoning is now `low` AND the budget is four times wider.
 */
export const WATCH_VIDEO_MAX_TOKENS = 32_768

/** D11: 200 MB at source this pass; 500 MB needs resumable uploads and is a follow-up. */
export const MAX_SOURCE_VIDEO_BYTES = 200 * 1024 * 1024

/**
 * How many videos one turn may watch. A model in a loop can now trigger a 3-credit read from any
 * pasted link; this bounds a runaway turn at 9 credits the way `MAX_CHAT_ATTACHMENTS_PER_TURN`
 * bounds uploads. Counted on the turn state, so the durable path sees it across calls.
 */
export const MAX_WATCH_VIDEO_PER_TURN = 3

/** Platform captions are a seed, not the answer; cap what we paste so they cannot crowd the prompt. */
const MAX_SEED_TRANSCRIPT_CHARS = 20_000

/** The literal heading the model must emit; the transcript/breakdown split keys on it. */
const BREAKDOWN_SENTINEL = '## BREAKDOWN'

/**
 * ENG-577 — the literal heading for the VERBATIM on-screen words.
 *
 * A section of its own rather than a parse of the breakdown's `**On-screen text:**` bullet, because
 * that bullet was specified as "quote the words AND describe their style and placement" — one blob
 * of the poster's words mixed with our own analysis. A silent video now cites from these words, and
 * citing our description of a font as something the video said is exactly the kind of invented claim
 * the source chain exists to prevent. The prompt puts style back under BREAKDOWN and keeps this
 * section to nothing but the words.
 */
const ON_SCREEN_TEXT_SENTINEL = '## ON-SCREEN TEXT'

/** What the model writes when a video shows no words at all. Treated as empty, never as content. */
const NO_ON_SCREEN_TEXT = /^\(?\s*none\s*\)?\.?$/i

/**
 * The YouTube host allowlist (subdomain-inclusive). Membership is the AE5 gate: a host NOT in this
 * set is refused before Gemini. Host-only by design — a channel/playlist URL passes the host check
 * and Gemini simply returns that it cannot analyse it (a clean, cheap outcome); path-shape
 * validation is a deferred hardening.
 */
const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])

export type WatchVideoErrorCode =
  | 'invalid_url' // not a parseable http(s) URL
  | 'bad_host' // parseable, but not a host we can watch (AE5 refusal)
  | 'unavailable' // the platform says private / removed / age- or region-restricted
  | 'too_large' // more bytes than any transport we have will carry
  | 'too_long' // longer than the agreed fifteen minutes (clips) or two and a half hours (YouTube)
  | 'unsupported_post' // a post shape we do not read (a TikTok photo slideshow, a carousel here)
  | 'vendor_error' // any other failure from the video call

export class WatchVideoError extends Error {
  constructor(
    public readonly code: WatchVideoErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'WatchVideoError'
  }
}

export type YouTubeUrlCheck =
  | { ok: true; url: string }
  | { ok: false; code: Extract<WatchVideoErrorCode, 'invalid_url' | 'bad_host'>; message: string }

/**
 * Validate that `raw` is a well-formed http(s) URL on an allowed YouTube host (AE5). Pure and
 * side-effect-free — no fetch, no spend. Returns the normalized URL on success.
 */
export function validateYouTubeUrl(raw: string): YouTubeUrlCheck {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) {
    return { ok: false, code: 'invalid_url', message: 'A YouTube URL is required.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, code: 'invalid_url', message: 'That is not a valid URL.' }
  }

  // Only http(s). Rejects javascript:, data:, file:, etc. before the host check.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, code: 'invalid_url', message: 'The URL must start with http:// or https://.' }
  }

  // `URL` already lowercases the hostname; lowercase again defensively. A trailing-dot host
  // (`youtube.com.`) is NOT in the set and is therefore refused — fail-closed is correct here.
  const host = parsed.hostname.toLowerCase()
  if (!YOUTUBE_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'bad_host',
      message: `Only YouTube links are supported right now (got "${host}"). Paste a youtube.com or youtu.be URL.`,
    }
  }

  return { ok: true, url: parsed.toString() }
}

export type VideoTransport =
  | { kind: 'inline' }
  | { kind: 'shrink' }
  | { kind: 'refuse'; code: Extract<WatchVideoErrorCode, 'too_large' | 'too_long'>; message: string }

/**
 * Decide how a video of `bytes` and (when known) `durationSeconds` reaches Gemini. Pure, so the
 * executor's spend decision is testable without a binary: refusals here cost nothing, `shrink`
 * means run ffmpeg first, `inline` means base64 as-is.
 */
export function decideVideoTransport(bytes: number, durationSeconds?: number | null): VideoTransport {
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > MAX_VIDEO_SECONDS) {
    return {
      kind: 'refuse',
      code: 'too_long',
      message: `That video is ${Math.round(durationSeconds / 60)} minutes long; the agent can watch up to ${MAX_VIDEO_SECONDS / 60} minutes.`,
    }
  }
  if (bytes > MAX_SOURCE_VIDEO_BYTES) {
    return {
      kind: 'refuse',
      code: 'too_large',
      message: `That video is ${Math.round(bytes / 1024 / 1024)} MB; the agent can take up to ${MAX_SOURCE_VIDEO_BYTES / 1024 / 1024} MB.`,
    }
  }
  if (bytes > SHRINK_ABOVE_BYTES) return { kind: 'shrink' }
  return { kind: 'inline' }
}

export interface WatchVideoAnalysis {
  /** The spoken-word transcript (empty string if the model omitted the sentinel — see splitAnalysis). */
  transcript: string
  /** The structural/style breakdown (Hook / Pacing / On-screen text style / Composition / Overall). */
  breakdown: string
  /**
   * ENG-577 — the words shown ON SCREEN, verbatim, one per line. Empty when the video shows none,
   * and empty for any replayed result recorded before this section existed.
   *
   * This is the poster's own writing, which is what makes it citable for a silent video. It is NOT
   * our description of that text — that stays in {@link breakdown}.
   */
  onScreenText: string
  /** The raw model reply, before the sentinel split — kept for debugging, not surfaced to the model. */
  raw: string
  /** Which model actually answered — the pin, or the fallback after a dead-pin error. */
  model: string
  /**
   * ENG-778 — true when the model's answer was cut off by the token budget (`finish_reason:
   * length`). The transcript then covers the OPENING of the video, not the video, and every reader
   * must say so instead of presenting an ending it never received.
   */
  partial: boolean
  /** OpenRouter's normalised finish_reason, or null when the provider omitted it. */
  finishReason: string | null
  /** `verbatim` under {@link LONG_VIDEO_SECONDS}; `condensed` (timestamped passages) above it. */
  transcriptMode: 'verbatim' | 'condensed'
}

/**
 * Split the model reply into transcript + on-screen text + breakdown on their literal sentinels.
 *
 * Fallback-safe in the same direction it always was: if `## BREAKDOWN` is absent (a malformed
 * reply), the WHOLE reply becomes the breakdown and the other two are empty — the analysis is never
 * dropped. If `## ON-SCREEN TEXT` is absent, which is every reply recorded before ENG-577 and every
 * durable replay of one, the transcript/breakdown split is byte-for-byte what it was and the new
 * field is empty. An absent section must read as "we do not have these words", never as "the video
 * showed none" — a silent video would then cite an empty excerpt.
 */
export function splitAnalysis(
  raw: string,
): { transcript: string; breakdown: string; onScreenText: string } {
  const breakdownIdx = raw.indexOf(BREAKDOWN_SENTINEL)
  if (breakdownIdx === -1) {
    return { transcript: '', breakdown: raw.trim(), onScreenText: '' }
  }
  const breakdown = raw.slice(breakdownIdx).trim() // keep the "## BREAKDOWN" heading
  const head = raw.slice(0, breakdownIdx)

  const onScreenIdx = head.indexOf(ON_SCREEN_TEXT_SENTINEL)
  const transcriptPart = onScreenIdx === -1 ? head : head.slice(0, onScreenIdx)
  const transcript = transcriptPart
    // Drop a leading "## TRANSCRIPT" heading if the model emitted one.
    .replace(/^\s*#{1,6}\s*TRANSCRIPT\s*/i, '')
    .trim()

  if (onScreenIdx === -1) return { transcript, breakdown, onScreenText: '' }
  const onScreenRaw = head
    .slice(onScreenIdx + ON_SCREEN_TEXT_SENTINEL.length)
    .trim()
  return {
    transcript,
    breakdown,
    onScreenText: NO_ON_SCREEN_TEXT.test(onScreenRaw) ? '' : onScreenRaw,
  }
}

/** Pure: which transcript shape a video of this length gets. Unknown length → verbatim, as before. */
export function transcriptModeFor(durationSeconds?: number | null): 'verbatim' | 'condensed' {
  return typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > LONG_VIDEO_SECONDS
    ? 'condensed'
    : 'verbatim'
}

export function watchInstruction(focus?: string, durationSeconds?: number | null): string {
  const trimmedFocus = (focus ?? '').trim()
  const base = trimmedFocus
    ? `Watch this video. Pay special attention to: ${trimmedFocus}. Still return BOTH the "## TRANSCRIPT" and "## BREAKDOWN" sections in full.`
    : 'Watch this video and return the "## TRANSCRIPT" and "## BREAKDOWN" sections exactly as instructed.'
  if (transcriptModeFor(durationSeconds) !== 'condensed') return base
  // ENG-778 — a long video. Verbatim would not fit the answer budget; what matters is that the
  // transcript reaches the END, because a writer handed the opening minutes and told nothing else
  // will invent the rest.
  const minutes = Math.round((durationSeconds as number) / 60)
  return (
    `${base}\n\nThis video is about ${minutes} minutes long. The TRANSCRIPT section must cover the WHOLE video from the ` +
    'first minute to the last: write it as timestamped passages ([mm:ss] or [h:mm:ss]) that condense the speech ' +
    'faithfully, quoting verbatim where the exact words matter (names, numbers, claims, the closing remarks). ' +
    'Keep the transcript under about 5,000 words. Never stop before the video ends, and never fill in anything ' +
    'you did not watch.'
  )
}

/**
 * The dead-pin failure class: OpenRouter has no provider for the requested MODEL. This is the only
 * error the fallback model is for. A 404 that means the VIDEO is unavailable, a 413 body cap, or a
 * timeout must NOT fall back — a second full attempt with the same input cannot help and doubles
 * the wall clock inside a charged region.
 */
export function isDeadModelPinError(message: string): boolean {
  return /No allowed providers|No endpoints found|is not a valid model|model .{0,80}not (?:found|available)/i.test(message)
}

interface WatchReply {
  raw: string
  model: string
  finishReason: string | null
}

async function runWatch(
  video: { url: string } | { base64: string; mimeType?: string },
  userText: string,
  provider: OpenRouterProviderRouting,
): Promise<WatchReply> {
  const options = {
    provider,
    // ENG-778 — the budget the model's thinking AND its answer share; see WATCH_VIDEO_MAX_TOKENS.
    maxTokens: WATCH_VIDEO_MAX_TOKENS,
    // ENG-778 — think less, transcribe more. `none` is refused by this model (HTTP 400); `low` is
    // the floor it honours.
    reasoning: { effort: 'low' as const },
    // Leave headroom under the chat route's 300s maxDuration for the model's follow-up turn.
    timeout: 200_000,
    // Single attempt: a 200s video-ingest timeout can't be usefully retried in a serverless window.
    maxRetries: 1,
  }
  try {
    const reply = await callOpenRouterVideoDetailed(WATCH_VIDEO_SYSTEM, video, userText, { ...options, model: GEMINI_VIDEO_MODEL })
    return { raw: reply.content, model: GEMINI_VIDEO_MODEL, finishReason: reply.finishReason }
  } catch (e) {
    const msg = (e as Error).message || ''
    if (!isDeadModelPinError(msg)) throw e
    console.warn(`[watch_video] ${GEMINI_VIDEO_MODEL} has no provider on this route; falling back to ${GEMINI_VIDEO_FALLBACK_MODEL}`)
    const reply = await callOpenRouterVideoDetailed(WATCH_VIDEO_SYSTEM, video, userText, { ...options, model: GEMINI_VIDEO_FALLBACK_MODEL })
    return { raw: reply.content, model: GEMINI_VIDEO_FALLBACK_MODEL, finishReason: reply.finishReason }
  }
}

function finishAnalysis(reply: WatchReply, transcriptMode: 'verbatim' | 'condensed'): WatchVideoAnalysis {
  const { raw, model, finishReason } = reply
  if (!raw.trim()) {
    throw new WatchVideoError('vendor_error', 'The model returned an empty analysis.')
  }
  // ENG-778 — `length` means the budget ran out mid-answer. The split below still salvages whatever
  // came back (never drop paid work), but the result is flagged so no reader can mistake the
  // opening minutes for the whole video.
  const partial = finishReason === 'length'
  if (partial) console.warn(`[watch_video] ${model} answer truncated (finish_reason=length, ${raw.length} chars)`)
  return { ...splitAnalysis(raw), raw, model, partial, finishReason, transcriptMode }
}

/**
 * "Watch" a public YouTube video via Gemini native video through OpenRouter and return a transcript
 * plus a structural/style breakdown. Pins the request to google-ai-studio with fallbacks OFF (the
 * only provider that accepts a YouTube URL — proven in U1); a private / removed video surfaces as
 * an upstream 404 which we map to a handled {@link WatchVideoError}.
 *
 * The caller MUST pass an already-validated URL (see {@link validateYouTubeUrl}).
 */
export async function analyzeYouTubeVideo(
  url: string,
  focus?: string,
  opts: {
    /**
     * ENG-778 — the length from the free pre-check, when it could be read. Over
     * {@link MAX_YOUTUBE_SECONDS} the watch is refused HERE, before the vendor call; unknown
     * (`null`/`undefined`) proceeds as before and relies on `finish_reason`.
     */
    durationSeconds?: number | null
  } = {},
): Promise<WatchVideoAnalysis> {
  const duration = opts.durationSeconds
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > MAX_YOUTUBE_SECONDS) {
    throw new WatchVideoError(
      'too_long',
      `That video is ${formatDuration(duration)} long; the agent can watch YouTube videos up to about ${formatDuration(MAX_YOUTUBE_SECONDS)}.`,
    )
  }
  const transcriptMode = transcriptModeFor(duration)
  let result: WatchReply
  try {
    result = await runWatch({ url }, watchInstruction(focus, duration), {
      // Pin to the one provider that accepts a YouTube URL; no silent reroute (U1/KTD1).
      only: [OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO],
      allow_fallbacks: false,
    })
  } catch (e) {
    const msg = (e as Error).message || ''
    // With AI Studio pinned and the dead-pin class already handled by the fallback, a 404 here
    // means YouTube itself refused the fetch (private / removed / age- or region-restricted).
    // Surface it as a clean, refundable error rather than a raw stack.
    if (/\b404\b/.test(msg) || /unavailable|private|not found|removed|no video|Cannot fetch content/i.test(msg)) {
      throw new WatchVideoError(
        'unavailable',
        'That video could not be read — it may be private, age-restricted, removed, or region-locked.',
      )
    }
    throw new WatchVideoError('vendor_error', msg || 'The video analysis failed.')
  }
  return finishAnalysis(result, transcriptMode)
}

/** "2 h 30 m" / "53 min" — for the operator-facing refusal. */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds / 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} h` : `${h} h ${m} m`
}

export interface VideoBytesInput {
  bytes: Buffer
  /** Defaults to video/mp4 — the only container our acquisition paths produce. */
  mimeType?: string
  /**
   * Captions the platform itself published (TikTok's WebVTT, for instance). Passed to the model as
   * a hint to verify against the audio, never as the answer — machine captions drop names and
   * numbers, which are exactly what a newsroom quotes.
   */
  seedTranscript?: string
}

/**
 * "Watch" a video we already hold the bytes of. Pinned to google-vertex with fallbacks OFF: the
 * one provider whose request-body cap admits a real clip (measured 2026-09-07). Refuses above
 * {@link MAX_INLINE_VIDEO_BYTES} before any call — a 413 after the charge landed is the failure
 * this guard exists to make impossible.
 */
export async function analyzeVideoBytes(input: VideoBytesInput, focus?: string): Promise<WatchVideoAnalysis> {
  const { bytes } = input
  if (!bytes || bytes.length === 0) {
    throw new WatchVideoError('vendor_error', 'The video file was empty.')
  }
  if (bytes.length > MAX_INLINE_VIDEO_BYTES) {
    throw new WatchVideoError(
      'too_large',
      `That video is ${Math.round(bytes.length / 1024 / 1024)} MB; the most that can be sent in one piece is ${Math.floor(MAX_INLINE_VIDEO_BYTES / 1024 / 1024)} MB.`,
    )
  }

  const seed = (input.seedTranscript ?? '').trim().slice(0, MAX_SEED_TRANSCRIPT_CHARS)
  const userText = seed
    ? `${watchInstruction(focus)}\n\nCaptions supplied by the platform (machine-generated; verify them against the audio and correct them in the transcript):\n${seed}`
    : watchInstruction(focus)

  let result: WatchReply
  try {
    result = await runWatch(
      { base64: bytes.toString('base64'), mimeType: input.mimeType || 'video/mp4' },
      userText,
      { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
    )
  } catch (e) {
    const msg = (e as Error).message || ''
    if (/\b413\b/.test(msg) || /exceeds the provider maximum size|Request Entity Too Large/i.test(msg)) {
      throw new WatchVideoError('too_large', 'That video is too large to send to the model in one piece.')
    }
    throw new WatchVideoError('vendor_error', msg || 'The video analysis failed.')
  }
  // Clips are capped at fifteen minutes, so the transcript is always verbatim here.
  return finishAnalysis(result, 'verbatim')
}
