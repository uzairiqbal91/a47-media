import type { Beat, StoryValence, NarrationDensity } from '@/types/story-studio'
import { CAMERA_VOCAB } from '@/lib/ai/seedance-prompt-kit'

// Emotion-layer helpers. Phase 1: a SOFT validator of the emotional curve — the
// research-backed contrast rules (see docs/plans/2026-06-25-feat-story-studio-
// emotional-pacing-plan.md). It never throws or blocks; the beat prompt is the
// primary control. The route logs any warnings so we can see if the model drifts
// from contrast-shaping. Phases 2-3 will add the consumption helpers
// (emotionWordsPerSec / density bands) here.

// Mood FAMILIES — only the tonally-distinct ones that valence×arousal alone can't
// disambiguate (e.g. tender vs triumph are both "positive" but sound nothing alike).
// Matched as substrings against the beat's free-text `mood`. Everything that DOESN'T
// match a family falls through to the valence×arousal backbone, which is always
// tonally safe — so an unfamiliar mood is never mapped to the wrong feeling.
const PANIC_MOODS = ['panic', 'terror', 'frantic', 'hysteri', 'breathless']
const GRIEF_MOODS = ['grief', 'sorrow', 'mourn', 'heartbreak', 'heartbroken', 'devastat', 'despair', 'anguish']
const TENDER_MOODS = ['tender', 'warm', 'intimate', 'gentle', 'lovin', 'romanc', 'affection', 'wistful', 'nostalg']
const TRIUMPH_MOODS = ['triumph', 'vindicat', 'victor', 'awe', 'revelation', 'reckoning', 'defiant', 'righteous', 'powerful', 'epiphany', 'gravitas']
const TENSE_MOODS = ['tense', 'tension', 'suspense', 'coiled', 'restraint', 'dread', 'ominous', 'foreboding', 'unease', 'uneasy', 'wary', 'menac']
const PLAYFUL_MOODS = ['playful', 'comic', 'comedic', 'witty', 'mischiev', 'whimsical', 'lighthearted', 'light-hearted', 'cheeky']

type Arousal = 'hi' | 'mid' | 'lo'
function arousalOf(level: number): Arousal { return level >= 7 ? 'hi' : level <= 3 ? 'lo' : 'mid' }
// Resolve the mood to a delivery family, GATED by valence so an ambiguous keyword
// can't pick the wrong sign (e.g. "devastating satisfaction" on a positive beat
// must not become grief). Negative families are skipped on positive beats and
// vice-versa; anything contradictory falls through to the valence×arousal backbone.
function moodFamily(m: string, valence?: StoryValence | null): 'panic' | 'grief' | 'tender' | 'triumph' | 'tense' | 'playful' | null {
  const has = (list: string[]) => list.some(k => m.includes(k))
  const negOK = valence !== 'positive' // negative-toned families
  const posOK = valence !== 'negative' // positive-toned families
  if (negOK && has(PANIC_MOODS)) return 'panic'
  if (negOK && has(GRIEF_MOODS)) return 'grief'
  if (posOK && has(TENDER_MOODS)) return 'tender'
  if (posOK && has(TRIUMPH_MOODS)) return 'triumph'
  if (negOK && has(TENSE_MOODS)) return 'tense'
  if (has(PLAYFUL_MOODS)) return 'playful'
  return null
}

/**
 * Phase 2 — an explicit prosodic delivery instruction for an instruct-TTS model
 * (Qwen3-TTS). Backbone = valence × arousal (always tonally safe); a few distinct
 * mood families override it. Research: explicit descriptors beat vague labels.
 * Returns null when there's nothing to specialize on (caller keeps the genre tone).
 */
