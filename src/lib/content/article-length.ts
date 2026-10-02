/**
 * ENG-992 — the operator's length choice for an article: short, standard or in-depth.
 *
 * Raised for Daman Markets (Amna, 1 Oct call): "sometimes they're okay with shorter articles and
 * sometimes they want more in-depth". Before this the only way to ask was a word NUMBER
 * (`target_words`), which ENG-548 told the agent to omit unless the operator said a number — so
 * "a short article" reached the writer as nothing at all, and the length depended on wording.
 *
 * ─── THE BANDS (Andre's decided default, 2 Oct) ───
 *
 *   short     ≈ 400–600 words
 *   standard  = the client's usual band (nothing changes)
 *   in_depth  ≈ 1,200–1,800 words
 *
 * Fixed numbers rather than multiples of the client's band: the decision named numbers, and an
 * operator who says "short" means a short article, not "75% of whatever this client writes".
 *
 * ─── PRECEDENCE ───
 *
 * An explicit word count from the operator still wins over the choice (`appliedArticleLength`
 * returns null when one is set); the choice wins over the client's band; standard IS the band.
 *
 * ─── WHAT THE CHOICE GOVERNS ───
 *
 * One resolution, read by every stage that has an opinion about length: the storyboard's
 * `Target Length:`, the writer's length line, the writer's token budget, the band the finished
 * piece is counted against at the guideline check, and the constraint receipt. A choice that
 * reached the writer but not the guideline check would be "repaired" back to the client's band.
 *
 * ⚠ This module ships in the Workflow bundle (`tool-registrations.ts` imports it) — keep it pure.
 */

export const ARTICLE_LENGTHS = ['short', 'standard', 'in_depth'] as const
export type ArticleLength = (typeof ARTICLE_LENGTHS)[number]

export function isArticleLength(value: unknown): value is ArticleLength {
  return typeof value === 'string' && (ARTICLE_LENGTHS as readonly string[]).includes(value)
}

/** The bands a non-standard choice puts on the piece. Standard has none of its own. */
export const ARTICLE_LENGTH_BANDS = {
  short: { min: 400, max: 600 },
  in_depth: { min: 1200, max: 1800 },
} as const satisfies Record<Exclude<ArticleLength, 'standard'>, { min: number; max: number }>

/** How the choice reads in a sentence. */
export const ARTICLE_LENGTH_LABELS: Record<ArticleLength, string> = {
  short: 'short',
  standard: 'standard',
  in_depth: 'in-depth',
}

/**
 * The length a run is written to because the operator CHOSE one. `min`/`max` are the chosen band
 * for short / in-depth, and the client's own band for standard (null where the client set none).
 */
export interface AppliedArticleLength {
  choice: ArticleLength
  min: number | null
  max: number | null
}

/**
 * The applied choice as RECORDED (constraint receipt → chat notice), with the client's own band
 * beside it so the notice can say what was not used.
 */
export interface LengthChoice extends AppliedArticleLength {
  clientMin: number | null
  clientMax: number | null
}

/**
 * The applied choice, or null when there is none to apply.
 *
 * Null when no choice was made AND when the operator gave an explicit word count — the number
 * wins, and it already has its own line, receipt entry and notice (ENG-548).
 */
export function appliedArticleLength(
  choice: ArticleLength | null | undefined,
  operatorWords: number | null | undefined,
  clientBand: { min: number | null; max: number | null } | null | undefined,
): AppliedArticleLength | null {
  if (!choice || operatorWords) return null
  if (choice === 'standard') {
    return { choice, min: clientBand?.min ?? null, max: clientBand?.max ?? null }
  }
  return { choice, ...ARTICLE_LENGTH_BANDS[choice] }
}

/** True when the choice replaced the client's band for this piece (short / in-depth). */
export function choiceReplacesClientBand(applied: AppliedArticleLength | null | undefined): applied is AppliedArticleLength & { min: number; max: number } {
  return applied != null && applied.choice !== 'standard' && applied.min != null && applied.max != null
}
