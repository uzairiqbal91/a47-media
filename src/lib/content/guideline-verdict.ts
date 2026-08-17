/**
 * §15 U5 — the persisted verdict's SHAPE, named once so the generation side and the publish side
 * cannot diverge.
 *
 * Three columns on `content_outputs`, all server-managed by the trigger in
 * `supabase/migrations/20260817_content_output_guideline_verdict.sql`:
 *
 *   guideline_verdict            the decision the publish gate reads
 *   guideline_verdict_body_hash  the body it was made about (KTD13)
 *   guideline_check              the diagnostic record behind it (KTD10, KTD11, R2)
 *
 * This module holds no I/O and no gate logic. It is the vocabulary; `publish-guideline-gate.ts`
 * (U6) is the decision.
 */

import type { RedLineCheckRecord, RedLineOutcome } from './red-line-check'
import type { GuidelineRepairMismatch } from './guideline-repair-fidelity'

/**
 * The persisted verdict.
 *
 * FIVE values, not four. The judge produces four ({@link RedLineOutcome}); the fifth,
 * `stale_after_violation`, is written by the edit paths (U8) and exists because collapsing a
 * `violated` verdict to NULL on a body change created a bypass strictly cheaper than the clearance
 * path — edit one character, save, publish, with the violating sentence intact and no audit row.
 * NULL keeps its meaning of "never judged" (KTD8).
 */
export type GuidelineVerdict = RedLineOutcome | 'stale_after_violation'

export const GUIDELINE_VERDICT_VALUES: readonly GuidelineVerdict[] = [
  'not_applicable',
  'judge_failed',
  'compliant',
  'violated',
  'stale_after_violation',
]

/**
 * The two verdicts that refuse at publish (R12, KTD8). Everything else — including
 * `judge_failed` (KTD7) and `not_applicable` — publishes.
 *
 * An UNRECOGNISED value is refused by the gate rather than routed through here, so this predicate
 * is deliberately not the gate's whole decision. See `publish-guideline-gate.ts`.
 */
export function isRefusingGuidelineVerdict(verdict: string | null | undefined): boolean {
  return verdict === 'violated' || verdict === 'stale_after_violation'
}

/** Did a repair run, and what came of it? Distinct from the verdict — a repair is not a decision. */
export type GuidelineRepairOutcome =
  | 'accepted'
  | 'fidelity_refused'
  /**
   * The repair model returned a truncated response. Recorded DISTINCTLY from a fidelity refusal so
   * it can be excluded from the block rate: a piece blocked because the repair call ran out of
   * tokens is an infrastructure fact, not a compliance fact, and pooling the two makes the
   * week-three "the rules are wrong" reading unavailable.
   */
  | 'truncated'
  | 'failed'

export interface GuidelineRepairRecord {
  attempted: boolean
  accepted: boolean
  outcome: GuidelineRepairOutcome
  /** Which fidelity arms moved, and on which tokens (U3). Empty unless `outcome` is a refusal. */
  mismatches: GuidelineRepairMismatch[]
  /**
   * The REFUSED text itself (KTD11), truncated to a sane cap.
   *
   * Without it, "the judge is over-firing" and "the writer is genuinely violating" stay equally
   * consistent with everything on disk, and the next argument about this gate is unwinnable from
   * the data. Null when the repair was accepted or never ran.
   */
  refusedCandidate: string | null
}

/** Longest refused candidate stored on the row. A whole article is the point; a book is not. */
export const MAX_REFUSED_CANDIDATE_CHARS = 60_000

