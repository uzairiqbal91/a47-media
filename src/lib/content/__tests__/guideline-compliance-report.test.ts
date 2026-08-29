/**
 * §15 U10 — the figures the week-three trigger is evaluated from.
 *
 * The assertions that matter here are all about the DENOMINATOR. This repo has published a rate
 * counting non-events three times — a skip as a pass, an error as a success, an outage as a block —
 * and every one flattered the hypothesis. So the block rate is over `compliant + violated` and
 * nothing else, and the excluded outcomes are checked to be REPORTED rather than dropped.
 *
 * The subtlest of them: a total judge outage drives the block rate to ZERO, and "0% blocked" is
 * exactly what a perfectly-behaved fleet also reports. That case has its own test.
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  buildGuidelineReport,
  isRuleMuteConfigured,
  loadMutedGuidelineRules,
  type GuidelineReportRow,
} from '@/lib/content/guideline-compliance-report'
import type { GuidelineCheckRecord } from '@/lib/content/guideline-verdict'
import type { RedLineCheckRecord, RedLineViolation } from '@/lib/content/red-line-check'

const WS = 'ws-1'

function judged(over: Partial<RedLineCheckRecord> = {}): RedLineCheckRecord {
  return {
    outcome: 'compliant',
    redLineCount: 2,
    categoriesChecked: ['red_lines'],
    violations: [],
    model: 'm',
    latencyMs: 1,
    checkedAt: '2026-08-17T00:00:00.000Z',
    ...over,
  }
}

function record(over: Partial<GuidelineCheckRecord> = {}): GuidelineCheckRecord {
  return {
    final: judged(),
    preRepair: null,
    repair: null,
    unenforcedCountable: [],
    lengthViolations: [],
    judgedAt: '2026-08-17T00:00:00.000Z',
    ...over,
  }
}

function row(
  verdict: GuidelineReportRow['guideline_verdict'],
  check: GuidelineCheckRecord | null = record(),
  workspaceId: string | null = WS,
): GuidelineReportRow {
  return {
    id: `co-${Math.round(check?.judgedAt.length ?? 0)}-${verdict}-${Math.random().toString(36).slice(2)}`,
    client_workspace_id: workspaceId,
    created_at: '2026-08-17T00:00:00.000Z',
    guideline_verdict: verdict,
    guideline_check: check,
  }
}

function violation(rule: string): RedLineViolation {
  return { redLine: rule, reason: 'because', category: 'red_lines' }
}

afterEach(() => {
  delete process.env.GUIDELINE_RULE_MUTE_THRESHOLD
  delete process.env.GUIDELINE_REARMED_RULES
})

describe('the denominator is compliant + violated, and nothing else', () => {
  it('excludes judge_failed and not_applicable from the rate — but REPORTS both', () => {
    const report = buildGuidelineReport([
      row('compliant'),
      row('compliant'),
      row('violated', record({ final: judged({ outcome: 'violated', violations: [violation('R1')] }) })),
      row('judge_failed'),
      row('not_applicable'),
    ])[0]

    expect(report.measured).toBe(3)
    expect(report.blockRate).toBeCloseTo(1 / 3)
    expect(report.judgeFailed).toBe(1)
    expect(report.notApplicable).toBe(1)
    expect(report.judgeFailedShare).toBeCloseTo(1 / 5)
  })

  it('a workspace with no strict rules reports NO rate, never 0% and never 100% compliant', () => {
    const report = buildGuidelineReport([row('not_applicable'), row('not_applicable')])[0]
    expect(report.blockRate).toBeNull()
    expect(report.measured).toBe(0)
    expect(report.notApplicable).toBe(2)
  })

  it('A TOTAL JUDGE OUTAGE is visible — the block rate alone reads as success', () => {
    // Every piece judge_failed → nothing blocked → blockRate is null (nothing measured) and the
    // judge-failure share is 100%. Reporting only the block rate here would say "no blocks", which
    // is what a flawless fleet also says. The success criterion is "under 2% judge_failed".
    const report = buildGuidelineReport([row('judge_failed'), row('judge_failed'), row('judge_failed')])[0]
    expect(report.blockRate).toBeNull()
    expect(report.judgeFailedShare).toBe(1)
  })

  it('the GATE-DISABLED share is its own figure — a flag-off fleet is not a clean fleet', () => {
    const report = buildGuidelineReport([row(null, null), row(null, null), row('compliant')])[0]
    expect(report.gateDisabled).toBe(2)
    expect(report.gateDisabledShare).toBeCloseTo(2 / 3)
    expect(report.measured).toBe(1)
  })

  it('stale_after_violation counts as a block — it still refuses at publish', () => {
    const report = buildGuidelineReport([
      row('stale_after_violation', record({ final: judged({ outcome: 'violated', violations: [violation('R1')] }) })),
      row('compliant'),
    ])[0]
    expect(report.violated).toBe(1)
    expect(report.blockRate).toBeCloseTo(0.5)
  })
})

describe('per-rule and per-workspace grouping (R16)', () => {
  it('groups by rule and by workspace, most-blocking first', () => {
    const withRule = (rule: string, ws: string) =>
      row('violated', record({ final: judged({ outcome: 'violated', violations: [violation(rule)] }) }), ws)

    const reports = buildGuidelineReport([
      withRule('never say game-changer', 'ws-a'),
      withRule('never say game-changer', 'ws-a'),
      withRule('never name a minor', 'ws-a'),
      withRule('never name a minor', 'ws-b'),
    ])

    expect(reports.map((r) => r.workspaceId)).toEqual(['ws-a', 'ws-b'])
    expect(reports[0].rules[0]).toMatchObject({ rule: 'never say game-changer', blocked: 2 })
    expect(reports[0].rules[1]).toMatchObject({ rule: 'never name a minor', blocked: 1 })
    expect(reports[1].rules).toHaveLength(1)
  })

  it('counts a piece with TWO broken rules once against each', () => {
    const report = buildGuidelineReport([
      row('violated', record({
        final: judged({ outcome: 'violated', violations: [violation('R1'), violation('R2')] }),
      })),
    ])[0]
    expect(report.violated).toBe(1)
    expect(report.rules.map((r) => r.blocked)).toEqual([1, 1])
  })

  it('distinguishes a repaired-then-compliant piece from a never-violated one', () => {
    // The pre-repair verdict is what makes them distinguishable (KTD10). Without it, a repair that
    // worked is indistinguishable from a piece that never had a problem.
    const report = buildGuidelineReport([
      row('compliant'),
      row('compliant', record({ preRepair: judged({ outcome: 'violated', violations: [violation('R1')] }) })),
    ])[0]
    expect(report.compliant).toBe(2)
    expect(report.repairedToCompliant).toBe(1)
  })

  it('reports a TRUNCATED repair separately — infrastructure, not compliance', () => {
    const report = buildGuidelineReport([
      row('violated', record({
        final: judged({ outcome: 'violated', violations: [violation('R1')] }),
        repair: { attempted: true, accepted: false, outcome: 'truncated', mismatches: [], refusedCandidate: null },
      })),
    ])[0]
    expect(report.repairTruncated).toBe(1)
  })

  it('names the countable limits nothing enforces (R2)', () => {
    const report = buildGuidelineReport([
      row('compliant', record({ unenforcedCountable: ['Never exceed 280 characters.'] })),
      row('compliant', record({ unenforcedCountable: ['Never exceed 280 characters.'] })),
    ])[0]
    expect(report.unenforcedCountable).toEqual(['Never exceed 280 characters.'])
  })
})

describe('the word band is measured, and kept OUT of the block rate (ENG-327, warn decision)', () => {
  const over = (actual: number, max: number) =>
    record({ lengthViolations: [{ code: 'article_words_over' as const, actual, max }] })
  const under = (actual: number, min: number) =>
    record({ lengthViolations: [{ code: 'article_words_under' as const, actual, min }] })

  it('a piece over the cap with a clean judge verdict is COMPLIANT and flagged, not blocked', () => {
    // The live symptom this kills: MENA Fintech read 75% blocked on three pieces the judge had
    // passed `compliant`. The pieces were genuinely long; the rate was describing the wrong thing.
    const report = buildGuidelineReport([row('compliant', over(749, 400)), row('compliant', over(420, 400))])[0]
    expect(report.violated).toBe(0)
    expect(report.blockRate).toBe(0)
    expect(report.lengthFlagged).toBe(2)
    expect(report.lengthOver).toBe(2)
    expect(report.worstOverBy).toBe(349)
  })

  it('a length miss never appears in the per-rule BLOCK table — it blocks nothing', () => {
    const report = buildGuidelineReport([row('compliant', over(749, 400))])[0]
    expect(report.rules).toEqual([])
  })

  it('over and under are counted apart — they call for opposite corrections', () => {
    const report = buildGuidelineReport([
      row('compliant', over(900, 800)),
      row('compliant', under(400, 600)),
    ])[0]
    expect(report.lengthOver).toBe(1)
    expect(report.lengthUnder).toBe(1)
    expect(report.worstOverBy).toBe(100)
    expect(report.worstUnderBy).toBe(200)
  })

  it('reports NULL, not 0, for a miss that never happened', () => {
    const report = buildGuidelineReport([row('compliant', over(900, 800))])[0]
    expect(report.worstOverBy).toBe(100)
    // "no piece ran short" and "the worst shortfall was 0 words" are different facts.
    expect(report.worstUnderBy).toBeNull()
  })

  it('counts the band miss on a piece that is ALSO prose-blocked, without double-counting the block', () => {
    // The two findings are independent: this piece is refused for its prose and separately runs
    // long. Counting only blocked rows, or only clean ones, would lose one of them.
    const report = buildGuidelineReport([
      row('violated', record({
        final: judged({ outcome: 'violated', violations: [violation('R1')] }),
        lengthViolations: [{ code: 'article_words_over', actual: 900, max: 800 }],
      })),
    ])[0]
    expect(report.violated).toBe(1)
    expect(report.rules.map((r) => r.rule)).toEqual(['R1'])
    expect(report.lengthFlagged).toBe(1)
  })

  it('a pre-2026-08-22 record without the stored measure contributes no length count', () => {
    const legacy = record()
    delete (legacy as { lengthViolations?: unknown }).lengthViolations
    const report = buildGuidelineReport([row('compliant', legacy)])[0]
    expect(report.lengthFlagged).toBe(0)
    expect(report.worstOverBy).toBeNull()
  })
})

describe('the operator disposition turns a rate into a diagnosis (U7 → U10)', () => {
  it('counts each disposition, per workspace', () => {
    const report = buildGuidelineReport(
      [row('violated', record({ final: judged({ outcome: 'violated', violations: [violation('R1')] }) }))],
      [
        { workspaceId: WS, disposition: 'judge_was_wrong' },
        { workspaceId: WS, disposition: 'judge_was_wrong' },
        { workspaceId: WS, disposition: 'rule_is_wrong' },
        { workspaceId: 'other', disposition: 'judge_was_right' },
      ],
    )[0]
    expect(report.clearances).toBe(3)
    expect(report.dispositions).toEqual({ judge_was_right: 0, judge_was_wrong: 2, rule_is_wrong: 1 })
  })

  it('reports zeroes when nobody cleared anything — an absence, not an omission', () => {
    const report = buildGuidelineReport([row('compliant')])[0]
    expect(report.clearances).toBe(0)
    expect(report.dispositions).toEqual({ judge_was_right: 0, judge_was_wrong: 0, rule_is_wrong: 0 })
  })
})

describe('auto-mute (R21, KTD16)', () => {
  const blocking = (rule: string, n: number) =>
    Array.from({ length: n }, () =>
      row('violated', record({ final: judged({ outcome: 'violated', violations: [violation(rule)] }) })))

  it('mutes a rule past the threshold, and REPORTS it as muted beside its own rate', () => {
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    const report = buildGuidelineReport([...blocking('R1', 12), row('compliant')])[0]
    const rule = report.rules.find((r) => r.rule === 'R1')!
    // Not silent: the rate is right there beside the flag, which is containment #2.
    expect(rule.muted).toBe(true)
    expect(rule.blockRate).toBeCloseTo(12 / 13)
    expect(rule.blocked).toBe(12)
  })

  it('will NOT mute on a handful of pieces, however high the rate', () => {
    // A one-of-one workspace hits 100% on a single article. That is not evidence of anything.
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    const report = buildGuidelineReport(blocking('R1', 3))[0]
    expect(report.rules[0].muted).toBe(false)
    expect(report.rules[0].blockRate).toBe(1)
  })

  it('mutes NOTHING while the threshold is unconfigured — the state this ships in', () => {
    // The plan leaves the number to the week-three measurement, and a guessed threshold would mute
    // rules on no evidence. The default is high enough that nothing reaches it by accident.
    expect(isRuleMuteConfigured()).toBe(false)
    const report = buildGuidelineReport(blocking('R1', 50))[0]
    expect(report.rules[0].muted).toBe(false)
  })

  it('a HUMAN re-arm outranks the rate — and the rate falling does NOT un-mute', () => {
    // Containment #3: nothing here un-mutes a rule whose rate later falls. Only this list does.
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    process.env.GUIDELINE_REARMED_RULES = 'R1'
    const report = buildGuidelineReport(blocking('R1', 20))[0]
    expect(report.rules[0].muted).toBe(false)
  })

  it('a muted rule is still COUNTED — the warning is recorded, not lost', () => {
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    const report = buildGuidelineReport(blocking('R1', 12))[0]
    expect(report.rules[0].blocked).toBe(12)
    expect(report.violated).toBe(12)
  })
})

describe('loadMutedGuidelineRules fails toward BLOCKING', () => {
  const neverCalled = { from: () => { throw new Error('should not query') } } as never

  it('does not query at all while the threshold is unconfigured', async () => {
    await expect(loadMutedGuidelineRules(neverCalled, WS)).resolves.toEqual(new Set())
  })

  it('does not query for a workspace-less piece', async () => {
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    await expect(loadMutedGuidelineRules(neverCalled, null)).resolves.toEqual(new Set())
  })

  it('returns an EMPTY set when the read fails — every rule keeps blocking', async () => {
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    const broken = {
      from: () => ({
        select: () => ({ eq: () => ({ gte: async () => ({ data: null, error: { message: 'down' } }) }) }),
      }),
    } as never
    await expect(loadMutedGuidelineRules(broken, WS)).resolves.toEqual(new Set())
  })

  it('returns the muted rules when the read succeeds', async () => {
    process.env.GUIDELINE_RULE_MUTE_THRESHOLD = '0.5'
    const rows = Array.from({ length: 12 }, () =>
      row('violated', record({ final: judged({ outcome: 'violated', violations: [violation('R1')] }) })))
    const ok = {
      from: () => ({ select: () => ({ eq: () => ({ gte: async () => ({ data: rows, error: null }) }) }) }),
    } as never
    await expect(loadMutedGuidelineRules(ok, WS)).resolves.toEqual(new Set(['R1']))
  })
})

/**
 * ENG-372 — an unjudged piece says WHY it was unjudged.
 *
 * `gateDisabled` counted every NULL verdict and its comment called them "almost always because
 * KTD6's flag was off". That inference was wrong at scale: ENG-368 spent a three-table join
 * discovering 135 of them were free-form text runs the FORMAT check declined, on requests described
 * as "Blog post about Reid Hoffman…" — articles by any reading. The reason is now on the row.
 */
