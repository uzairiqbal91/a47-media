import { describe, expect, it } from 'vitest'

import { countThinRun, THIN_RUN_BEFORE_WARNING } from '../today-copy'
import type { TodayHistoryEntry } from '@/lib/editorial/today-view'

/**
 * ENG-559 — noticing that a thin day is the third one.
 *
 * The morning run already explains WHY a day was thin, in the model's own words, and the card shows
 * that sentence. What no single run can see is that the same thing happened yesterday: each morning
 * is judged alone, so a workspace whose feeds do not serve its beat is told "a quiet day" every day
 * and each statement is true. This counts the run so the card can stop repeating it.
 */
describe('countThinRun', () => {
  const day = (thinDay: boolean, planDate = '2026-09-07'): TodayHistoryEntry => ({
    planDate,
    status: thinDay ? 'empty' : 'completed',
    confirmationKind: null,
    confirmedByName: null,
    pieces: thinDay ? 0 : 3,
    thinDay,
  })

  it('counts nothing when the most recent day produced something', () => {
    expect(countThinRun([day(false), day(true), day(true), day(true)])).toBe(0)
  })

  it('counts the run from the newest end', () => {
    expect(countThinRun([day(true), day(true), day(false), day(true)])).toBe(2)
  })

  it('STOPS at the first day that produced something — an old run is not a live problem', () => {
    // Shahroz's real shape if its feeds were fixed today: two thin days, then a good one, then the
    // history behind it. The count must be about now, not about the worst week on record.
    expect(countThinRun([day(false), day(true), day(true), day(true), day(true)])).toBe(0)
  })

  it('is zero for an empty history, so a brand-new routine warns about nothing', () => {
    expect(countThinRun([])).toBe(0)
  })

  it('counts every day when they are all thin', () => {
    expect(countThinRun([day(true), day(true), day(true)])).toBe(3)
  })

  it('reaches the warning threshold at three, not two', () => {
    // Two is a coincidence; three is a pattern. A day with nothing worth posting is a real
    // editorial outcome the playbook defends, and warning on the second would undercut it.
    expect(countThinRun([day(true), day(true)])).toBeLessThan(THIN_RUN_BEFORE_WARNING)
    expect(countThinRun([day(true), day(true), day(true)])).toBeGreaterThanOrEqual(
      THIN_RUN_BEFORE_WARNING,
    )
  })
})
