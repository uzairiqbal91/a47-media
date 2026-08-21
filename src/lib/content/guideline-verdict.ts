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
import type { ArticleLengthViolation } from './article-requirements'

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
 * ENG-370 R6 / KTD4 — the instant a row first became CAPABLE of carrying a verdict.
 *
 * ─── WHY A ROW NEEDS THIS TO BE READ AS "NOT CHECKED" ───
 *
 * NULL means "never judged" (KTD8), and on a row created before the check existed that is not a
 * fact about the piece — it is a fact about the calendar. Rendering "Not checked yet" on a bare NULL
 * would tag roughly 94% of the rows in the live table, most of them legacy pieces and formats the
 * check never enters. A chip that fires on almost everything says nothing, which is the ENG-368
 * denominator trap one surface over: `docs/solutions/conventions/
 * a-coverage-metric-that-straddles-its-own-ship-date-measures-the-denominator.md`.
 *
 * ─── WHERE THE VALUE COMES FROM ───
 *
 * `docs/analysis/2026-08-20-eng368-verdict-coverage.md` §1 pinned it from three independent
 * sources — the ship commit (`6f0583d6`, PR #585), the deployed `GUIDELINE_VERDICT_MIGRATION_TS`,
 * and the first verdict-bearing row — and took the LATEST of the three. Taking the latest can only
 * ever OVER-count "pre-ship"; it can never invent a post-ship explanation, so the error it can make
 * is a missing chip rather than a wrong one.
 *
 * ⚠ Do NOT import this from `scripts/eng368-verdict-coverage.ts`. That module's constants are
 * un-exported and it self-executes a live database query on import; the script keeps its own copy.
 */
export const GUIDELINE_GATE_SHIP_BOUNDARY_TS = '2026-08-17T07:38:11.886Z'

const GUIDELINE_GATE_SHIP_BOUNDARY_MS = Date.parse(GUIDELINE_GATE_SHIP_BOUNDARY_TS)

/**
 * Was this piece one the standing-rules check was expected to judge, and did it come back with
 * nothing? (R6, R7)
 *
 * TRUE only when all three hold — an article-text piece, created after the check shipped, carrying
 * no completed verdict. `judge_failed` counts as no verdict on purpose: the judge ran and could not
 * decide, so nobody knows whether the piece is clean, which is the same thing a reader needs told.
 *
 * Every uncertain input answers FALSE. An unparseable `createdAt` is `NaN >= boundary` → false; an
 * unknown format is not `text` → false; a `compliant` / `violated` / `not_applicable` verdict is a
 * real answer and needs no chip. The failure this direction can make is a missing chip on a piece
 * nobody checked; the other direction would put "not checked" on a piece that passed, which reads
 * as a defect in the product rather than a gap in the data.
 */
export function guidelineCheckNeverRan(input: {
  /** `format_specs.format` — the check only ever enters an article-text piece. */
  formatCategory: string | null | undefined
  createdAt: string | null | undefined
  guidelineVerdict: string | null | undefined
}): boolean {
  if (input.formatCategory !== 'text') return false
  const createdMs = input.createdAt ? Date.parse(input.createdAt) : NaN
  if (!Number.isFinite(createdMs) || !Number.isFinite(GUIDELINE_GATE_SHIP_BOUNDARY_MS)) return false
  if (createdMs < GUIDELINE_GATE_SHIP_BOUNDARY_MS) return false
  return input.guidelineVerdict == null || input.guidelineVerdict === 'judge_failed'
}

/**
 * Does `guideline_check` still describe the body the row is carrying RIGHT NOW? (ENG-392)
 *
 * A verdict is bound to one body. Any write that replaces that body runs
 * {@link guidelineVerdictAfterBodyChange}, which voids the verdict to NULL or
 * `stale_after_violation` and clears the hash — so those two values are exactly the states in which
 * the stored record is ABOUT TEXT THAT IS GONE. Every other value means the record and the body on
 * screen are the same pair the judge saw.
 *
 * ─── WHY THIS IS A NAMED PREDICATE AND NOT AN INLINE CHECK ───
 *
 * It guards the advisory word-band line, and the obvious-looking inline condition for that
 * (`verdict === 'violated'`) is a bug this codebase already shipped once: it hid every length
 * warning the moment a band miss stopped producing `violated` (#645). The honest question is not
 * "is this piece blocked" but "does the measurement still describe this text", and those two come
 * apart precisely because a band miss no longer blocks.
 *
 * Answers FALSE for an unrecognised value: a verdict nobody can interpret cannot vouch for a body.
 */
export function guidelineRecordDescribesCurrentBody(verdict: string | null | undefined): boolean {
  if (verdict == null || verdict === 'stale_after_violation') return false
  return (GUIDELINE_VERDICT_VALUES as readonly string[]).includes(verdict)
}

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
  /**
   * The word-band violations on the FINAL body (ENG-385) — the verdict's SECOND input, beside the
   * judge's record it was decided with.
   *
   * The verdict column resolves `violated` on a length breach alone, even when the judge came back
   * clean. For four days this measure was decided on and then thrown away: nine production rows
   * read `violated` over a `final` whose only outcome said `compliant` with zero violations, so the
   * record could not reproduce its own column, ENG-370's reason panel had a block with nothing to
   * render, and every per-rule count under a length block named no rule. A record that cannot
   * explain the verdict beside it is not a record.
   *
   * Absent (not `[]`) on rows written before 2026-08-22 — read it with `?? []`. Deliberately NOT
   * folded into `final.violations`: `final` is the JUDGE's record (`model`, `latencyMs` describe a
   * model call), and a deterministic counter's finding written as the judge's would be the same
   * dishonesty in the other direction.
   */
  lengthViolations: ArticleLengthViolation[]
  judgedAt: string
}

