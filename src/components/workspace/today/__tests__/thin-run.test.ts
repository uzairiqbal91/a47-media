import { describe, expect, it } from 'vitest'

import { countThinRun, THIN_RUN_BEFORE_WARNING } from '../today-copy'
import type { TodayHistoryEntry } from '@/lib/editorial/today-view'

/**
 * ENG-559 — noticing that a thin day is the third one IN A ROW.
 *
 * The morning run already explains WHY a day was thin, in the model's own words, and the card shows
 * that sentence. What no single run can see is that it said the same thing yesterday.
 *
 * ⚠ The first version counted consecutive ROWS and ignored `planDate` entirely. History rows are
 * the newest seven PLANS, not the newest seven days — a paused routine writes none, and a cron
 * outage or a weekend leaves a hole — so a workspace with three thin days that was then paused a
 * month ago read "3 days running with nothing to post" forever. Every fixture shared one date, so
 * the tests could not see it.
 */
const TODAY = '2026-09-07'

const day = (planDate: string, thinDay: boolean): TodayHistoryEntry => ({
  planDate,
  status: thinDay ? 'empty' : 'completed',
  confirmationKind: null,
  confirmedByName: null,
  pieces: thinDay ? 0 : 3,
  thinDay,
  thinReason: thinDay ? 'nothing_worth_posting' : null,
})

describe('countThinRun', () => {
  it('counts consecutive thin DAYS ending today', () => {
    expect(
      countThinRun(
        [day('2026-09-07', true), day('2026-09-06', true), day('2026-09-05', true)],
        TODAY,
      ),
    ).toBe(3)
  })

  it('counts nothing when today produced something', () => {
    expect(
      countThinRun([day('2026-09-07', false), day('2026-09-06', true)], TODAY),
    ).toBe(0)
  })

  it('STOPS at the first day that produced something', () => {
    expect(
      countThinRun(
        [day('2026-09-07', true), day('2026-09-06', false), day('2026-09-05', true)],
        TODAY,
      ),
    ).toBe(1)
  })

  it('STOPS AT A GAP — a paused month is not a three-day run', () => {
    // The defect this test exists for. Three thin days, then the routine was paused: rows are
    // consecutive, days are not, and the old count warned forever about a stale run.
    expect(
      countThinRun(
        [day('2026-08-10', true), day('2026-08-09', true), day('2026-08-08', true)],
        TODAY,
      ),
    ).toBe(0)
  })

  it('stops at a weekend or an outage that split two thin days', () => {
    expect(
      countThinRun(
        [day('2026-09-07', true), day('2026-09-05', true), day('2026-09-04', true)],
        TODAY,
      ),
    ).toBe(1)
  })

  it('is zero for an empty history, so a brand-new routine warns about nothing', () => {
    expect(countThinRun([], TODAY)).toBe(0)
  })

  it('reaches the threshold at three, not two', () => {
    // Two is a coincidence; three is a pattern. A thin day is a real editorial outcome the playbook
    // defends, and warning on the second would undercut it.
    expect(
      countThinRun([day('2026-09-07', true), day('2026-09-06', true)], TODAY),
    ).toBeLessThan(THIN_RUN_BEFORE_WARNING)
    expect(
      countThinRun(
        [day('2026-09-07', true), day('2026-09-06', true), day('2026-09-05', true)],
        TODAY,
      ),
    ).toBeGreaterThanOrEqual(THIN_RUN_BEFORE_WARNING)
  })

  it('crosses a month boundary correctly', () => {
    expect(
      countThinRun(
        [day('2026-09-01', true), day('2026-08-31', true), day('2026-08-30', true)],
        '2026-09-01',
      ),
    ).toBe(3)
  })
})
