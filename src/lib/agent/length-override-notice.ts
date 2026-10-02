/**
 * ENG-548 — a machine-readable marker that a requested length REPLACED one the client confirmed.
 *
 * ─── WHY THIS IS A FIELD AND NOT A SENTENCE ───
 *
 * Same lesson as `graphic-queued-honesty.ts` beside it, and the ENG-176 round-2 finding behind it:
 * a model compresses a two-part result into the shape it already knows. "Generated a 400-word
 * article" is that shape, and the fact that 400 displaced a length the client agreed to is exactly
 * the half that gets compressed away. A field survives; a clause in prose does not.
 *
 * ─── WHY IT EXISTS AT ALL ───
 *
 * `buildPrompt` resolves the writer's length as `operatorWords ? … : lensBand`, so any number the
 * agent supplies short-circuits a band the client confirmed. Measured on Daman Markets: a target on
 * 185 of 187 runs, 82 of them below the client's confirmed 600-word minimum, and their confirmed
 * 600-800 band reached the writer twice. Nothing anywhere said so.
 *
 * The override still stands — an operator asking for a short piece is a real need, and this is not
 * a block. It is the end of the silence.
 *
 * ⚠ Both output-contract layers STRIP undeclared keys, so this shape and
 * `tool-output-contracts.ts` must move together or the agent never sees the notice.
 */
import {
  ARTICLE_LENGTH_LABELS,
  isArticleLength,
  type ArticleLength,
  type LengthChoice,
} from '@/lib/content/article-length'

export interface LengthOverride {
  readonly requested: number
  readonly confirmedMin: number | null
  readonly confirmedMax: number | null
}

export type LengthOverrideFields = {
  lengthOverride: {
    requested: number
    confirmedBand: string
  }
  note: string
}

/** "600-800 words", or an open-ended band when the client confirmed only one side. */
export function describeBand(min: number | null, max: number | null): string {
  if (min != null && max != null) return `${min}-${max} words`
  if (min != null) return `at least ${min} words`
  if (max != null) return `at most ${max} words`
  return 'no confirmed band'
}

export function lengthOverrideNote(override: LengthOverride): string {
  const band = describeBand(override.confirmedMin, override.confirmedMax)
  return (
    `The length used was ${override.requested} words, which REPLACED this publication's confirmed `
    + `length of ${band}. That is allowed, and the piece was written at ${override.requested}. `
    + `Tell the operator plainly that the client's agreed length was not used, and what it is. `
    + `Do not present ${override.requested} words as the publication's own standard, and do not `
    + `omit this because the piece came out fine.`
  )
}

/**
 * Pull the override out of a STORED receipt (`content_outputs.constraint_receipt`).
 *
 * The durable chat handler has a row, not a `ContentResult` — and live chat runs through that
 * handler, not through `executeGenerateFullPipeline`. Reading the receipt is what lets both
 * producers emit the same notice from the same fact instead of computing it twice.
 *
 * Reads the STRUCTURED field, never `arrivals[].detail`: that string is for a human reading the
 * row, and a notice built by regexing prose breaks the first time the wording changes.
 */
export function lengthOverrideFromReceipt(receipt: unknown): LengthOverride | undefined {
  if (!receipt || typeof receipt !== 'object') return undefined
  const value = (receipt as { lengthOverride?: unknown }).lengthOverride
  if (!value || typeof value !== 'object') return undefined
  const { requested, confirmedMin, confirmedMax } = value as Record<string, unknown>
  if (typeof requested !== 'number') return undefined
  return {
    requested,
    confirmedMin: typeof confirmedMin === 'number' ? confirmedMin : null,
    confirmedMax: typeof confirmedMax === 'number' ? confirmedMax : null,
  }
}

/**
 * The fields to merge into the pipeline tool's result.
 *
 * Returns nothing when there was no confirmed band to override — a workspace that agreed no length
 * has had nothing replaced, and announcing an "override" there would train the operator to ignore
 * the notice on the runs where it matters.
 */
