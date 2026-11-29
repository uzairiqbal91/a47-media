/**
 * ENG-2008 part 1 — what kind of ad each competitor ad is (its angle) and how it feels (its tone),
 * as `scripts/ad-research/angle-tone.mjs` saves them in `ad_library_items.labels`. Pure, so the
 * Ads page, its filters and the tests share one reading. The script runs under plain Node and keeps
 * its own copy of the lists; `scripts/ad-research/__tests__/angle-tone-labels.test.ts` fails if they drift.
 */

export const AD_ANGLES = [
  'how-to',
  'testimonial',
  'funny',
  'storytime',
  'aesthetic',
  'pov',
  'problem-solution',
  'comparison',
  'unboxing',
  'promo',
] as const
export type AdAngle = (typeof AD_ANGLES)[number]

export const AD_TONES = ['funny', 'emotional', 'calm', 'hype', 'informative'] as const
export type AdTone = (typeof AD_TONES)[number]

export const AD_ANGLE_LABELS: Record<AdAngle, string> = {
  'how-to': 'How-to or tutorial',
  testimonial: 'Testimonial or review',
  funny: 'Funny or skit',
  storytime: 'Storytime',
  aesthetic: 'Aesthetic or satisfying',
  pov: 'POV',
  'problem-solution': 'Problem and solution',
  comparison: 'Comparison',
  unboxing: 'Unboxing',
  promo: 'Promo or offer',
}

export const AD_TONE_LABELS: Record<AdTone, string> = {
  funny: 'Funny',
  emotional: 'Emotional',
  calm: 'Calm',
  hype: 'Hype',
  informative: 'Informative',
}

export interface AdLabel<T extends string> {
  value: T
  /** 0–1, the model's own. */
  confidence: number | null
  /** One line on what it saw. */
  why: string | null
}

export interface AdAngleTone {
  angle: AdLabel<AdAngle> | null
  tone: AdLabel<AdTone> | null
}

function readLabel<T extends string>(raw: unknown, list: readonly T[]): AdLabel<T> | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.value !== 'string' || !(list as readonly string[]).includes(r.value)) return null
  const confidence = typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? r.confidence : null
  const why = typeof r.why === 'string' && r.why.trim() ? r.why.trim() : null
  return { value: r.value as T, confidence, why }
}

/** The angle and tone saved in `labels`, read defensively. null where the row has none yet. */
export function adAngleToneOf(labels: Record<string, unknown> | null | undefined): AdAngleTone {
  const l = labels ?? {}
  return { angle: readLabel(l.angle, AD_ANGLES), tone: readLabel(l.tone, AD_TONES) }
}

export function isAdAngle(value: string | null | undefined): value is AdAngle {
  return (AD_ANGLES as readonly string[]).includes(value ?? '')
}

export function isAdTone(value: string | null | undefined): value is AdTone {
  return (AD_TONES as readonly string[]).includes(value ?? '')
}

/** "How-to or tutorial · 0.92" for a label, or null. */
export function fmtAdLabel(label: AdLabel<string> | null, names: Record<string, string>): string | null {
  if (!label) return null
  const name = names[label.value] ?? label.value
  return label.confidence == null ? name : `${name} · ${label.confidence.toFixed(2)}`
}