export function deliveryInstruction(mood?: string | null, intensity?: number | null, valence?: StoryValence | null): string | null {
  if (!mood && intensity == null && !valence) return null
  const fam = moodFamily((mood ?? '').toLowerCase(), valence)
  if (fam === 'panic') return 'Fast, breathless, and panicked; voice high and tight; short, fractured phrases.'
  if (fam === 'grief') return 'Slow and heavy; voice quiet and breaking, holding it together; long aching pauses.'
  if (fam === 'tender') return 'Soft, warm, and gentle; a little breathy; unhurried, intimate pauses.'
  if (fam === 'triumph') return 'Measured, deliberate, and weighty; full resonance; a powerful pause before key words; building.'
  if (fam === 'tense') return 'Hushed and restrained; controlled and slightly clipped; a coiled tension underneath; slow but taut.'
  if (fam === 'playful') return 'Light, playful, and rhythmic; a wink in the voice; a beat before the turn.'

  // valence × arousal backbone
  const a = arousalOf(intensity ?? 5)
  const v = valence ?? 'neutral'
  if (v === 'negative') return a === 'hi' ? 'Tense and urgent; voice tight and pressing; short, clipped sentences.'
    : a === 'lo' ? 'Slow, low, and subdued; weighted pauses; a quiet heaviness.'
    : 'Controlled and restrained; measured, with unease underneath.'
  if (v === 'positive') return a === 'hi' ? 'Bright, lifted, and energetic; warm and quick; buoyant.'
    : a === 'lo' ? 'Soft, warm, and content; relaxed and unhurried.'
    : 'Warm and engaged; gently upbeat; easy pace.'
  return a === 'hi' ? 'Driven and focused; quicker pace; fully engaged.'
    : a === 'lo' ? 'Calm, soft, and unhurried; gentle pauses.'
    : 'Natural, measured delivery with clear emotional presence.'
}

/**
 * Phase 3 — the TARGET writing rate (words/sec) for a scene's script, by mood +
 * intensity. These are deliberately UNDER the spoken rate (neutral baseline 1.7,
 * matching the prior hard-coded value) so the narration fits with headroom. Slow
 * emotions (grief/tender) get fewer words; fast ones (panic/tension) more.
 */
export function emotionWordsPerSec(mood?: string | null, intensity?: number | null, valence?: StoryValence | null): number {
  const fam = moodFamily((mood ?? '').toLowerCase(), valence)
  if (fam === 'panic') return 2.6           // fast, more words
  if (fam === 'grief') return 1.1           // slowest — long aching pauses
  if (fam === 'tender') return 1.4          // gentle, spacious
  if (fam === 'triumph') return 1.5         // measured, weighty
  if (fam === 'tense') return 1.6           // taut, let it breathe
  if (fam === 'playful') return 2.1

  // valence × arousal backbone (neutral-mid keeps the prior 1.7 baseline)
  const a = arousalOf(intensity ?? 5)
  const v = valence ?? 'neutral'
  if (v === 'negative') return a === 'hi' ? 2.2 : a === 'lo' ? 1.2 : 1.7
  if (v === 'positive') return a === 'hi' ? 2.0 : a === 'lo' ? 1.5 : 1.8
  return a === 'hi' ? 2.0 : a === 'lo' ? 1.4 : 1.7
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
  // Camera MOVE is decided separately by decideCameraMove/cameraGuidance — this
  // sets shot LENGTH + cut rhythm only, so the two never contradict each other.
  if (level <= 3) return `EMOTIONAL TEMPO${moodNote}: low arousal — favor LONG, lingering shots (10–15s), held reaction moments; very few cuts. Let it breathe.`
  if (level <= 6) return `EMOTIONAL TEMPO${moodNote}: moderate — shots ~5–8s, natural cut rhythm.`
  if (level <= 9) return `EMOTIONAL TEMPO${moodNote}: high arousal — SHORT shots (4–5s) and a fast internal cut-rhythm (timecoded cut-lists inside videoPrompt); hard cuts.`
  return `EMOTIONAL TEMPO${moodNote}: peak — shortest shots (4s) with relentless rapid-montage cut-rhythm inside the videoPrompt; maximum urgency.`
}

/** The single camera decision for a beat: one primary move + same-family alternates.
 *  Emotion decides the FAMILY/bounds (the source of truth); the caller lets the LLM
 *  pick within {key} ∪ alternates ∪ 'static' for scene fit. See the plan
 *  docs/plans/2026-07-08-001-feat-story-studio-camera-source-of-truth-plan.md. */
export interface CameraDecision { key: string; alternates: string[]; phrase: string; effect: string }