/**
 * ONE plain-English rendering of a word-band breach, shared by every surface that shows or counts
 * it (the ENG-370 attention panel's feed route, the compliance report's per-rule table).
 *
 * Shared so the synthetic rule LINE cannot drift between surfaces: the report groups blocks by this
 * exact string, and a second wording in the panel would show an operator a rule the report has no
 * row for. Numbers come from the stored violation itself — never re-measured at render time, which
 * is how a display ends up describing a different body than the one the verdict judged.
 */
export function describeArticleLengthViolation(
  violation: ArticleLengthViolation,
): { redLine: string; reason: string } {
  if (violation.code === 'article_words_over') {
    return {
      redLine: `Article length: at most ${violation.max} words`,
      reason: `This piece is ${violation.actual} words — ${violation.actual - violation.max} over the cap this publication confirmed.`,
    }
  }
  return {
    redLine: `Article length: at least ${violation.min} words`,
    reason: `This piece is ${violation.actual} words — ${violation.min - violation.actual} short of the minimum this publication confirmed.`,
  }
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
 *
 * ─── WHO CALLS THIS, AND WHO DELIBERATELY DOES NOT (audited 2026-08-22, ENG-392) ───
 *
 * This shipped with ZERO callers, which made `stale_after_violation` a value four surfaces read and
 * nothing could write. Every post-insert writer of `content_outputs.content` was swept; there are
 * four, and only one needs this:
 *
 *   ✅ `content-feed/[id]/edit-text` — the human save, and the landing point for an accepted
 *      selection rewrite (that route returns text and writes nothing itself). CALLS THIS. It is the
 *      only path that replaces the client's prose with different prose.
 *
 *   ❌ `body-images.ts` — the pipeline's in-body image pass, which runs AFTER the insert. Sanctioned
 *      by `gate-body-hash.ts`: `stripPipelineAdditions` excises exactly these images before hashing,
 *      so the binding still holds. Calling this here would void every verdict on every run.
 *
 *   ❌ `compliance/gate.ts` `persistScanContent` — the disclaimer injection. It adds the
 *      `_compliance_disclaimer` SIBLING KEY (`injectDisclaimerBlock`) and never touches the prose,
 *      so `resolveArticleBody` returns the same string and the hash still matches. (That function
 *      has a separate defect on string-shaped content — ENG-393 — which is not this one.)
 *
 *   ⚠ A direct PostgREST PATCH by the run's own publisher. `content_outputs_update_own` grants it
 *      and the column-guard trigger does not cover `content`, so an owner can swap the body with no
 *      route involved — and the same trigger then FORBIDS them clearing the verdict, so a stale one
 *      survives. No app-code fix reaches this; it is precisely what the body HASH is for (KTD13),
 *      and it is the argument for the gate honouring a verdict only while the hash still matches
 *      rather than trusting that every write path was patched.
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
