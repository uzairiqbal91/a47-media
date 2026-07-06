/**
 * Reel models — the config + types for the UGC Reel Generator.
 *
 * Holds: reel formats, the music registry (mirrors PRESET_AVATARS), brand-overlay
 * constants, and the ReelSpec type produced by derivation (src/lib/ai/reel/derive-reel-spec.ts)
 * and consumed by the handover builder (src/lib/reel/build-reel-handover.ts).
 *
 * Plan: docs/plans/2026-07-02-001-feat-ugc-reel-generator-plan.md (U2).
 */

import type { ShotAngle, ShotMovement, ShotSize, ShotType } from '@/lib/ai/shot-vocabulary'

// ============================================================
// Reel formats (presets over one pipeline — KTD10)
// ============================================================

/**
 * `ugc_ad` = talking-head presenter + b-roll cutaways. `faceless` = no presenter, VO + full
 * b-roll + captions. `paper_explainer` = URL → news explainer in A47's ink+collage house style
 * (no presenter, cutsheet-driven; see paper-cutsheet.ts). All three run the same reel pipeline.
 */
export type ReelFormat = 'ugc_ad' | 'faceless' | 'paper_explainer'

export const REEL_FORMATS: readonly ReelFormat[] = ['ugc_ad', 'faceless', 'paper_explainer'] as const

/**
 * Max spoken-script length by format. `ugc_ad` is bound by the HeyGen avatar's hard DB
 * limit (`ai_avatar_generations.script` CHECK 1..900) — the presenter speaks the whole
 * script. `faceless` has no avatar (ElevenLabs TTS, no such limit), so a longer reel is
 * allowed. A brief longer than the cap is trimmed in the plan review (see MAX_INPUT_CHARS
 * for the raw *input* cap, which is separate).
 */
export const MAX_SCRIPT_CHARS_BY_FORMAT: Record<ReelFormat, number> = { ugc_ad: 900, faceless: 3000, paper_explainer: 3600 }
export function maxScriptChars(format: ReelFormat): number {
  return MAX_SCRIPT_CHARS_BY_FORMAT[format] ?? 900
}

// Detection signals for a structured production brief (vs. a bare idea/script). Pure regex —
// client-safe (lives here, not in parse-brief.ts, so the UI can import it without server deps).
const BRIEF_SIGNALS: readonly RegExp[] = [
  /\[\d{1,2}:\d{2}|\b\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}/, // timecodes: [0:04  or  0:04–0:09
  /on[-\s]?screen|text on screen/i, // an on-screen-text block
  /🎬|\bdirection\b\s*:|\bframing\b\s*:/i, // director/stage notes
  /^\s*script\s*$/im, // a "Script" section heading
  /#[a-z0-9][a-z0-9_]+/i, // hashtags (social caption block)
  /\bvoiceover\b|\bon-camera\b|\bwardrobe\b|\blower[-\s]third\b/i, // production-brief vocabulary
]

/**
 * Cheap heuristic: is this input a STRUCTURED production brief rather than a plain idea or
 * spoken script? True when at least two distinct brief signals are present (a lone timecode
 * or the word "script" is not enough on its own).
 */
export function isStructuredBrief(text: string): boolean {
  if (typeof text !== 'string' || text.trim().length === 0) return false
  return BRIEF_SIGNALS.reduce((n, re) => (re.test(text) ? n + 1 : n), 0) >= 2
}

export interface ReelFormatMeta {
  id: ReelFormat
  name: string
  description: string
  hasPresenter: boolean
  /** WIP formats stay out of the picker until their full flow is wired (unhide in U9). */
  hidden?: boolean
}

export const REEL_FORMAT_META: readonly ReelFormatMeta[] = [
  {
    id: 'ugc_ad',
    name: 'UGC Ad (talking head)',
    description: 'A presenter to camera with b-roll cutaways under the proof beats.',
    hasPresenter: true,
  },
  {
    id: 'faceless',
    name: 'Faceless / Listicle',
    description: 'No presenter — voiceover over full b-roll with bold captions.',
    hasPresenter: false,
  },
  {
    id: 'paper_explainer',
    name: 'Paper Explainer (URL → video)',
    description: 'Paste a news URL — get an ink + torn-paper collage explainer in A47’s house style.',
    hasPresenter: false,
    hidden: true, // WIP — no URL front door / generation yet (unhide in U9)
  },
] as const

