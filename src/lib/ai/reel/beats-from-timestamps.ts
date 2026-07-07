/**
 * Measured beats from ElevenLabs per-character timestamps (replaces the estimate-beats guess).
 *
 * `estimate-beats.ts` sliced the VO by word-count proportion — it assumed every word takes equal
 * time, so cut boundaries drifted off the narration (see run eef11925). This maps each sentence to
 * the REAL time it is spoken, using the character alignment ElevenLabs returns alongside the audio.
 * Because the alignment is 1:1 with the exact string we sent, a sentence's char range → its exact
 * start/end. v3 audio tags (e.g. "[tense]") occupy positions in the alignment but are stripped from
 * the beat's visible `voText`. estimate-beats stays as the fallback when no timestamps are available.
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (Post-Ship Fixes v1.1).
 */

import type { CharAlignment } from '@/lib/ai/elevenlabs-tts'
import type { MeasuredBeat } from '@/lib/ai/reel/paper-cutsheet'

/** Strip v3 audio tags ("[tense]", "[building tension]") from spoken/display text. */
export function stripAudioTags(text: string): string {
  return text.replace(/\[[^\]]{1,40}\]/g, ' ').replace(/\s{2,}/g, ' ').trim()
}

/** Sentence pieces with their character offsets into `text` (end exclusive). */
function sentenceSpans(text: string): { piece: string; start: number; end: number }[] {
  const pieces = text.split(/(?<=[.!?])\s+/)
  const spans: { piece: string; start: number; end: number }[] = []
  let cursor = 0
  for (const piece of pieces) {
    if (!piece) continue
    const start = text.indexOf(piece, cursor)
    if (start < 0) continue
    const end = start + piece.length
    spans.push({ piece, start, end })
    cursor = end
  }
  return spans
}

/**
 * Map the sent text + its character alignment to sentence beats with real times.
 * `sentText` MUST be the exact string passed to synthesizeWithTimestamps (tags included).
 * `totalDurationS` (the true fractional VO length) closes the last beat and clamps the first to 0.
 */
export function beatsFromTimestamps(
  sentText: string,
  alignment: CharAlignment,
  totalDurationS: number,
): MeasuredBeat[] {
  const { startTimesS, endTimesS } = alignment
  if (!(totalDurationS > 0) || startTimesS.length === 0) return []

  const lastIdx = startTimesS.length - 1
  const spans = sentenceSpans(sentText)

  const raw = spans.map(({ piece, start, end }) => {
    const s = Math.min(start, lastIdx)
    const e = Math.min(end - 1, lastIdx)
    return {
      startS: startTimesS[s] ?? 0,
      endS: endTimesS[e] ?? totalDurationS,
      voText: stripAudioTags(piece),
    }
  })

  // Fold tag-only / empty beats into a neighbour so every beat carries spoken words.
  const merged: { startS: number; endS: number; voText: string }[] = []
  for (const b of raw) {
    if (b.voText === '' && merged.length > 0) {
      merged[merged.length - 1].endS = b.endS
    } else if (b.voText === '' && raw.length > 1) {
      continue // leading empty beat — its time is absorbed by the next beat's clamp to 0
    } else {
      merged.push({ ...b })
    }
  }
  if (merged.length === 0) return []

  // Full coverage: first beat opens at 0 (leading silence), last closes on the true duration.
  merged[0].startS = 0
  merged[merged.length - 1].endS = totalDurationS

  return merged.map((b, i) => ({
    n: i + 1,
    startS: b.startS,
    endS: Math.max(b.endS, b.startS + 0.01),
    voText: b.voText,
  }))
}
