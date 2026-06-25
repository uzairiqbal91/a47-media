import type { Beat, StoryValence } from '@/types/story-studio'

// Emotion-layer helpers. Phase 1: a SOFT validator of the emotional curve — the
// research-backed contrast rules (see docs/plans/2026-06-25-feat-story-studio-
// emotional-pacing-plan.md). It never throws or blocks; the beat prompt is the
// primary control. The route logs any warnings so we can see if the model drifts
// from contrast-shaping. Phases 2-3 will add the consumption helpers
// (emotionWordsPerSec / density bands) here.

function isFlip(a: StoryValence | undefined, b: StoryValence | undefined): boolean {
  return (a === 'positive' && b === 'negative') || (a === 'negative' && b === 'positive')
}

/**
 * Returns human-readable warnings where the beat sheet's emotional curve violates
 * the contrast rules. Empty array = looks good. Checks that need the emotion fields
 * (valence / narrationDensity) are skipped when a beat omits them (old or
 * non-emotion-aware output), so this is safe on any beat sheet.
 */
export function emotionalCurveWarnings(beats: Beat[]): string[] {
  const w: string[] = []
  if (beats.length < 3) return w
  const intensity = beats.map(b => b.emotionalIntensity)

  // opens on a hook
  if (intensity[0] < 5) w.push(`opens low (intensity ${intensity[0]} < 5)`)

  // monotonic / flat — no contrast
  const nonDecreasing = intensity.every((v, i) => i === 0 || v >= intensity[i - 1])
  const nonIncreasing = intensity.every((v, i) => i === 0 || v <= intensity[i - 1])
  if (nonDecreasing || nonIncreasing) w.push('intensity curve is monotonic/flat (no contrast)')

  // consecutive extremes (no breath / sag)
  for (let i = 1; i < intensity.length; i++) {
    if (intensity[i] >= 8 && intensity[i - 1] >= 8) w.push(`beats ${i}-${i + 1} both ≥8 (no breath)`)
    if (intensity[i] <= 3 && intensity[i - 1] <= 3) w.push(`beats ${i}-${i + 1} both ≤3 (sags)`)
  }

  // the climax needs a release beat beside it (a neighbor ≥3 points lower)
  const peak = Math.max(...intensity)
  const ci = intensity.indexOf(peak)
  const hasReleaseNeighbor =
    (ci > 0 && peak - intensity[ci - 1] >= 3) || (ci < intensity.length - 1 && peak - intensity[ci + 1] >= 3)
  if (!hasReleaseNeighbor) w.push(`climax (beat ${ci + 1}, intensity ${peak}) has no release beat beside it`)

  // valence flip — only when every beat carries a valence
  if (beats.every(b => b.valence)) {
    const flipped = beats.some((b, i) => i > 0 && isFlip(beats[i - 1].valence, b.valence))
    if (!flipped) w.push('no valence flip across the episode')
  }

  // narration density variation — only when every beat carries a density
  if (beats.every(b => b.narrationDensity)) {
    for (let i = 2; i < beats.length; i++) {
      if (beats[i].narrationDensity === beats[i - 1].narrationDensity && beats[i].narrationDensity === beats[i - 2].narrationDensity) {
        w.push(`3+ consecutive beats at "${beats[i].narrationDensity}" density`)
        break
      }
    }
    if (beats[ci].narrationDensity === 'dense') {
      w.push(`climax (beat ${ci + 1}) is densely narrated — peaks should be minimal/silent`)
    }
  }

  return w
}
