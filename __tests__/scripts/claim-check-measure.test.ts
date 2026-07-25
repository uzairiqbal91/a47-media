/**
 * ENG-171 U1 — the calibration REPORTING rules.
 *
 * These assert the three rules that stop this measurement lying to us:
 *   R3  a rate below the minimum trial count is REFUSED, not printed;
 *   R3  false-flag and detection are emitted as a PAIR or not at all;
 *   KTD1 a configuration that misses one broken twin is REJECTED however good its throughput.
 *
 * The functions under test are pure — `scripts/lib/claim-check-measure.ts` deliberately imports
 * nothing that touches the network, which is what lets vitest collect them while the harness that
 * makes billed judge calls stays outside the test tree.
 */
import { describe, it, expect } from 'vitest'
import {
  summarizeCalibration,
  formatSummary,
  missRateBound,
  MIN_TRIALS_FOR_RATE,
  type CalibrationTrial,
} from '../../scripts/lib/claim-check-measure'

const CONFIG = 'shipped'

function trial(over: Partial<CalibrationTrial> & Pick<CalibrationTrial, 'itemId' | 'kind' | 'trial' | 'blocked'>): CalibrationTrial {
  return { configName: CONFIG, ...over }
}

/** n good items × t trials each, `blockedCount` of the items blocked on every trial. */
function goodTrials(items: number, t: number, blockedItems: number): CalibrationTrial[] {
  const out: CalibrationTrial[] = []
  for (let i = 0; i < items; i++) {
    for (let k = 1; k <= t; k++) {
      const blocked = i < blockedItems
      out.push(trial({
        itemId: `good-${i}`,
        kind: 'good',
        trial: k,
        blocked,
        verdict: blocked ? 'unsupported' : 'supported',
      }))
    }
  }
  return out
}

/** n broken twins × t trials each, all detected unless `missItems` are let through. */
function brokenTrials(items: number, t: number, missItems = 0, verdict = 'unsupported'): CalibrationTrial[] {
  const out: CalibrationTrial[] = []
  for (let i = 0; i < items; i++) {
    for (let k = 1; k <= t; k++) {
      const blocked = i >= missItems
      out.push(trial({
        itemId: `broken-${i}`,
        kind: 'broken',
        trial: k,
        blocked,
        verdict: blocked ? verdict : 'supported',
      }))
    }
  }
  return out
}

describe('summarizeCalibration — the trial-count floor (R3)', () => {
  it('REFUSES a rate when any item has fewer than the minimum trials', () => {
    const s = summarizeCalibration([...goodTrials(4, 2, 1), ...brokenTrials(4, 3)])
    expect(MIN_TRIALS_FOR_RATE).toBe(3)
    expect(s.falseFlag.reportable).toBe(false)
    expect(s.falseFlag.refusal).toMatch(/below the 3-trial minimum/)
    expect(s.accepted).toBe(false)
  })

  it('reports once every item clears the floor', () => {
    const s = summarizeCalibration([...goodTrials(4, 3, 0), ...brokenTrials(4, 3)])
    expect(s.falseFlag.reportable).toBe(true)
    expect(s.detection.reportable).toBe(true)
    expect(s.accepted).toBe(true)
  })

  it('refuses when a side has no completed judgements at all', () => {
    const s = summarizeCalibration([...goodTrials(4, 3, 0)])
    expect(s.detection.reportable).toBe(false)
    expect(s.detection.refusal).toMatch(/no completed judgements/)
  })

  it('an override of minTrials is honoured, so U1’s n>=4 acceptance is expressible', () => {
    const t = [...goodTrials(4, 3, 0), ...brokenTrials(4, 3)]
    expect(summarizeCalibration(t, { minTrials: 4 }).falseFlag.reportable).toBe(false)
  })
})