// Family → camera keys, gated by mood family FIRST then the arousal backbone. The
// load-bearing rule: for STILL families (grief/tense/tender) intensity scales
// STILLNESS, not speed — a grief 9 is more locked-off, never fast/aggressive.
type CamFamily = ReturnType<typeof moodFamily>
function pickCameraKeys(fam: CamFamily, a: Arousal, valence: StoryValence): [string, string[]] {
  switch (fam) {
    case 'grief':
      return a === 'hi' ? ['static', ['slow_push_in', 'slow_pull_out']]
        : a === 'lo' ? ['static', ['slow_push_in']]
        : ['slow_push_in', ['static', 'slow_pull_out']]
    case 'tense':
      return ['static', ['slow_push_in']] // held tension — stillness at every intensity
    case 'tender':
      return a === 'lo' ? ['slow_drift', ['static', 'slow_push_in']]
        : ['slow_push_in', ['slow_drift']]
    case 'panic':
      return a === 'hi' ? ['whip_pan', ['crash_zoom_in', 'low_tracking']]
        : ['low_tracking', ['whip_pan']]
    case 'triumph':
      return a === 'lo' ? ['slow_push_in', ['orbit_cw']]
        : a === 'hi' ? ['crane_up', ['orbit_cw', 'drone_push_in']]
        : ['orbit_cw', ['crane_up', 'drone_push_in']]
    case 'playful':
      return a === 'lo' ? ['slow_drift', ['arc_right']]
        : a === 'hi' ? ['tilt_shift', ['arc_right', 'crash_zoom_in']]
        : ['arc_right', ['tilt_shift']]
    default: // no distinct family — valence × arousal backbone
      if (a === 'lo') return ['static', ['slow_push_in', 'slow_drift']]
      if (a === 'hi') return valence === 'positive' ? ['orbit_cw', ['crane_up', 'low_tracking']]
        : ['low_tracking', ['whip_pan', 'crash_zoom_in']]
      return ['arc_right', ['orbit_cw', 'low_tracking']] // mid
  }
}

/**
 * The SINGLE camera decider — emotion (mood family + valence + arousal) → one move.
 * Grounded in cinematography grammar (docs/reference/camera-grammar.md): camera
 * AMPLIFIES the beat's mood, it does not create it. Replaces the old intensity-only
 * cameraGuidance branching, which mis-advised still-but-intense feelings (grief,
 * restrained tension) toward fast/aggressive moves. Returns null on no signal.
 */
// RESTRAINT markers — a contained/held emotion keeps the camera STILL even when the
// inner intensity is high (cinematography: suppressed energy reads as a held frame,
// not a big move). So "simmering vindication" holds, where raw "triumph" can rise.
// `withheld` is listed in full because the `\b` below (deliberately) stops `held`
// from matching inside it.
const RESTRAINT_MARKERS = ['simmer', 'seeth', 'quiet', 'cold', 'restrain', 'contain', 'controlled', 'suppress', 'held', 'withheld', 'muted', 'subdued', 'steely', 'icy', 'clench', 'brewing', 'understated', 'stoic', 'grim']
// Anchored at a word START, never a bare substring. A plain `includes()` made the
// lever negation-BLIND — every negated form contains its own antonym, so
// "unrestrained"/"uncontrolled"/"uncontained" matched `restrain`/`controlled`/
// `contain` and HELD the camera on the most explosive beats there are (the exact
// bug class this decider exists to kill, sign-flipped). It also fired on unrelated
// words: "spicy"→`icy`, "pilgrim"→`grim`, "scolding"→`cold`. `\b` fixes both at
// once: no word boundary precedes the stem in `un`+stem, so the negated forms stop
// matching, while "restrained"/"controlled"/"icy" still do. Suffixes stay free
// (`simmer` matches "simmering"). NOTE: the mood is already lowercased by the
// caller, so no `i` flag.
const RESTRAINT_RE = new RegExp(`\\b(?:${RESTRAINT_MARKERS.join('|')})`)

export function decideCameraMove(mood?: string | null, intensity?: number | null, valence?: StoryValence | null): CameraDecision | null {
  if (intensity == null && !mood) return null
  const m = (mood ?? '').toLowerCase()
  const fam = moodFamily(m, valence)
  // restraint pulls outward arousal DOWN to its calmest band — a held camera for a
  // contained feeling — even at high inner intensity. Still families are unaffected.
  const restrained = RESTRAINT_RE.test(m)
  const a = restrained ? 'lo' : arousalOf(intensity ?? 5)
  const [key, alternates] = pickCameraKeys(fam, a, valence ?? 'neutral')
  const mv = CAMERA_VOCAB.find(m => m.key === key)
  if (!mv) return null // keys are literals from the vocab — defensive only
  return { key, alternates, phrase: mv.phrase, effect: mv.effect }
}