export interface GuidelineCheckRecord {
  /** The verdict the gate acts on — after the repair and re-judge, when those happened. */
  final: RedLineCheckRecord
  /**
   * The verdict BEFORE the repair, never overwritten (KTD10).
   *
   * Judge verdicts are not deterministic at temperature 0, so a piece can flip on noise alone.
   * Keeping both makes a noise flip visible instead of laundering it into a pass. Null when no
   * repair ran, in which case `final` is the only verdict there ever was.
   */
  preRepair: RedLineCheckRecord | null
  repair: GuidelineRepairRecord | null
  /**
   * The countable §15 lines this check deliberately did NOT judge (R1), named so a limit no
   * mechanism enforces is visible rather than falling between the judge and the checker (R2).
   */
  unenforcedCountable: string[]
  judgedAt: string
}

/**
 * What the operator thought of the block, recorded on a §15 clearance (U7 step 5).
 *
 * ─── WHY IT LIVES HERE AND NOT WITH THE CLEARANCE ───
 *
 * Three modules need this union: the clearance that collects it (`gate-override.ts`), the report
 * that counts it (`guideline-compliance-report.ts`), and the dialog that offers it. It shipped as
 * TWO independent copies — one in the clearance module, one in the dialog — which is the drift
 * hazard this codebase keeps paying for, and it would have gone unnoticed until a fourth value was
 * added to one of them.
 *
 * This module is the right home for a second reason: it imports only TYPES, so a client component
 * can take the union without pulling `SupabaseClient` and the audit-log writer into its bundle. It
 * also keeps the report library free of any dependency on the clearance module, which is what lets
 * the generation landing ship before the publish-block one.
 *
 * ─── WHY IT IS COLLECTED AT ALL ───
 *
 * A block RATE cannot be acted on. A workspace at 30% blocked is equally consistent with "the judge
 * is over-firing", "the rule is unsatisfiable as written" and "the writer really is violating" — and
 * the week-three trigger's claim that a high rate means the RULES are wrong is one no count can
 * settle. The operator clearing the piece is the only person who knows.
 */
export type OverrideDisposition = 'judge_was_right' | 'judge_was_wrong' | 'rule_is_wrong'

/** The union as a runtime list, for validation and for rendering the choices. ONE source. */
export const OVERRIDE_DISPOSITIONS: ReadonlyArray<{ value: OverrideDisposition; label: string }> = [
  { value: 'judge_was_right', label: 'The check was right — I am publishing anyway' },
  { value: 'judge_was_wrong', label: 'The check was wrong — the piece does not break this rule' },
  { value: 'rule_is_wrong', label: 'The rule itself is wrong or out of date' },
]

/** The three columns, as the pipeline writes them and the gate reads them. */
export interface GuidelineVerdictColumns {
  guideline_verdict: GuidelineVerdict | null
  guideline_verdict_body_hash: string | null
  guideline_check: GuidelineCheckRecord | null
}

/**
 * §15 U8 (KTD8) — what a verdict becomes when the body it judged is replaced.
 *
 * Returns the column patch to merge into the update that changes the body, or `{}` when there is
 * nothing to change. Pure; the caller owns the write.
 *
 * TWO OUTCOMES, and the asymmetry is the whole unit:
 *
 *   compliant / judge_failed / not_applicable → NULL. The verdict described text that no longer
 *     exists. A stale PASS is exactly as wrong as a stale block, and leaving one in place is how a
 *     piece nobody has judged ends up carrying a `compliant` row.
 *
 *   violated → `stale_after_violation`, which the publish gate STILL REFUSES. Collapsing it to null
 *     created a bypass strictly cheaper than the clearance path: edit one character, save, publish,
 *     with the violating sentence intact and no audit row. NULL keeps its meaning of "never judged".
 *
 * The HASH is cleared in both cases. Leaving a hash beside a null verdict would leave the row
 * asserting a binding to a body that is gone, and the gate reads the pair.
 */
export function guidelineVerdictAfterBodyChange(
  current: string | null | undefined,
): Partial<GuidelineVerdictColumns> {
  if (current == null) return {}
  if (current === 'stale_after_violation') return {}
  return {
    guideline_verdict: current === 'violated' ? 'stale_after_violation' : null,
    guideline_verdict_body_hash: null,
  }
}
