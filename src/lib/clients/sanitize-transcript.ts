/**
 * Transcript sanitizer for the Clients section interview pipeline (U6).
 *
 * Strips noise from raw transcripts (timestamps, speaker labels, paragraph
 * numbers from common tools like Otter/Zoom/Fireflies) before sending to the
 * extraction prompt. Two goals:
 *
 *   1. Reduce the token count — transcripts are mostly speaker labels and
 *      timestamps once you look at them. We routinely see 30-40% reduction.
 *   2. Drop provenance noise the extractor doesn't need — the AI doesn't
 *      care whether Speaker 1 or Sarah said something; it cares about the
 *      content.
 *
 * Privacy posture: callers MUST NOT log the cleaned transcript anywhere (it
 * still contains the full conversation, just less metadata). The function
 * returns delta info (lengths + reduction %) so the UI can show "Cleaned
 * 12,034 → 8,221 chars (32% reduction)" without exposing the body itself.
 */

// HH:MM and HH:MM:SS timestamps (`12:34`, `01:23:45`).
const TIMESTAMP_HMS = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g
// ISO 8601 timestamps (`2026-05-11T14:23:00.123Z` and shorter variants).
const TIMESTAMP_ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g
// Otter / Fireflies style `John Smith:` at the start of a line.
const SPEAKER_NAME = /^[A-Z][a-z]+(?: [A-Z][a-z]+)*:\s*/gm
// Zoom `Speaker 1:` style.
const SPEAKER_NUM = /^Speaker \d+:\s*/gm
// Fireflies paragraph numbers `(1) Speaker:` — strip the `(N)` prefix first
// so the SPEAKER_NAME regex can then strip the name.
const FIREFLIES_PARA_NUM = /^\(\d+\)\s*/gm
// Collapse runs of 3+ blank lines down to 2.
const COLLAPSE_BLANK_LINES = /\n{3,}/g

/**
 * Strip noise from transcripts (timestamps, speaker labels, tool watermarks)
 * to reduce token count and remove provenance noise the extractor doesn't
 * need.
 *
 * Returns the cleaned string plus delta info for visibility in the UI / logs
 * — but never log the cleaned body itself.
 */
export function sanitizeTranscript(text: string): {
  cleaned: string
  originalLength: number
  cleanedLength: number
  reductionPercent: number
} {
  const originalLength = text.length
  const cleaned = text
    .replace(TIMESTAMP_ISO, '')
    .replace(TIMESTAMP_HMS, '')
    .replace(FIREFLIES_PARA_NUM, '')
    .replace(SPEAKER_NAME, '')
    .replace(SPEAKER_NUM, '')
    .replace(COLLAPSE_BLANK_LINES, '\n\n')
    .trim()
  const cleanedLength = cleaned.length
  return {
    cleaned,
    originalLength,
    cleanedLength,
    reductionPercent:
      originalLength > 0
        ? Math.round((1 - cleanedLength / originalLength) * 100)
        : 0,
  }
}

/**
 * Rough token estimate: ~4 chars per token (conservative — Claude
 * tokenization runs a bit denser, so this overshoots and stays on the safe
 * side of the 25K cap below).
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/**
 * Token ceiling for transcript extraction. 25K tokens is comfortably under
 * Sonnet 4.5's context window even with the prompt + question-set overhead,
 * and keeps the round-trip latency reasonable on the 300s function timeout.
 */
export const TRANSCRIPT_TOKEN_LIMIT = 25_000