/**
 * The EXACT key set a beat may legally resolve to: {key} ∪ alternates ∪ 'static'.
 * Both sides of the LLM round-trip must read this one function — the storyboard
 * prompt offers this set, and the route accepts only this set when persisting the
 * echo. They were separate before: the prompt bounded the choice to the family, but
 * the route re-checked against the WHOLE vocab, so a grief beat could persist
 * `whip_pan` (the audited bug) whenever the model ignored the prose. A prompt is
 * advice to a temp-0.7 model; this is the enforcement.
 * Empty array = no signal, so no camera contract for this beat.
 */
export function allowedCameraKeys(mood?: string | null, intensity?: number | null, valence?: StoryValence | null): string[] {
  const d = decideCameraMove(mood, intensity, valence)
  return d ? Array.from(new Set([d.key, ...d.alternates, 'static'])) : []
}

/**
 * The ENFORCEMENT half: the key to persist for an LLM echo, or null to reject it.
 * `allowed` comes from `allowedCameraKeys` for the SAME beat that built the prompt.
 *
 * Rejects, in one predicate: an off-FAMILY key (a grief beat answering `whip_pan` —
 * a legal vocab key, which is why a vocab-wide check waved it through), a
 * hallucinated key, the 42–67-char phrase echoed instead of the key, and any
 * non-string. Rejection is null, never a throw — a bad camera hint must not cost the
 * scene. An empty `allowed` (no emotional signal) rejects everything: no contract,
 * nothing to record.
 *
 * Lives here, not in the route, so it is unit-testable — a Next.js route file cannot
 * safely export non-HTTP-verb helpers.
 */
export function resolveEchoedCameraMove(echo: unknown, allowed: string[]): string | null {
  return typeof echo === 'string' && allowed.includes(echo) ? echo : null
}

/**
 * Prose camera line for the storyboard prompt, derived from the single decision.
 * Names the chosen move (the source of truth) + same-family alternates the LLM may
 * pick for scene fit. Parallel to shotTempoGuidance (which sets shot LENGTH only).
 */
export function cameraGuidance(mood?: string | null, intensity?: number | null, valence?: StoryValence | null): string {
  const decision = decideCameraMove(mood, intensity, valence)
  if (!decision) return ''
  const moodNote = mood ? ` (mood: ${mood})` : ''
  const altLabels = decision.alternates
    .map(k => CAMERA_VOCAB.find(m => m.key === k)?.label.toLowerCase())
    .filter(Boolean)
    .join(' or ')
  const principle = ' The move sets trajectory (toward / away / around / with the subject), any angle sets power (low = dominant, high = vulnerable). Camera must AMPLIFY the feeling, never fight it — no aimless floating or drifting.'
  return `CAMERA${moodNote}: ${decision.phrase} — ${decision.effect}.${altLabels ? ` If the action suits it better, ${altLabels} also work; or hold static.` : ' Or hold static.'}${principle}`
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

  // a high PLATEAU (3+ in a row ≥8) goes numb — but escalating INTO the climax
  // (8→9→10) is fine, and the climax-release check below guards the real case.
  for (let i = 2; i < intensity.length; i++) {
    if (intensity[i] >= 8 && intensity[i - 1] >= 8 && intensity[i - 2] >= 8) { w.push(`beats ${i - 1}-${i + 1} plateau ≥8 (goes numb)`); break }
  }
  // a low sag (2+ in a row ≤3) drains momentum
  for (let i = 1; i < intensity.length; i++) {
    if (intensity[i] <= 3 && intensity[i - 1] <= 3) { w.push(`beats ${i}-${i + 1} both ≤3 (sags)`); break }
  }

  // the climax needs a release beat beside it (a neighbor ≥3 points lower)
  const peak = Math.max(...intensity)
  const ci = intensity.indexOf(peak)
  const hasReleaseNeighbor =
    (ci > 0 && peak - intensity[ci - 1] >= 3) || (ci < intensity.length - 1 && peak - intensity[ci + 1] >= 3)
  if (!hasReleaseNeighbor) w.push(`climax (beat ${ci + 1}, intensity ${peak}) has no release beat beside it`)

  // valence flip — the episode's emotional sign should change somewhere (it can
  // pass through neutral, so check for overall polarity variation, not adjacency)
  if (beats.every(b => b.valence)) {
    const hasPos = beats.some(b => b.valence === 'positive')
    const hasNeg = beats.some(b => b.valence === 'negative')
    if (!(hasPos && hasNeg)) w.push('no valence flip (episode stays one emotional sign)')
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
