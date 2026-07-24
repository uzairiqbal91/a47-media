/**
 * watch_video (plan 2026-07-22-005, U3 — YouTube leg / R19, R20, R22) — the "watch this video"
 * half. Mirrors the read-image-url.ts split: pure validation + the vendor orchestration live here;
 * the metered executor (deduct → try → refund) lives in agent-tools.ts.
 *
 * ─── Why host-validate BEFORE forwarding to Gemini (AE5) ───
 *
 * Unlike read_image_url, this tool NEVER fetches the URL itself — it hands the URL to Gemini
 * (through OpenRouter, pinned to google-ai-studio) and Gemini fetches it. That is exactly why the
 * host allowlist is the security boundary: without it, the tool would be an open redirect that
 * drives Gemini to fetch an arbitrary attacker-supplied URL. So a non-YouTube host is refused HERE,
 * before any spend and before the URL is ever forwarded. The provider pin is enforced at the
 * gateway too (a wrong pin 404s — proven in the U1 spike), but the host check is what makes the
 * tool's contract "YouTube only".
 *
 * YouTube-only for now; the Instagram base64 leg (U2/worker) is deferred.
 */

import {
  callOpenRouterVideo,
  OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO,
} from '@/lib/ai/openrouter'
import { WATCH_VIDEO_CREDIT_COST } from './tool-costs'
import { WATCH_VIDEO_SYSTEM } from '@/lib/ai/youtube-prompts'

/** Metered per call, before the vendor request (KTD4/R22). A native-video read is heavier than a
 *  single image read (10–50× the input tokens) but far cheaper than generation — see the plan's
 *  cost appendix. Flat: one Gemini call, no duration lookup. */
export { WATCH_VIDEO_CREDIT_COST }

/** The literal heading the model must emit; the transcript/breakdown split keys on it. */
const BREAKDOWN_SENTINEL = '## BREAKDOWN'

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
  | 'bad_host' // parseable, but not a YouTube host (AE5 refusal)
  | 'unavailable' // YouTube says private / removed / age- or region-restricted → upstream 404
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

export interface WatchVideoAnalysis {
  /** The spoken-word transcript (empty string if the model omitted the sentinel — see splitAnalysis). */
  transcript: string
  /** The structural/style breakdown (Hook / Pacing / On-screen text / Composition / Overall). */
  breakdown: string
  /** The raw model reply, before the sentinel split — kept for debugging, not surfaced to the model. */
  raw: string
}

/**
 * Split the model reply into transcript + breakdown on the `## BREAKDOWN` sentinel.
 *
 * Fallback-safe: if the sentinel is absent (a malformed reply), the WHOLE reply becomes the
 * breakdown and the transcript is empty — the analysis is never dropped.
 */
export function splitAnalysis(raw: string): { transcript: string; breakdown: string } {
  const idx = raw.indexOf(BREAKDOWN_SENTINEL)
  if (idx === -1) {
    return { transcript: '', breakdown: raw.trim() }
  }
  const transcript = raw
    .slice(0, idx)
    // Drop a leading "## TRANSCRIPT" heading if the model emitted one.
    .replace(/^\s*#{1,6}\s*TRANSCRIPT\s*/i, '')
    .trim()
  const breakdown = raw.slice(idx).trim() // keep the "## BREAKDOWN" heading
  return { transcript, breakdown }
}

/**
 * "Watch" a public YouTube video via Gemini native video through OpenRouter and return a transcript
 * plus a structural/style breakdown. Pins the request to google-ai-studio with fallbacks OFF (the
 * only provider that accepts a YouTube URL — proven in U1); a wrong/missing pin, or a private /
 * removed video, surfaces as an upstream 404 which we map to a handled {@link WatchVideoError}.
 *
 * The caller MUST pass an already-validated URL (see {@link validateYouTubeUrl}).
 */
export async function analyzeYouTubeVideo(
  url: string,
  focus?: string,
): Promise<WatchVideoAnalysis> {
  const trimmedFocus = (focus ?? '').trim()
  const userText = trimmedFocus
    ? `Watch this video. Pay special attention to: ${trimmedFocus}. Still return BOTH the "## TRANSCRIPT" and "## BREAKDOWN" sections in full.`
    : 'Watch this video and return the "## TRANSCRIPT" and "## BREAKDOWN" sections exactly as instructed.'

  let raw: string
  try {
    raw = await callOpenRouterVideo(WATCH_VIDEO_SYSTEM, { url }, userText, {
      // Pin to the one provider that accepts a YouTube URL; no silent reroute (U1/KTD1).
      provider: { only: [OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO], allow_fallbacks: false },
      // A long transcript will silently truncate at the 4096 default (the carousel lesson).
      maxTokens: 8192,
      // Leave headroom under the chat route's 300s maxDuration for the model's follow-up turn.
      timeout: 200_000,
      // Single attempt: a 200s video-ingest timeout can't be usefully retried in a serverless window.
      maxRetries: 1,
    })
  } catch (e) {
    const msg = (e as Error).message || ''
    // We always pin AI Studio here, so a 404 is NOT a wrong-pin reroute — it means YouTube itself
    // refused the fetch (private / removed / age- or region-restricted). Surface it as a clean,
    // refundable error rather than a raw stack.
    if (/\b404\b/.test(msg) || /unavailable|private|not found|removed|no video/i.test(msg)) {
      throw new WatchVideoError(
        'unavailable',
        'That video could not be read — it may be private, age-restricted, removed, or region-locked.',
      )
    }
    throw new WatchVideoError('vendor_error', msg || 'The video analysis failed.')
  }

  if (!raw.trim()) {
    throw new WatchVideoError('vendor_error', 'The model returned an empty analysis.')
  }

  return { ...splitAnalysis(raw), raw }
}