export function getReelFormatMeta(id: string): ReelFormatMeta | undefined {
  return REEL_FORMAT_META.find(f => f.id === id)
}

// ============================================================
// Music registry (mirrors PRESET_AVATARS — a closed catalog)
// ============================================================
// ⚠ H2 checkpoint: the actual audio files are curated (royalty-free) + uploaded to the
//   `reel-music` bucket by hand. Each `path` is bucket-relative; the public URL is resolved
//   at use time via the storage client. The entries below are the intended shortlist —
//   replace/confirm the paths once the approved files land in the bucket.

export type MusicMood = 'focused' | 'upbeat' | 'calm' | 'corporate' | 'lofi'

export interface MusicTrack {
  id: string
  name: string
  mood: MusicMood
  /** bucket-relative path in the public `reel-music` bucket */
  path: string
}

export const REEL_MUSIC_BUCKET = 'reel-music'

export const MUSIC_TRACKS: readonly MusicTrack[] = [
  // v1 starter: one Pixabay track (upbeat/corporate). Add more moods later.
  { id: 'upbeat-corporate', name: 'Upbeat Corporate', mood: 'upbeat', path: 'upbeat-corporate.mp3' },
] as const

export function getTrackById(id: string): MusicTrack | undefined {
  return MUSIC_TRACKS.find(t => t.id === id)
}

// ============================================================
// Brand overlay constants (A47 design system)
// ============================================================

export const BRAND_FONTS = {
  /** headline / stat / CTA */
  headline: 'Fraunces',
  /** supporting copy + captions */
  body: 'Inter',
} as const

export const COLOR_CORAL = '#D35152' // numbers / emphasis
export const COLOR_CHARCOAL = '#242424' // card backgrounds / text on cream
export const COLOR_CREAM = '#FDEED8'

/** Music is ducked to roughly this level under the voice (dB). */
export const MUSIC_DUCK_DB = -18

/**
 * Fixed brand-aligned art direction injected into EVERY b-roll keyframe prompt so the
 * cutaways are coherent with each other and on-brand (visual-style lock — KTD9).
 */
export const BROLL_STYLE_DIRECTIVE =
  'Art direction: clean, minimal, modern brand aesthetic. Muted palette anchored on charcoal ' +
  '(#242424) and warm cream (#FDEED8) with a single coral (#D35152) accent. Soft, even studio ' +
  'lighting; uncluttered composition; shallow depth of field; no text, no logos, no watermarks. ' +
  'Consistent look across every shot.'

// ============================================================
// ReelSpec — the derived A/B-roll timeline (U3 output → U5 input)
// ============================================================

export type VinRole = 'open_loop' | 'credibility' | 'escalation' | 'payoff'

export type SegmentKind = 'aroll' | 'broll'

/** On-screen overlay card kinds. */
export type OverlayKind = 'hook' | 'stat' | 'task' | 'cta'

export interface OverlayCard {
  kind: OverlayKind
  text: string
  /** emphasized fragment (a number / task index) rendered in coral */
  emphasisText?: string
}

/** A planned b-roll shot (drives keyframe + clip generation in U7). */
export interface BrollShot {
  prompt: string
  shotSize: ShotSize
  angle: ShotAngle
  shotType: ShotType
  movement: ShotMovement
}

export interface ReelSegment {
  kind: SegmentKind
  vinRole: VinRole
  startSec: number
  endSec: number
  /** present when kind='broll' */
  brollShot?: BrollShot
  /** optional on-screen card for this segment */
  overlay?: OverlayCard
  /** caption text spoken during this segment (VO) */
  captionText: string
}

export interface ReelSpec {
  reelFormat: ReelFormat
  segments: ReelSegment[]
}
