/**
 * §15 U4 — judge, repair once, re-judge, and decide what ships. The whole decision, in one place.
 *
 * ─── WHY THIS IS A MODULE AND NOT A BLOCK INSIDE `pipeline.ts` ───
 *
 * `generateContentForRun` needs a run row, a storyboard artifact, a lens version, a format spec and
 * an OpenRouter response before it reaches this point, so a test that drove it end-to-end would be
 * asserting its own mocks. The existing §15 predecessor had NO test proving the pipeline called it
 * at all, and its structural sibling could only check where a call expression sat in the file.
 *
 * Pulling the decision out makes every branch reachable: the judge and the repair are injected, so
 * "violated, repaired, still violated" and "violated, repair changed a figure, original kept" are
 * ordinary unit tests rather than facts nobody can check. The pipeline keeps the seam POSITION —
 * which is the one thing only a structural test can see (KTD12) — and this keeps the logic.
 *
 * ─── THE CONTRACT ───
 *
 * NEVER THROWS, and NEVER RETURNS "discard". Both injected dependencies have never-throws
 * contracts of their own; this is the third belt. Whatever happens, the caller ends up with a body
 * to save — the original if nothing better survived — because R11 is the single non-negotiable
 * rule on this path and the shape that broke it before was a gate with no repair path.
 */

import {
  validateArticleLength,
  type ArticleLengthBand,
  type ArticleLengthViolation,
} from './article-requirements'
import { checkGuidelineCompliance, type RedLineCheckRecord } from './red-line-check'
import { repairGuidelineViolations } from './guideline-repair'
import {
  MAX_REFUSED_CANDIDATE_CHARS,
  type GuidelineCheckRecord,
  type GuidelineRepairRecord,
  type GuidelineVerdict,
} from './guideline-verdict'
import type { StrictGuidelineRules } from './writer-prompt-signals'

export interface GuidelineCheckPassResult {
  /** What the publish gate will read. */
  verdict: GuidelineVerdict
  /** The diagnostic record, stored beside the verdict. */
  record: GuidelineCheckRecord
  /** The body that ships: the repaired one when it was accepted, the original otherwise. */
  body: string
  /** True when `body` is not the body that came in. */
  bodyChanged: boolean
  /** Deterministic length violations on the FINAL body, for the operator notice. */
  lengthViolations: ArticleLengthViolation[]
}

export interface GuidelineCheckPassDeps {
  judge?: typeof checkGuidelineCompliance
  repair?: typeof repairGuidelineViolations
  /**
   * Rules that have MUTED themselves (R21, KTD16) — a violation of one is recorded as a warning
   * instead of blocking.
   *
   * The named risk is a genuinely important red line that the writer genuinely violates often
   * muting itself, so muting is contained three ways: a muted rule DOWNGRADES to a recorded warning
   * rather than going silent, it is reported as muted beside its own rate on the counts surface,
   * and re-arming requires a human. This is the first of the three.
   *
   * A verdict whose violations are ALL muted resolves `compliant`, and `record.final.violations`
   * still names every one of them — the record and the counts surface keep the warning; what it
   * loses is the refusal. Not `not_applicable`: the client HAS strict rules and the judge read them.
   */
  mutedRules?: ReadonlySet<string>
  /**
   * A last veto on the repaired body, run by the CALLER because only it can see the whole payload.
   *
   * Returns a rejection reason, or null to accept. The pipeline uses it to refuse a repair that
   * minted a Sources block anywhere in the structured payload — which must be a recorded REFUSAL
   * here, not the throw the post-seam assertion would otherwise raise. A throw at that point
   * discards a perfectly publishable original.
   */
  vetoRepairedBody?: (body: string) => string | null
  now?: () => Date
}

/**
 * A length violation refuses at publish exactly as a prose violation does.
 *
 * It is a rule the client stated in their own guideline; honouring one kind while publishing the
 * other is the inconsistency this work exists to end. So a `not_applicable` prose verdict on an
 * over-length body resolves `violated` — the client HAS a strict rule, it is just a countable one
 * that never reaches the judge (R1, R2).
 */
function verdictFrom(
  judged: RedLineCheckRecord,
  lengthViolations: readonly ArticleLengthViolation[],
  mutedRules: ReadonlySet<string>,
): GuidelineVerdict {
  if (lengthViolations.length > 0) return 'violated'
  if (judged.outcome !== 'violated') return judged.outcome
  // R21 — a violation of a MUTED rule does not block. It is still in `final.violations`, so the
  // record and the counts surface both keep it; what it loses is the refusal.
  const blocking = judged.violations.filter((v) => !mutedRules.has(v.redLine))
  return blocking.length > 0 ? 'violated' : 'compliant'
}

/**
 * The verdict the STORED record implies — the census predicate for ENG-385's invariant, that a
 * row's column can always be reproduced from the row's own record.
 *
 * `lengthViolations` is read with `?? []` because rows written before 2026-08-22 never stored the
 * measure; on those, this returns what the record can SUPPORT, which is exactly how the nine
 * decoupled rows were found. Muted rules default to none: muting is unarmed in production
 * (`GUIDELINE_RULE_MUTE_THRESHOLD` unset), and a census that guessed a mute set would report
 * agreement it cannot know.
 */
