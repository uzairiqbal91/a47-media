/**
 * Free-form content format (#369).
 *
 * The workspace agent used to pick from a 5-value `format` enum that resolved,
 * by substring match, to one of 22 fixed `format_specs` — so "write me a
 * Shakespearean sonnet" collapsed to a 40-220 word "Text Post" and 17 of the
 * 22 specs were unreachable. This module lets the agent express the operator's
 * intent directly: a modality it infers (which machinery to run) plus a
 * free-form description of the format, honored verbatim by generation.
 *
 * ─── Stage 1 (this module's current reach): TEXT is free-form ───
 *
 * Every concrete format an operator has asked for — a sonnet, a poem, a press
 * release, a "video script", a "Snapchat caption" — is a TEXT artifact, so the
 * text modality alone covers them. For text, the agent's `FormatIntent` rides
 * in `runs.metadata.format_intent` and the generator honors `description` +
 * `words` directly, bypassing the spec-name-keyed prompt table.
 *
 * The other modalities (carousel / video / audio / image) are still selectable
 * by the agent but resolve to the nearest EXISTING preset spec and run their
 * current pipeline unchanged — freeing their structure is Stage 2. Keeping
 * `format_intent` unset on those runs means their path is byte-for-byte the
 * legacy one (see the additive `intent ? … : …` guards in pipeline.ts).
 */

export type ContentModality = 'text' | 'carousel' | 'video' | 'audio' | 'image'

export const CONTENT_MODALITIES: ContentModality[] = [
  'text',
  'carousel',
  'video',
  'audio',
  'image',
]

export function isContentModality(v: unknown): v is ContentModality {
  return typeof v === 'string' && (CONTENT_MODALITIES as string[]).includes(v)
}

/**
 * The free-form intent stamped onto `runs.metadata.format_intent`. Present only
 * for free-form runs (Stage 1: text); absent on every legacy automation/wizard
 * run and on Stage-1 media runs, which is what keeps their pipeline unchanged.
 */
export interface FormatIntent {
  modality: ContentModality
  /** The operator's format request, verbatim — e.g. "a Shakespearean sonnet". */
  description: string
  /** Optional length target for text (words) — drives maxTokens + prompt guidance. */
  words?: number
  /** Optional carousel slide target (Stage 2). */
  slides?: number
  /** Optional video/audio duration target in seconds (Stage 2). */
  seconds?: number
}

/**
 * The `format_specs` row a free-form text run anchors its NOT-NULL
 * `format_spec_id` FK to. Seeded `is_active = false` (invisible to every human
 * picker); the real per-run variability lives in `metadata.format_intent`.
 */
export const CUSTOM_TEXT_SPEC = { format: 'text', specName: 'Custom Text' } as const

/**
 * Stage-1 resolution of a non-text modality to an existing preset spec_name.
 * These are all live, is_active specs; the executor looks them up and falls
 * back to any active spec of the right category if one is renamed/retired.
 * When Stage 2 frees media, these runs will instead carry a `format_intent`.
 */
export function presetSpecNameForMediaModality(
  modality: Exclude<ContentModality, 'text'>,
  hints: { slides?: number; seconds?: number },
): string {
  switch (modality) {
    case 'carousel': {
      const n = hints.slides
      if (n && n <= 1) return 'Single-page carousel'
      if (n && n <= 5) return 'Carousel 5'
      if (n && n >= 10) return 'Carousel 10'
      return 'Carousel 7'
    }
    case 'video': {
      const s = hints.seconds
      if (s && s <= 30) return '30-second video'
      if (s && s <= 60) return '30-60 second video'
      if (s && s <= 90) return '60-90 second video'
      if (s && s <= 180) return '1-3 minute video'
      if (s && s > 180) return 'Long-form video (> 3 min)'
      return '30-60 second video'
    }
    case 'audio':
      return 'Audio Short'
    case 'image':
      return 'Infographic'
  }
}

/** The `format_specs.format` category for a media preset's category lookup fallback. */
export function categoryForModality(modality: ContentModality): string {
  switch (modality) {
    case 'text':
      return 'text'
    case 'audio':
      return 'audio'
    case 'video':
      return 'video'
    case 'carousel':
    case 'image':
      return 'graphic'
  }
}
