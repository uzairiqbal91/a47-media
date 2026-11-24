/**
 * Seedance 2.0 shared prompt substrate.
 *
 * Single source of truth for the three things every Seedance 2.0 prompt path
 * (AI-Videos enhance, Story Studio, reels b-roll) should share:
 *   1. the in-prompt reference token syntax (`@Image N`),
 *   2. the inline anti-distortion / negative "Avoid:" tail (Seedance 2.0 has NO
 *      `negative_prompt` API field, so negatives MUST be inline — verified in
 *      ai-video-providers.ts), and
 *   3. the validated camera-movement vocabulary.
 *
 * historical implementation record in Git
 * Consumed by AI-Videos (submit + enhance), the shared drain worker, and Story Studio.
 */

import type { VisualStyle } from '@/types/story-studio'

// ── 1. Reference token ─────────────────────────────────────────────
// Seedance binds references STRUCTURALLY via the content[] `role` field; the
// `@Image N` token only disambiguates WHICH reference_image a subject maps to in
// prose. Canonical form is `@Image N` (at-sign) — verified from production (Story
// Studio ships this and it binds). The AI-Videos enhance route's old `[Image N]`
// (square brackets) was the outlier and is being retired.
export type Seedance2RefKind = 'Image' | 'Video' | 'Audio'

/** Canonical in-prompt reference token, e.g. refToken('Image', 1) → "@Image 1". */
export function refToken(kind: Seedance2RefKind, n: number): string {
  return `@${kind} ${n}`
}

// ── 2. Negatives / constraint tail ─────────────────────────────────
// Style-aware negatives — a photoreal project negates "anime/plastic skin"; an
// anime project negates "photoreal". Mirrors Story Studio's list (Phase 2 makes
// Story Studio import from here).
export const STYLE_NEGATIVES: Record<VisualStyle, string> = {
  cinematic: 'anime, illustration, cartoon, 3D render, CGI look, plastic or waxy skin, over-smoothed skin, doll face, beauty filter',
  anime: 'photorealistic, live-action, 3D render, plastic CGI look',
  cartoon_2d: 'photorealistic, live-action, 3D render',
  cartoon_3d: 'flat 2D line art, photorealistic live-action',
  watercolor: 'photorealistic, 3D render, hard digital edges',
  comic: 'photorealistic, 3D render',
}

// Universal motion/quality negatives (Story Studio's set — human-centric).
const MOTION_NEGATIVES = 'morphing or warping faces and hands, melting, extra limbs, deformed hands, jitter, flicker, floating or drifting camera, on-screen text, captions, subtitles, watermark, logo, gibberish text'

// The two categories the 2026-07-07 negatives audit found MISSING everywhere, and
// which the 2026-07-07 A/B (naked T2V vs anchored + these negatives) confirmed fix
// the duplicate-subject / object-morph artifacts:
const DEDUP_NEGATIVES = 'duplicate or cloned subjects, extra or repeated copies of the subject, more than one of a singular subject'
const OBJECT_PHYSICS_NEGATIVES = 'warping or melting objects, merging geometry, physically implausible motion, unstable proportions'

/**
 * The comma-joined negative fragments (style + motion + dedup + object-physics),
 * WITHOUT the "Avoid:"/"Keep" wrapper. For callers that build their own Avoid line
 * (e.g. Story Studio's storyboard instruction) but still want one source of truth.
 */
export function negativesList(opts: { visualStyle?: VisualStyle | null; extra?: string | null } = {}): string {
  return [
    opts.extra?.trim().replace(/[.\s]+$/, '') ?? '',
    opts.visualStyle ? STYLE_NEGATIVES[opts.visualStyle] : '',
    MOTION_NEGATIVES,
    DEDUP_NEGATIVES,
    OBJECT_PHYSICS_NEGATIVES,
  ].filter(Boolean).join(', ')
}

/**
 * The full inline "Avoid: … Keep …" tail. MUST be inline — Seedance 2.0 has no
 * negative_prompt field. `visualStyle` prepends style negatives; `subject` pins count;
 * `i2v` adds a first-frame-preservation clause (move only the camera, keep the frame)
 * for i2v/first-frame calls — the prompt-builder "Model notes" clause from plan -001-.
 */