describe('ENG-372 — the skip reason behind an unjudged piece', () => {
  function skipped(reason: GuidelineReportRow['guideline_skip_reason']): GuidelineReportRow {
    return { ...row(null, null), guideline_skip_reason: reason }
  }

  it('reports each recorded reason separately instead of one flag-was-off bucket', () => {
    const [ws] = buildGuidelineReport([
      skipped('not_article_format'),
      skipped('not_article_format'),
      skipped('body_unresolved'),
      skipped('enforcement_disabled'),
    ])

    expect(ws.skipReasons).toEqual({
      notArticleFormat: 2,
      bodyUnresolved: 1,
      enforcementDisabled: 1,
      unrecorded: 0,
    })
  })

  it('keeps the four reasons summing to gateDisabled, so neither can drift', () => {
    const [ws] = buildGuidelineReport([
      skipped('not_article_format'),
      skipped('enforcement_disabled'),
      row(null, null), // pre-column row: no reason recorded
      row('compliant'),
    ])

    const s = ws.skipReasons
    expect(s.notArticleFormat + s.bodyUnresolved + s.enforcementDisabled + s.unrecorded)
      .toBe(ws.gateDisabled)
    // The judged row is not a skip.
    expect(ws.gateDisabled).toBe(3)
  })

  it('reports a pre-column row as UNRECORDED rather than guessing a cause', () => {
    // Rows created before 2026-08-23 are deliberately not backfilled: inferring per-row history
    // from data that cannot distinguish the four causes is the defect this column exists to end.
    // Counting them as `enforcement_disabled` would recreate exactly the wrong inference.
    const [ws] = buildGuidelineReport([row(null, null), row(null, null)])

    expect(ws.skipReasons.unrecorded).toBe(2)
    expect(ws.skipReasons.enforcementDisabled).toBe(0)
  })

  it('never records a reason for a piece that WAS judged — the two are complementary', () => {
    const [ws] = buildGuidelineReport([row('compliant'), row('violated')])

    expect(ws.gateDisabled).toBe(0)
    expect(ws.skipReasons).toEqual({
      notArticleFormat: 0,
      bodyUnresolved: 0,
      enforcementDisabled: 0,
      unrecorded: 0,
    })
  })

  it('leaves the block rate untouched — a skip is not a pass and not a block', () => {
    const withSkips = buildGuidelineReport([
      row('compliant'), row('violated'), skipped('not_article_format'), skipped('body_unresolved'),
    ])[0]
    const withoutSkips = buildGuidelineReport([row('compliant'), row('violated')])[0]

    expect(withSkips.blockRate).toBe(withoutSkips.blockRate)
    expect(withSkips.measured).toBe(withoutSkips.measured)
  })
})
