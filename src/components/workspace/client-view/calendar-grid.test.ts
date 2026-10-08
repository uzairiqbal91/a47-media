import { describe, expect, it } from 'vitest'

import {
  addDays,
  dayKey,
  groupByDay,
  monthGrid,
  monthLabel,
  parseDayKey,
  parseView,
  rangeFor,
  shiftAnchor,
  slotLabel,
  startOfWeek,
  timeLabel,
  weekDays,
  weekLabel,
} from './calendar-grid'

// Local dates throughout: the helpers work in the viewer's zone, so the tests build local dates too.
const d = (y: number, m: number, day: number, h = 0, min = 0) => new Date(y, m - 1, day, h, min)

describe('calendar-grid', () => {
  it('starts weeks on Monday', () => {
    expect(dayKey(startOfWeek(d(2026, 10, 7)))).toBe('2026-10-05') // Wednesday → Monday
    expect(dayKey(startOfWeek(d(2026, 10, 5)))).toBe('2026-10-05') // Monday stays
    expect(dayKey(startOfWeek(d(2026, 10, 11, 23, 59)))).toBe('2026-10-05') // Sunday → previous Monday
  })

  it('lists the seven days of a week, Monday first', () => {
    expect(weekDays(d(2026, 10, 7)).map(dayKey)).toEqual([
      '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11',
    ])
  })

  it('builds a whole-week month grid with out-of-month days marked', () => {
    const cells = monthGrid(d(2026, 10, 15))
    // October 2026 starts on a Thursday and has 31 days: 3 + 31 = 34 → 35 cells.
    expect(cells).toHaveLength(35)
    expect(cells[0].key).toBe('2026-09-28')
    expect(cells[0].inMonth).toBe(false)
    expect(cells[3]).toMatchObject({ key: '2026-10-01', inMonth: true })
    expect(cells[34]).toMatchObject({ key: '2026-11-01', inMonth: false })
    expect(cells.filter((cell) => cell.inMonth)).toHaveLength(31)
  })

  it('fits a month starting on Monday in exactly four weeks', () => {
    expect(monthGrid(d(2027, 2, 1))).toHaveLength(28) // Feb 2027: Monday 1st, 28 days
  })

  it('keys days by the local date', () => {
    expect(dayKey(d(2026, 1, 3, 23, 30))).toBe('2026-01-03')
  })

  it('parses only real YYYY-MM-DD dates', () => {
    expect(dayKey(parseDayKey('2026-10-05')!)).toBe('2026-10-05')
    expect(parseDayKey('2026-02-30')).toBeNull()
    expect(parseDayKey('2026-1-5')).toBeNull()
    expect(parseDayKey('nope')).toBeNull()
    expect(parseDayKey(null)).toBeNull()
  })

  it('reads the view, defaulting to week', () => {
    expect(parseView('month')).toBe('month')
    expect(parseView('week')).toBe('week')
    expect(parseView('year')).toBe('week')
    expect(parseView(null)).toBe('week')
  })

  it('fetches a week as seven days and a month as its own days', () => {
    const week = rangeFor('week', d(2026, 10, 7))
    expect(week.from.getTime()).toBe(d(2026, 10, 5).getTime())
    expect(week.to.getTime()).toBe(d(2026, 10, 12).getTime())

    const month = rangeFor('month', d(2026, 10, 7))
    expect(month.from.getTime()).toBe(d(2026, 10, 1).getTime())
    expect(month.to.getTime()).toBe(d(2026, 11, 1).getTime())
  })

  it('never asks for more than 42 days', () => {
    for (let m = 0; m < 24; m += 1) {
      const anchor = new Date(2026, m, 15)
      for (const view of ['week', 'month'] as const) {
        const { from, to } = rangeFor(view, anchor)
        expect(to.getTime() - from.getTime()).toBeLessThanOrEqual(42 * 86_400_000)
      }
    }
  })

  it('steps a week or a month at a time', () => {
    expect(dayKey(shiftAnchor('week', d(2026, 10, 7), 1))).toBe('2026-10-12')
    expect(dayKey(shiftAnchor('week', d(2026, 10, 7), -1))).toBe('2026-09-28')
    expect(dayKey(shiftAnchor('month', d(2026, 1, 31), 1))).toBe('2026-02-01')
    expect(dayKey(shiftAnchor('month', d(2026, 1, 31), -1))).toBe('2025-12-01')
  })

  it('crosses DST without losing a day', () => {
    expect(dayKey(addDays(d(2026, 3, 28), 2))).toBe('2026-03-30')
    expect(dayKey(addDays(d(2026, 10, 24), 7))).toBe('2026-10-31')
  })

  it('labels a week and a month', () => {
    expect(weekLabel(weekDays(d(2026, 10, 7)), 'en-GB')).toBe('5 to 11 Oct')
    // ICU spells September "Sep" or "Sept" depending on its version, so read it from Intl.
    const sep = new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(d(2026, 9, 1))
    expect(weekLabel(weekDays(d(2026, 10, 1)), 'en-GB')).toBe(`28 ${sep} to 4 Oct`)
    expect(monthLabel(d(2026, 10, 7), 'en-GB')).toBe('October 2026')
  })

  it('formats 24-hour times without a leading zero', () => {
    expect(timeLabel(d(2026, 10, 5, 9, 0))).toBe('9:00')
    expect(timeLabel(d(2026, 10, 5, 13, 5))).toBe('13:05')
    expect(slotLabel('09:00')).toBe('9:00')
    expect(slotLabel('13:00')).toBe('13:00')
  })

  it('groups entries by local day and skips bad instants', () => {
    const groups = groupByDay([
      { at: d(2026, 10, 5, 9).toISOString() },
      { at: d(2026, 10, 5, 13).toISOString() },
      { at: d(2026, 10, 6, 9).toISOString() },
      { at: 'not a date' },
    ])
    expect([...groups.keys()]).toEqual(['2026-10-05', '2026-10-06'])
    expect(groups.get('2026-10-05')).toHaveLength(2)
  })
})
