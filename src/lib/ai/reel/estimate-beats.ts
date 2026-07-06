/**
 * Estimate VO beats from the script (no Whisper).
 *
 * The cutsheet derivation (U5) wants measured beats, but there's no server-side Whisper. Instead:
 * split the script into sentences and assign each a proportional slice of the REAL total VO
 * duration (from wavDurationSeconds) by word count. Approximate — but the cutsheet's EDL is snapped
 * gap-free downstream and the local handover times each segment to the VO, so small drift is
 * absorbed. (An accuracy upgrade would use ElevenLabs' with-timestamps alignment.)
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U5 — beat timing).
 */

import type { MeasuredBeat } from '@/lib/ai/reel/paper-cutsheet'

/** Split into sentence-ish beats on ./!/? boundaries (keeps the terminator with the sentence). */
function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function estimateBeats(script: string, totalDurationS: number): MeasuredBeat[] {
  if (typeof script !== 'string' || !(totalDurationS > 0)) return []
  const sentences = splitSentences(script)
  if (sentences.length === 0) return []

  const wordCounts = sentences.map((s) => Math.max(1, s.split(/\s+/).filter(Boolean).length))
  const totalWords = wordCounts.reduce((a, b) => a + b, 0)

  let cursor = 0
  return sentences.map((voText, i) => {
    const startS = cursor
    const endS = i === sentences.length - 1
      ? totalDurationS // the last beat closes exactly on the VO end (absorbs rounding)
      : Math.min(totalDurationS, startS + (wordCounts[i] / totalWords) * totalDurationS)
    cursor = endS
    return { n: i + 1, startS, endS, voText }
  })
}
