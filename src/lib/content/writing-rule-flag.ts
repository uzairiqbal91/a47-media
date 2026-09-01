/**
 * ENG-371 — the writing-rule counter's outcome as a FLAG, and the vocabulary everything shares.
 *
 * ─── WHAT THIS COUNTS, AND WHY IT IS NOT THE OTHER CHECKER ───
 *
 * `article-requirements-flag.ts` is the ENG-326 checker's vocabulary. That checker arms ONLY for a
 * workspace whose lens confirmation covers the newer five-control set, which is almost nobody — and
 * even armed it counts paragraph words and the opening-summary shape, never words per sentence or
 * sentences per paragraph. Daman Markets confirmed a 20-word sentence cap and published a 28-word
 * sentence on 2026-08-20 with nothing anywhere noticing.
 *
 * So this is a SECOND, deliberately separate record: the two caps the enforcement loop already
 * repairs (`sentence_length`, `paragraph_length`) plus the §9 minimum-independent-sources count,
 * measured on the body that actually ships, on every confirmation generation. It is a MEASUREMENT.
 * It runs no repair of its own (the enforcement loop makes the one guarded fix attempt) and it
 * refuses nothing.
 *
 * ─── WHY ITS OWN MODULE ───
 *
 * Same three-way squeeze as its ENG-326 sibling: a Next 16 `route.ts` may export only handlers, a
 * client component must not pull the pipeline's dependency graph into the browser bundle, and the
 * pipeline plus the edit route both need the missing-column predicate. The vocabulary lives here;
 * nothing in this file imports anything.
 */

/**
 * What the counter concluded about the piece it saved (R3, KTD1).
 *
 *  * `passed`    — every confirmed rule that was counted came back clean.
 *  * `flagged`   — at least one confirmed rule was breached on the body that shipped. THE PIECE
 *                  STILL SAVED AND CAN STILL BE PUBLISHED (R4). A human decides.
 *  * `unchecked` — a gate fired but the count itself could not complete (a lexer failure, an
 *                  unresolvable body). Recorded rather than dropped, so "nobody counted" and "the
 *                  counter broke" are distinguishable on disk.
 *
 * NULL on the row means no gate fired: the workspace confirmed no caps AND carries no confirmed
 * source minimum, which is most workspaces and is the normal case (AE2). Deliberately not a
 * sentinel value — same rule as `article_requirements_status`.
 */
export type WritingRuleStatus = 'passed' | 'flagged' | 'unchecked'

/**
 * The two COUNTING rules this records, in `measureLensViolations`'s own vocabulary.
 *
 * Its other two kinds (`body_question`, `body_exclamation`) are forbid rules with null `measured`
 * and null `limit`; they belong to the enforcement loop and are filtered out before a record is
 * built (KTD2). Keeping them would put entries with no number into a record whose whole purpose is
 * to carry the number.
 */
export type WritingRuleKind = 'sentence_length' | 'paragraph_length'

/**
 * One breach, carrying everything a human needs to find it (R3).
 *
 * `text` is the offending span itself, NOT an index. ENG-337 is the standing lesson: the ENG-326
 * repair prompt names a paragraph index the model cannot resolve, so it repairs the wrong
 * paragraph. A display line that quotes the sentence needs no lookup and cannot aim wrong.
 */
export interface WritingRuleViolation {
  rule: WritingRuleKind
  /** Words (sentence_length) or sentences (paragraph_length) actually counted. */
  measured: number
  /** The client's confirmed limit that `measured` exceeded. */
  limit: number
  /** The offending sentence or paragraph, verbatim from the counted body. */
  text: string
}

/**
 * Which prose the record is about (KTD3).
 *
 * The counter runs at the ENG-326 KTD8 re-count seam — after the enforcement loop, the anti-slop
 * filter, the old checker's repair and the §15 replacement, and before the Sources footnote is
 * appended. So every value here describes the body that ships; the discriminator says how that body
 * came to be, which is what makes the next argument about the enforcement loop winnable.
 *
 *  * `shipping`           — the body as the writer's seams left it.
 *  * `guideline_repaired` — the §15 guideline repair replaced the body; this is the replacement.
 *  * `unresolved`         — no article body could be resolved, so nothing was counted (`unchecked`).
 */
export type WritingRuleBodyDescriptor = 'shipping' | 'guideline_repaired' | 'unresolved'

/** The record stored in `content_outputs.writing_rule_check` (KTD1). */
export interface WritingRuleCheck {
  status: WritingRuleStatus
  /**
   * Did the cap count run at all?
   *
   * `violations: []` is AMBIGUOUS on its own — it means "clean" on a caps-confirmed workspace and
   * "never counted" on one that only carries a confirmed source minimum. A reader that could not
   * tell those apart would report a clean cap record for a workspace whose caps nobody has ever
   * checked, which is the failure this whole ticket is about.
   */
  capsCounted: boolean
  /** Cap breaches remaining on the counted body. Empty and `capsCounted` false means "not counted". */
  violations: WritingRuleViolation[]
  /** Distinct registrable domains among the piece's sources. Present only when the §9 gate fired. */
  sourceCount?: number
  /** The client's HUMAN-CONFIRMED §9 minimum. Present only when the §9 gate fired (KTD5). */
  sourceMinimum?: number
  describesBody: WritingRuleBodyDescriptor
  /** Why the count could not complete, for `unchecked` only. */
  failureReason?: string | null
  checkedAt: string
}

/** The two columns, named once so the write, the read and the tolerance retry cannot drift. */
export const WRITING_RULE_FLAG_COLUMNS = [
  'writing_rule_status',
  'writing_rule_check',
] as const

/**
 * Does this stored status ask a human to look? (R4)
 *
 * ⚠ THIS IS NOT A PUBLISH GATE and must never become one. `flagged` means a piece shipped carrying
 * a known breach of a rule its client confirmed; that is a request for attention, never a refusal.
 * There is no clearance path — the flag's only exit is a body edit, which nulls it back to "never
 * counted" — so a gate that read it could never be cleared.
 *
 * An unrecognised value reads as NOT flagged, deliberately: the cost of a future status lands on
 * this reader, never on the generation insert.
 */
export function isWritingRuleFlagged(status: string | null | undefined): boolean {
  return status === 'flagged'
}

/**
 * Is this PostgREST error "that column does not exist yet"?
 *
 * The migration is hand-applied by a human, so both orders happen: apply-then-merge (intended) and
 * merge-then-apply (an accident this must survive). `42703` is Postgres's undefined_column;
 * `PGRST204` is PostgREST's schema-cache miss on a write.
 *
 * NOT a copy of `isMissingArticleRequirementsColumn` calling it with different strings: that
 * function's column list is its own, and one predicate serving both pairs would let a retry drop
 * the OTHER pair's keys on an error that never named them. Two column sets, two predicates.
 *
 * The message check keeps this narrow — a 42703 naming a different column is a different bug, and
 * retrying without OUR keys would hide it behind a second identical failure. An error with no
 * message falls through to the retry, whose own failure then surfaces unchanged.
 */
export function isMissingWritingRuleColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code !== '42703' && code !== 'PGRST204') return false
  const message = error.message ?? ''
  if (message === '') return true
  return WRITING_RULE_FLAG_COLUMNS.some((column) => message.includes(column))
}