export function lengthOverrideFields(override: LengthOverride | undefined): LengthOverrideFields | Record<string, never> {
  if (!override) return {}
  if (override.confirmedMin == null && override.confirmedMax == null) return {}
  return {
    lengthOverride: {
      requested: override.requested,
      confirmedBand: describeBand(override.confirmedMin, override.confirmedMax),
    },
    note: lengthOverrideNote(override),
  }
}

/**
 * ENG-992 — the operator's short / standard / in-depth choice, as the chat reports it.
 *
 * Its own key, not `note`: `note` is already contested by the length override and the queued
 * graphic, and the choice must survive beside either. A field and not prose for the reason at the
 * top of this file — "Generated an article" is the shape a model compresses the result into, and
 * the length is the half that would be dropped.
 *
 * ⚠ The same FOUR wirings as `lengthOverride`: both producers (`executeGenerateFullPipeline` and the
 * durable finalize) and both output-contract layers in `tool-output-contracts.ts`.
 */
export type ArticleLengthFields = {
  articleLength: {
    choice: ArticleLength
    band: string
    words?: number
    said: string
  }
}

/** Pull the choice out of a STORED receipt — the durable handler's source, like `lengthOverrideFromReceipt`. */
export function lengthChoiceFromReceipt(receipt: unknown): LengthChoice | undefined {
  if (!receipt || typeof receipt !== 'object') return undefined
  const value = (receipt as { lengthChoice?: unknown }).lengthChoice
  if (!value || typeof value !== 'object') return undefined
  const { choice, min, max, clientMin, clientMax } = value as Record<string, unknown>
  if (!isArticleLength(choice)) return undefined
  const num = (n: unknown) => (typeof n === 'number' ? n : null)
  return { choice, min: num(min), max: num(max), clientMin: num(clientMin), clientMax: num(clientMax) }
}

/**
 * ENG-992 staging proof — the first version said "Written as a short article: 400-600 words", and
 * the agent told the operator "It's 400–600 words" about a piece that came out at 347. The band is
 * the TARGET; the count is a measurement. Both are stated, separately, and the sentence says which
 * side of the target the piece landed on, so the chat cannot present a target as a result.
 *
 * `words` is the finished body's reader-facing count (`countArticleWords`), when the producer has
 * the body; without it the sentence names the target only.
 */
export function articleLengthFields(
  choice: LengthChoice | undefined,
  words?: number | null,
): ArticleLengthFields | Record<string, never> {
  if (!choice) return {}
  const hasBand = choice.min != null || choice.max != null
  const band = hasBand ? describeBand(choice.min, choice.max) : "the publication's own length"
  const hasClientBand = choice.clientMin != null || choice.clientMax != null
  let target: string
  if (choice.choice === 'standard') {
    target = hasBand
      ? `Standard length: the writer's target was ${band}, this publication's usual article length.`
      : 'Standard length: this publication has no set article length, so the writer used the length it usually writes.'
  } else {
    target = `${choice.choice === 'short' ? 'Short' : 'In-depth'} article: the writer's target was ${band}, as the operator asked.`
      + (hasClientBand
        ? ` This publication's usual length (${describeBand(choice.clientMin, choice.clientMax)}) was not used for this piece.`
        : '')
  }
  const measured = typeof words === 'number' && Number.isFinite(words) && words > 0 ? Math.round(words) : null
  let result = ''
  if (measured !== null) {
    const under = choice.min != null && measured < choice.min
    const over = choice.max != null && measured > choice.max
    result = ` The finished piece is ${measured} words${under ? ', UNDER the target' : over ? ', OVER the target' : hasBand ? ', inside the target' : ''}.`
  }
  return {
    articleLength: {
      choice: choice.choice,
      band: `${ARTICLE_LENGTH_LABELS[choice.choice]}: ${band}`,
      ...(measured !== null ? { words: measured } : {}),
      said: `${target}${result} Tell the operator the target and the actual length; never describe the target as the piece's length.`,
    },
  }
}