export function constraintTail(opts: { visualStyle?: VisualStyle | null; subject?: string | null; i2v?: boolean; extra?: string | null } = {}): string {
  const keepCount = opts.subject ? `exactly one ${opts.subject.trim()}` : 'exactly one of each subject'
  const i2vClause = opts.i2v
    ? " Preserve the first frame's subject, framing, lighting and screen direction — apply only the described camera movement."
    : ''
  return `Avoid: ${negativesList(opts)}. Keep ${keepCount}, physically plausible motion, stable proportions, high quality, sharp realistic detail.${i2vClause}`
}

/**
 * Append constraintTail to a prompt, but ONLY if it doesn't already carry an
 * "Avoid:" line. Idempotent + path-safe: prompts that already bring their own
 * negatives (e.g. Story Studio's videoPrompt, or a re-submitted prompt) are left
 * untouched, so a shared submit path can call this without double-negating.
 */
export function withConstraintTail(prompt: string, opts: { visualStyle?: VisualStyle | null; subject?: string | null; i2v?: boolean } = {}): string {
  if (/\bAvoid:/i.test(prompt)) return prompt
  return `${prompt.trim()} ${constraintTail(opts)}`
}

/**
 * Fold a caller-supplied RAW negative prompt into the prompt as an inline `Avoid:` line.
 * The single source of truth for the `Avoid:` convention on providers that have NO
 * `negative_prompt` API field but do NOT want the kit's full anti-distortion tail —
 * e.g. Gemini Omni Flash, which folds the user's own negative (Google's documented
 * pattern). Returns the trimmed prompt unchanged when the negative is empty.
 */
export function foldNegativeIntoPrompt(prompt: string, rawNegative?: string | null): string {
  const neg = rawNegative?.trim()
  if (!neg) return prompt.trim()
  return `${prompt.trim()}\n\nAvoid: ${neg}`
}

/**
 * ENG-2268 — the Seedance 2.x prompt as submitted to BytePlus. Seedance has no `negative_prompt`
 * field, so the request's negative prompt (for an ad, the shared never list) leads the kit's `Avoid:`
 * list instead of being dropped. A prompt that already brings its own `Avoid:` line keeps it and gets
 * the negative as one more line; a negative already in the prompt is not added again.
 */
export function seedancePromptWithNegatives(prompt: string, negative?: string | null): string {
  const neg = negative?.trim()
  if (!neg || prompt.includes(neg)) return withConstraintTail(prompt)
  if (/\bAvoid:/i.test(prompt)) return foldNegativeIntoPrompt(prompt, neg)
  return `${prompt.trim()} ${constraintTail({ extra: neg })}`
}

// ── 3. Camera-movement vocabulary ──────────────────────────────────
// 13 moves, and they do NOT share a provenance — do not read this list as uniformly
// validated:
//   • The 10 non-`slow_*` terms were probed live on Seedance 2.0 (2026-07-06/07), all
//     confirmed by Ken to render as intended — locked flat (no risk tiers). Sourced from
//     the 46-move library (aicameramovements.com); harvested as slot-in camera language,
//     NOT the site's standalone 5-field prompts.
//   • `slow_push_in` / `slow_pull_out` / `slow_drift` were added later (2026-07-08) so the
//     low band could express "still but not frozen" for Story Studio's grief/tender beats,
//     which `static` alone could not. They are NOT yet live-probed on Seedance 2.0 — worth
//     a probe before they carry real traffic through the AI-Videos picker, which surfaces
//     every entry here.
// `intent` is the one-line narrative use.
export type CameraIntensity = 'low' | 'med' | 'high'

export interface CameraMove {
  key: string
  label: string
  /** appendable camera phrase for the "camera" element of a prompt */
  phrase: string
  intent: string
  /** arousal band this move naturally sits at — speed can shift it (slow reads calmer). */
  intensity: CameraIntensity
  /** the emotion it AMPLIFIES (cinematography grammar — see the camera vocabulary in this module). */
  effect: string
}

