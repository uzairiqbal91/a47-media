import type { Beat, StoryValence, NarrationDensity } from '@/types/story-studio'

// Emotion-layer helpers. Phase 1: a SOFT validator of the emotional curve — the
// research-backed contrast rules (see docs/plans/2026-06-25-feat-story-studio-
// emotional-pacing-plan.md). It never throws or blocks; the beat prompt is the
// primary control. The route logs any warnings so we can see if the model drifts
// from contrast-shaping. Phases 2-3 will add the consumption helpers
// (emotionWordsPerSec / density bands) here.

function isFlip(a: StoryValence | undefined, b: StoryValence | undefined): boolean {
  return (a === 'positive' && b === 'negative') || (a === 'negative' && b === 'positive')
}

// Mood families → delivery shape. Matched as substrings against the beat's free-text
// `mood`, so "simmering dread", "heartbroken", "panic" all resolve. Order matters:
// fast/tense is checked before slow so "tense grief" leans tense.
const FAST_MOODS = ['fear', 'panic', 'terror', 'tense', 'tension', 'urgent', 'anger', 'angry', 'rage', 'frantic', 'anxious', 'desperate', 'alarm', 'chaos', 'adrenaline', 'thrill']
const WEIGHTY_MOODS = ['triumph', 'resolve', 'revelation', 'reveal', 'gravitas', 'defiant', 'vindicat', 'epiphany', 'reckoning', 'awe', 'powerful']
const SLOW_MOODS = ['grief', 'sad', 'sorrow', 'tender', 'melanchol', 'intimate', 'calm', 'wistful', 'somber', 'quiet', 'reflective', 'longing', 'heartbreak', 'heartbroken', 'lonely', 'gentle', 'nostalg', 'dread', 'mourn']

/**
 * Phase 2 — an explicit prosodic delivery instruction for an instruct-TTS model
 * (Qwen3-TTS), derived from a beat's mood + intensity. Research: explicit
 * descriptors ("slow, long pauses") beat vague labels ("sad"). Returns null when
 * there's nothing to specialize on (caller keeps the genre-wide tone).
 */
export function deliveryInstruction(mood?: string | null, intensity?: number | null): string | null {
  if (!mood && (intensity == null)) return null
  const m = (mood ?? '').toLowerCase()
  const level = intensity ?? 5
  const hi = level >= 7
  const lo = level <= 3
  const has = (list: string[]) => list.some(k => m.includes(k))

  if (has(FAST_MOODS)) {
    return hi
      ? 'Fast, urgent, breathless; voice higher and tense; short, clipped sentences; barely contained.'
      : 'Slightly faster and tightened; clipped phrases; a current of unease underneath.'
  }
  if (has(WEIGHTY_MOODS)) {
    return 'Measured, deliberate, and weighty; full resonance; a brief, powerful pause before key words; building.'
  }
  if (has(SLOW_MOODS) || lo) {
    return hi
      ? 'Slow and heavy with long pauses; voice quiet and restrained, holding the emotion back; each line lands with weight.'
      : 'Soft, slow, and gentle; warm and a little breathy; unhurried pauses; intimate and understated.'
  }
  if (hi) return 'Driven and energetic; quicker pace; bright and fully engaged.'
  return 'Natural, measured delivery with clear emotional presence.'
}

/**
 * Phase 3 — the TARGET writing rate (words/sec) for a scene's script, by mood +
 * intensity. These are deliberately UNDER the spoken rate (neutral baseline 1.7,
 * matching the prior hard-coded value) so the narration fits with headroom. Slow
 * emotions (grief/tender) get fewer words; fast ones (panic/tension) more.
 */
export function emotionWordsPerSec(mood?: string | null, intensity?: number | null): number {
  const m = (mood ?? '').toLowerCase()
  const level = intensity ?? 5
  const has = (list: string[]) => list.some(k => m.includes(k))
  if (has(FAST_MOODS)) return level >= 8 ? 2.4 : 2.0      // tension → panic: more words, faster
  if (has(WEIGHTY_MOODS)) return 1.5                       // measured, weighty
  if (has(SLOW_MOODS)) return level >= 7 ? 1.1 : 1.3       // heavy grief vs gentle/tender
  if (level >= 8) return 2.1
  if (level <= 3) return 1.4
  return 1.7                                               // neutral baseline (unchanged)
}

/**
 * Phase 4 — shot-tempo guidance for the storyboard, by emotional intensity
 * (arousal). Respects the 4s shot floor: high arousal means SHORT shots plus fast
 * internal cut-rhythm (timecoded cut-lists inside the videoPrompt), not sub-4s
 * clips. Returns a prose line for the storyboard prompt (empty when no signal).
 */
export function shotTempoGuidance(mood?: string | null, intensity?: number | null): string {
  if (intensity == null && !mood) return ''
  const level = intensity ?? 5
  const moodNote = mood ? ` (mood: ${mood})` : ''
  if (level <= 3) return `EMOTIONAL TEMPO${moodNote}: low arousal — favor LONG, lingering shots (10–15s), slow or static camera, held reaction moments; very few cuts. Let it breathe.`
  if (level <= 6) return `EMOTIONAL TEMPO${moodNote}: moderate — shots ~5–8s, natural camera movement and cut rhythm.`
  if (level <= 9) return `EMOTIONAL TEMPO${moodNote}: high arousal — SHORT shots (4–5s) and a fast internal cut-rhythm (timecoded cut-lists inside videoPrompt); urgent, mobile camera, hard cuts.`
  return `EMOTIONAL TEMPO${moodNote}: peak — shortest shots (4s) with relentless rapid-montage cut-rhythm inside the videoPrompt; maximum urgency.`
}

/**
 * Phase 3 — how much voiceover a beat carries (the silence lever). `factor` scales
 * the word budget; `instruction` goes into the script prompt. `silent` → no VO at
 * all (the script is emitted empty and the scene plays under the image).
 */
export function densityGuidance(density?: NarrationDensity | null): { factor: number; instruction: string } {
  switch (density) {
    case 'silent':
      return { factor: 0, instruction: 'This beat is SILENT — return "scriptText" as an empty string (""). No voiceover at all; the image carries the moment.' }
    case 'minimal':
      return { factor: 0.3, instruction: 'MINIMAL narration — at most ONE short line that reorients the moment, then let it breathe. Far fewer words than the time allows; silence is the point.' }
    case 'sparse':
      return { factor: 0.6, instruction: 'SPARSE narration — short lines with gaps; imply more than you say; leave room for the image to do the work.' }
    case 'dense':
      return { factor: 1.0, instruction: 'Fuller narration is appropriate here — orient the viewer; this is a setup/context beat.' }
    default:
      return { factor: 1.0, instruction: '' } // unset → today's behavior
  }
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