export function verdictImpliedByRecord(
  record: Pick<GuidelineCheckRecord, 'final'> & { lengthViolations?: ArticleLengthViolation[] },
  mutedRules: ReadonlySet<string> = new Set(),
): GuidelineVerdict {
  return verdictFrom(record.final, record.lengthViolations ?? [], mutedRules)
}

export async function runGuidelineCheckPass(args: {
  body: string
  rules: StrictGuidelineRules
  articleBand: ArticleLengthBand | null
  protectedTopic: string
  maxTokens: number
  deps?: GuidelineCheckPassDeps
}): Promise<GuidelineCheckPassResult> {
  const judge = args.deps?.judge ?? checkGuidelineCompliance
  const repair = args.deps?.repair ?? repairGuidelineViolations
  const now = args.deps?.now ?? (() => new Date())
  const muted = args.deps?.mutedRules ?? new Set<string>()
  /** Violations still worth repairing. A muted rule is not repaired — it no longer blocks. */
  const blockingViolations = (record: RedLineCheckRecord) =>
    record.violations.filter((v) => !muted.has(v.redLine))

  const firstVerdict = await judge({ body: args.body, rules: args.rules })
  // Article length is DETERMINISTIC and lives outside the judge (R1, KTD9): a language model counts
  // words unreliably and expensively, and this counts.
  const firstLength = validateArticleLength(args.body, args.articleBand)

  const base = {
    preRepair: null as RedLineCheckRecord | null,
    repair: null as GuidelineRepairRecord | null,
  }

  if (blockingViolations(firstVerdict).length === 0 && firstLength.length === 0) {
    return {
      verdict: verdictFrom(firstVerdict, firstLength, muted),
      record: {
        final: firstVerdict,
        ...base,
        unenforcedCountable: args.rules.countable,
        // ENG-385 — the verdict's second input, stored on EVERY branch. The three record literals
        // in this function mirror their branch's `lengthViolations` result field exactly: the
        // column was decided on that value, and a record missing it cannot reproduce the column.
        lengthViolations: firstLength,
        judgedAt: now().toISOString(),
      },
      body: args.body,
      bodyChanged: false,
      lengthViolations: firstLength,
    }
  }

  const attempt = await repair({
    body: args.body,
    violations: blockingViolations(firstVerdict),
    lengthViolations: firstLength,
    protectedTopic: args.protectedTopic,
    maxTokens: args.maxTokens,
  })

  let repairRecord: GuidelineRepairRecord = {
    attempted: true,
    accepted: attempt.outcome === 'accepted',
    outcome: attempt.outcome,
    mismatches: attempt.mismatches,
    // KTD11 — the refused TEXT, not just a reason code.
    refusedCandidate: attempt.refusedCandidate
      ? attempt.refusedCandidate.slice(0, MAX_REFUSED_CANDIDATE_CHARS)
      : null,
  }

  const veto = attempt.outcome === 'accepted' && attempt.body
    ? (args.deps?.vetoRepairedBody?.(attempt.body) ?? null)
    : null
  if (veto !== null && attempt.body) {
    repairRecord = {
      ...repairRecord,
      accepted: false,
      outcome: 'fidelity_refused',
      mismatches: [...attempt.mismatches, { arm: 'sources-block', detail: veto }],
      refusedCandidate: attempt.body.slice(0, MAX_REFUSED_CANDIDATE_CHARS),
    }
  }

  // EVERY non-accepted outcome keeps the ORIGINAL body and its ORIGINAL verdict. The piece is saved
  // either way; that is R11, and it is why this returns a body rather than a decision to discard.
  if (!repairRecord.accepted || !attempt.body) {
    return {
      verdict: verdictFrom(firstVerdict, firstLength, muted),
      record: {
        final: firstVerdict,
        preRepair: null,
        repair: repairRecord,
        unenforcedCountable: args.rules.countable,
        lengthViolations: firstLength,
        judgedAt: now().toISOString(),
      },
      body: args.body,
      bodyChanged: false,
      lengthViolations: firstLength,
    }
  }

  // KTD10 — BOTH verdicts are kept and the pre-repair one is NEVER overwritten. Judge verdicts are
  // not deterministic at temperature 0, so a piece can flip on noise alone; keeping both makes a
  // noise flip visible instead of laundering it into a pass. The publish gate reads the final one.
  const finalVerdict = await judge({ body: attempt.body, rules: args.rules })
  const finalLength = validateArticleLength(attempt.body, args.articleBand)

  return {
    verdict: verdictFrom(finalVerdict, finalLength, muted),
    record: {
      final: finalVerdict,
      preRepair: firstVerdict,
      repair: repairRecord,
      unenforcedCountable: args.rules.countable,
      // The FINAL body's count, never the original's — the repaired text is what ships and what
      // the verdict was decided on.
      lengthViolations: finalLength,
      judgedAt: now().toISOString(),
    },
    body: attempt.body,
    bodyChanged: true,
    lengthViolations: finalLength,
  }
}