export const CAMERA_VOCAB: CameraMove[] = [
  { key: 'static', label: 'Static', phrase: 'static locked-off shot, no camera movement', intent: 'Dialogue / presenter / product-on-table; safest against motion artifacts.', intensity: 'low', effect: 'stability & focus — lets the performance carry; stillness can hold tension' },
  { key: 'slow_push_in', label: 'Slow push-in', phrase: 'a slow, almost imperceptible push in toward the subject', intent: 'Quiet emotional builds — grief, dread, tenderness, a dawning realization.', intensity: 'low', effect: 'intimacy & rising weight — draws the eye in without breaking stillness' },
  { key: 'slow_pull_out', label: 'Slow pull-out', phrase: 'a slow, gentle pull back away from the subject', intent: 'Aftermath / isolation — leaving a character alone in the frame.', intensity: 'low', effect: 'isolation & release — the subject shrinks into their space' },
  { key: 'slow_drift', label: 'Slow drift', phrase: 'a barely-perceptible slow drift, the frame almost still', intent: 'Held moments that must stay alive without moving — a reaction, a wistful beat.', intensity: 'low', effect: 'keeps a still frame breathing without adding energy' },
  { key: 'whip_pan', label: 'Whip pan', phrase: 'whip pan, a fast snap with brief motion blur landing on the subject', intent: 'High-energy transition or match-cut between two subjects/scenes.', intensity: 'high', effect: 'kinetic energy — a velocity transition between subjects/moments' },
  { key: 'crash_zoom_in', label: 'Crash zoom in', phrase: 'crash zoom in on the subject, a sudden dramatic punch-in', intent: 'Dramatic/comedic emphasis; short-form energy.', intensity: 'high', effect: 'jarring shock, comedy, or sudden realization — punctuation, use sparingly' },
  { key: 'low_tracking', label: 'Low tracking', phrase: 'low tracking shot near the ground following the subject', intent: 'Speed and dynamism — vehicles, feet, motion made to feel faster.', intensity: 'med', effect: 'immersion & momentum — motion made to feel urgent' },
  { key: 'orbit_cw', label: 'Orbit clockwise', phrase: 'orbit clockwise around the subject', intent: '360° hero showcase — product/character centerpiece.', intensity: 'med', effect: 'dynamism & building intensity — heroic when slow, menacing when fast' },
  { key: 'arc_right', label: 'Arc right', phrase: 'arc right on a shallow curved path around the subject', intent: 'Adds dimensionality to a static subject; hero shots.', intensity: 'med', effect: 'a measured reveal that adds dimensionality to a subject' },
  { key: 'drone_push_in', label: 'Drone push-in', phrase: 'drone push-in flying toward the subject from a high aerial start', intent: 'Epic establishing-then-approach; strong intro.', intensity: 'med', effect: 'scope + intimacy — an epic yet personal approach' },
  { key: 'crane_up', label: 'Crane up', phrase: 'crane up rising vertically to reveal the wider scene', intent: 'Scene endings / scale reveals — rise to show the environment.', intensity: 'med', effect: 'grandeur, release, closure — the exhale / ending' },
  { key: 'tilt_shift', label: 'Tilt-shift', phrase: 'tilt-shift miniature toy-world effect', intent: 'Playful "tiny model" look — city/crowd scenes, quirky brand moments.', intensity: 'med', effect: 'miniaturized, detached, playful/ironic — stylized' },
  { key: 'infinite_zoom', label: 'Infinite zoom', phrase: 'infinite continuous zoom pushing endlessly into the subject', intent: 'Hypnotic seamless transitions / loop content.', intensity: 'high', effect: 'hypnotic, surreal continuous motion — stylized transition' },
]

/** Look up a camera move's appendable phrase by key (undefined if unknown). */
export function cameraPhrase(key: string): string | undefined {
  return CAMERA_VOCAB.find(m => m.key === key)?.phrase
}