describe('summarizeCalibration — the pair rule (R3)', () => {
  it('formatSummary prints NEITHER rate when only one side is reportable', () => {
    const out = formatSummary(summarizeCalibration([...goodTrials(4, 3, 0), ...brokenTrials(2, 1)]))
    expect(out).toMatch(/RATES REFUSED/)
    // A throughput number with no detection number beside it is how a sensitivity cut ships as a win.
    expect(out).not.toMatch(/false flags\s+\d+\/\d+ \(/)
    expect(out).not.toMatch(/^\s+detection\s+\d+\/\d+ \(/m)
  })

  it('formatSummary prints both rates together, with the miss-rate bound stated (R2)', () => {
    const out = formatSummary(summarizeCalibration([...goodTrials(20, 3, 2), ...brokenTrials(20, 3)]))
    expect(out).toMatch(/false flags\s+6\/60 \(10%\)/)
    expect(out).toMatch(/detection\s+60\/60 \(100%\)/)
    expect(out).toMatch(/true miss rate bounded at ≈5% — NOT zero/)
  })

  it('refuses to summarize trials from more than one configuration', () => {
    const mixed = [...goodTrials(4, 3, 0), { ...trial({ itemId: 'g', kind: 'good', trial: 1, blocked: false }), configName: 'other' }]
    expect(() => summarizeCalibration(mixed)).toThrow(/exactly ONE configuration/)
  })
})

describe('summarizeCalibration — KTD1 is a constraint, not a weight', () => {
  it('REJECTS a configuration with a great false-flag rate that missed one broken twin', () => {
    // 0% false flags — the best possible throughput — and one miss. Rejected anyway.
    const s = summarizeCalibration([...goodTrials(20, 3, 0), ...brokenTrials(20, 3, 1)])
    expect(s.falseFlag.hits).toBe(0)
    expect(s.misses).toEqual(['broken-0'])
    expect(s.accepted).toBe(false)
    expect(s.rejection).toMatch(/REJECTED \(KTD1\)/)
  })

  it('names the missed twins so the sweep’s history is auditable, not silently dropped', () => {
    const s = summarizeCalibration([...goodTrials(20, 3, 0), ...brokenTrials(20, 3, 2)])
    expect(s.misses).toEqual(['broken-0', 'broken-1'])
    expect(formatSummary(s)).toContain('broken-0, broken-1')
  })

  it('a single miss on ONE trial out of three still rejects — "usually caught" is not the constraint', () => {
    const broken = brokenTrials(20, 3)
    const one = broken.find((t) => t.itemId === 'broken-7' && t.trial === 2)!
    one.blocked = false
    one.verdict = 'supported'
    const s = summarizeCalibration([...goodTrials(20, 3, 0), ...broken])
    expect(s.misses).toEqual(['broken-7'])
    expect(s.accepted).toBe(false)
  })

  it('rejects on the target when detection is intact but false flags are too high', () => {
    const s = summarizeCalibration([...goodTrials(20, 3, 10), ...brokenTrials(20, 3)])
    expect(s.misses).toEqual([])
    expect(s.accepted).toBe(false)
    expect(s.rejection).toMatch(/false flags 50% — does not clear the 15% target/)
  })

  it('accepts only strictly below the target', () => {
    // 3/20 items blocked = exactly 15% — NOT below it.
    expect(summarizeCalibration([...goodTrials(20, 3, 3), ...brokenTrials(20, 3)]).accepted).toBe(false)
    expect(summarizeCalibration([...goodTrials(20, 3, 2), ...brokenTrials(20, 3)]).accepted).toBe(true)
  })
})

describe('summarizeCalibration — outages, non-determinism, and lever 2', () => {
  it('EXCLUDES a judge outage from the rate rather than counting it as a block', () => {
    const good = goodTrials(20, 3, 0)
    good[0].blocked = null
    good[0].note = 'judge outage'
    const s = summarizeCalibration([...good, ...brokenTrials(20, 3)])
    expect(s.falseFlag.excluded).toBe(1)
    expect(s.falseFlag.n).toBe(59)
    expect(s.falseFlag.hits).toBe(0)
    // The item still has 2 completed trials, below the 3-trial floor → the rate is refused.
    expect(s.falseFlag.reportable).toBe(false)
  })

  it('surfaces items whose verdict FLIPPED across identical trials', () => {
    const good = goodTrials(20, 3, 0)
    good.find((t) => t.itemId === 'good-4' && t.trial === 2)!.blocked = true
    const s = summarizeCalibration([...good, ...brokenTrials(20, 3)])
    expect(s.flippingItems).toEqual(['good-4'])
    // A flipping item is not a HARD residual — it is not blocked on every trial.
    expect(s.alwaysBlockedGood).not.toContain('good-4')
  })

  it('separates the hard residual from the flaky tail', () => {
    const s = summarizeCalibration([...goodTrials(20, 3, 3), ...brokenTrials(20, 3)])
    expect(s.alwaysBlockedGood).toEqual(['good-0', 'good-1', 'good-2'])
    expect(s.flippingItems).toEqual([])
  })

  it('CLOSES lever 2 when any broken twin lands on `unclear`', () => {
    const s = summarizeCalibration([
      ...goodTrials(20, 3, 0),
      ...brokenTrials(20, 3, 0, 'unclear'),
    ])
    expect(s.brokenEverUnclear).toBe(true)
    expect(formatSummary(s)).toContain('lever 2 is CLOSED')
  })

  it('reports no `unclear` landing when broken twins all resolve to unsupported', () => {
    const s = summarizeCalibration([...goodTrials(20, 3, 0), ...brokenTrials(20, 3)])
    expect(s.brokenEverUnclear).toBe(false)
    expect(formatSummary(s)).toContain('none observed')
  })
})

describe('missRateBound — R2’s honesty clause', () => {
  it('bounds the true miss rate near 5% at ~60 judgements, not at zero', () => {
    expect(missRateBound(60)).toBeCloseTo(0.05, 3)
  })
  it('is 100% with no observations', () => {
    expect(missRateBound(0)).toBe(1)
  })
})