/** One `Camera: ….` clause the Studio control owns. Replaced, never stacked. */
const CAMERA_SENTENCE = /\s*Camera:\s+[^.]*\./i
/** One `Assets: ….` mapping clause. Replaced when uploads change; never stacked. */
const ASSETS_SENTENCE = /\s*Assets:\s+[^.]*\./i

export type CameraAssetPurpose =
  | 'first_frame'
  | 'last_frame'
  | 'reference_image'
  | 'reference_video'
  | 'reference_audio'

export interface CameraAsset {
  kind: Seedance2RefKind
  purpose: CameraAssetPurpose
}

export interface ApplyCameraOptions {
  /** Seedance 2.x understands `@Image N`. Other models get plain "uploaded …" mapping. */
  refTokens?: boolean
}

const PURPOSE_LABEL: Record<CameraAssetPurpose, string> = {
  first_frame: 'the first frame',
  last_frame: 'the last frame',
  reference_image: 'a subject or scene reference',
  reference_video: 'an action and camera reference',
  reference_audio: 'an audio reference',
}

const ASSET_ROLE_ORDER: readonly CameraAssetPurpose[] = [
  'first_frame',
  'last_frame',
  'reference_image',
  'reference_video',
  'reference_audio',
]

function squeezePrompt(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function assetKind(type: string, role: string): Seedance2RefKind {
  if (type === 'video' || role === 'reference_video') return 'Video'
  if (type === 'audio' || role === 'reference_audio') return 'Audio'
  return 'Image'
}

/** Same order as Seedance `content[]`: first frame, last frame, then other images/videos/audio. */
export function cameraAssetsFromSeedanceRefs(
  refs: ReadonlyArray<{ type: string; role: string }>,
): CameraAsset[] {
  return ASSET_ROLE_ORDER.flatMap(role =>
    refs
      .filter(ref => ref.role === role)
      .map(ref => ({ kind: assetKind(ref.type, ref.role), purpose: role })),
  )
}

function cameraAssetsSentence(assets: readonly CameraAsset[], refTokens: boolean): string {
  if (assets.length === 0) return ''
  let imageN = 1
  let videoN = 1
  let audioN = 1
  const parts = assets.map(asset => {
    const role = PURPOSE_LABEL[asset.purpose]
    if (!refTokens) {
      return `the uploaded ${role.replace(/^the /, '').replace(/^an /, '')}`
    }
    const token = asset.kind === 'Video'
      ? refToken('Video', videoN++)
      : asset.kind === 'Audio'
        ? refToken('Audio', audioN++)
        : refToken('Image', imageN++)
    return `${token} as ${role}`
  })
  return `Assets: ${parts.join('; ')}.`
}

export function stripCameraAssets(prompt: string): string {
  return squeezePrompt(prompt.replace(ASSETS_SENTENCE, ' '))
}

export function applyCameraAssets(
  prompt: string,
  assets: readonly CameraAsset[] = [],
  opts: ApplyCameraOptions = {},
): string {
  const sentence = cameraAssetsSentence(assets, opts.refTokens === true)
  const stripped = stripCameraAssets(prompt)
  if (!sentence) return stripped
  if (CAMERA_SENTENCE.test(stripped)) {
    return squeezePrompt(stripped.replace(CAMERA_SENTENCE, ` ${sentence}$&`))
  }
  if (!stripped) return sentence
  return squeezePrompt(`${stripped} ${sentence}`)
}

export function applyCameraPhrase(
  prompt: string,
  phrase: string,
  assets: readonly CameraAsset[] = [],
  opts: ApplyCameraOptions = {},
): string {
  const sentence = `Camera: ${phrase}.`
  const trimmed = stripCameraPhrase(prompt)
  const withCamera = trimmed ? `${trimmed} ${sentence}` : sentence
  return applyCameraAssets(withCamera, assets, opts)
}

export function stripCameraPhrase(prompt: string): string {
  return squeezePrompt(prompt.replace(CAMERA_SENTENCE, ' '))
}

/** Validated moves that sit at a given arousal band (speed can shift a move — see camera-grammar.md). */
export function cameraMovesFor(band: CameraIntensity): CameraMove[] {
  return CAMERA_VOCAB.filter(m => m.intensity === band)
}
