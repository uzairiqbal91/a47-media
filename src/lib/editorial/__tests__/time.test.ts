import { describe, expect, it } from 'vitest'

import {
  DEFAULT_ROUTINE_TIMEZONE,
  MORNING_WINDOW_MS,
  deadlineAtFor,
  isMorningWindow,
  isWeekendInTz,
  localDateFor,
  maxPiecesForDay,
  parseTimeOfDay,
  resolveRoutineTimezone,
  slotAtFor,
  weekStartFor,
} from '../time'

/**
 * ENG-531 — the clock, pinned at fixed instants.
 *
 * Asia/Dubai is UTC+4 and has never observed DST, so every Dubai expectation below is a plain
 * four-hour shift and can be read by hand. That is also exactly why Dubai cannot be the only zone
 * tested: a one-pass offset calculation is correct for every DST-free zone and wrong twice a year
 * everywhere else, so `America/New_York` carries the transition cases.
 *
 * The routine used throughout is the shipped default: morning 08:30, deadline 11:00, slots 13:00 /
 * 17:00 / 21:00.
 */
const DUBAI = {
  timezone: 'Asia/Dubai',
  morning_time: '08:30:00',
  deadline_time: '11:00:00',
  slot_times: ['13:00:00', '17:00:00', '21:00:00'],
}

describe('resolveRoutineTimezone', () => {
  it('keeps a real zone and says it did not fall back', () => {
    expect(resolveRoutineTimezone(DUBAI)).toEqual({
      timezone: 'Asia/Dubai',
      fellBack: false,
      requested: 'Asia/Dubai',
    })
  })

  it('falls back to UTC and SAYS SO for an unusable zone', () => {
    // A silent fallback moves a Gulf client's whole editorial day by four hours with nothing on any
    // screen changing, so the flag is the product of this function, not a nicety.
    expect(resolveRoutineTimezone({ timezone: 'Mars/Olympus_Mons' })).toEqual({
      timezone: DEFAULT_ROUTINE_TIMEZONE,
      fellBack: true,
      requested: 'Mars/Olympus_Mons',
    })
    expect(resolveRoutineTimezone({ timezone: '  ' })).toEqual({
      timezone: DEFAULT_ROUTINE_TIMEZONE,
      fellBack: true,
      requested: null,
    })
    expect(resolveRoutineTimezone({}).fellBack).toBe(true)
  })
})

describe('parseTimeOfDay', () => {
  it('reads both the Postgres form and a form input', () => {
    expect(parseTimeOfDay('08:30:00')).toEqual({ hour: 8, minute: 30, second: 0 })
    expect(parseTimeOfDay('08:30')).toEqual({ hour: 8, minute: 30, second: 0 })
    expect(parseTimeOfDay('21:00:00.000000')).toEqual({ hour: 21, minute: 0, second: 0 })
  })

  it('returns null rather than midnight for something unreadable', () => {
    // A slot time that silently became 00:00 would publish a client's piece at midnight with
    // nothing anywhere saying why.
    expect(parseTimeOfDay('half past eight')).toBeNull()
    expect(parseTimeOfDay('25:00')).toBeNull()
    expect(parseTimeOfDay('08:60')).toBeNull()
    expect(parseTimeOfDay('')).toBeNull()
    expect(parseTimeOfDay(null)).toBeNull()
  })
})

describe('localDateFor', () => {
  it('uses the routine zone, not UTC', () => {
    // 22:00 UTC on the 4th is already 02:00 on the 5th in Dubai. A UTC day boundary would claim
    // yesterday's plan date and collide with a claim already made.
    expect(localDateFor(DUBAI, new Date('2026-09-04T22:00:00Z'))).toBe('2026-09-05')
    expect(localDateFor(DUBAI, new Date('2026-09-05T19:59:59Z'))).toBe('2026-09-05')
    expect(localDateFor(DUBAI, new Date('2026-09-05T20:00:00Z'))).toBe('2026-09-06')
  })

  it('handles midnight without rolling to the previous day', () => {
    // `hour12: false` renders midnight as hour 24 in some ICU builds, which would put every
    // 00:xx instant on the day before. `hourCycle: 'h23'` is what prevents it.
    expect(localDateFor(DUBAI, new Date('2026-09-05T20:00:00Z'))).toBe('2026-09-06')
    expect(localDateFor({ timezone: 'UTC' }, new Date('2026-09-06T00:00:00Z'))).toBe('2026-09-06')
  })

  it('falls back to the UTC date on an unusable zone', () => {
    expect(localDateFor({ timezone: 'Nope/Nope' }, new Date('2026-09-05T22:00:00Z'))).toBe('2026-09-05')
  })
})

describe('deadlineAtFor', () => {
  it('11:00 Dubai is 07:00Z', () => {
    expect(deadlineAtFor(DUBAI, '2026-09-05')?.toISOString()).toBe('2026-09-05T07:00:00.000Z')
  })

  it('returns null when the time or the date cannot be read', () => {
    // The caller must NOT substitute a guess: no deadline means the sweep leaves the card alone,
    // which is the safe direction. A wrong deadline publishes unread.
    expect(deadlineAtFor({ ...DUBAI, deadline_time: null }, '2026-09-05')).toBeNull()
    expect(deadlineAtFor(DUBAI, 'today')).toBeNull()
    expect(deadlineAtFor(DUBAI, '2026-13-01')).toBeNull()
  })

  it('REJECTS a date that passes a range check but is not a real day', () => {
    // `Date.UTC(2026, 1, 30)` returns 2 March quite happily, so field-range validation alone accepts
    // 30 February and every derived deadline then lands two days late with nothing failing. The
    // round-trip is the only thing that catches it.
    expect(deadlineAtFor(DUBAI, '2026-02-30')).toBeNull()
    expect(deadlineAtFor(DUBAI, '2026-04-31')).toBeNull()
    expect(slotAtFor(DUBAI, '2026-02-30', '13:00:00')).toBeNull()
    expect(weekStartFor('2026-02-30')).toBeNull()

    // The leap-year boundary, both ways round. 2028 is a leap year; 2026 is not.
    expect(deadlineAtFor(DUBAI, '2026-02-29')).toBeNull()
    expect(deadlineAtFor(DUBAI, '2028-02-29')?.toISOString()).toBe('2028-02-29T07:00:00.000Z')
  })
})

describe('slotAtFor', () => {
  it('resolves each of the three shipped slots', () => {
    expect(slotAtFor(DUBAI, '2026-09-05', '13:00:00')?.toISOString()).toBe('2026-09-05T09:00:00.000Z')
    expect(slotAtFor(DUBAI, '2026-09-05', '17:00:00')?.toISOString()).toBe('2026-09-05T13:00:00.000Z')
    expect(slotAtFor(DUBAI, '2026-09-05', '21:00:00')?.toISOString()).toBe('2026-09-05T17:00:00.000Z')
  })

  it('returns null for a missing slot', () => {
    expect(slotAtFor(DUBAI, '2026-09-05', null)).toBeNull()
  })
})

describe('isMorningWindow', () => {
  it('is closed one minute before the morning time', () => {
    expect(isMorningWindow(DUBAI, new Date('2026-09-05T04:29:00Z'))).toBe(false)
  })

  it('opens exactly at the morning time', () => {
    expect(isMorningWindow(DUBAI, new Date('2026-09-05T04:30:00Z'))).toBe(true)
  })

  it('stays open for thirty minutes', () => {
    expect(isMorningWindow(DUBAI, new Date('2026-09-05T04:45:00Z'))).toBe(true)
    expect(isMorningWindow(DUBAI, new Date('2026-09-05T04:59:59Z'))).toBe(true)
  })

  it('is HALF-OPEN: 09:00 belongs to the next thing, not to this window', () => {
    // A closed upper bound would put 09:00 in both the 08:30 window and whatever starts at 09:00,
    // and a per-minute cron would then see two disjoint runs of `true`.
    expect(isMorningWindow(DUBAI, new Date('2026-09-05T05:00:00Z'))).toBe(false)
    expect(MORNING_WINDOW_MS).toBe(30 * 60 * 1000)
  })

  it('does not wrap past midnight', () => {
    // A plan claimed after midnight would carry tomorrow's plan_date and collide with tomorrow's
    // own claim, so a late morning_time truncates rather than continuing into the next day.
    const late = { ...DUBAI, morning_time: '23:50:00' }
    expect(isMorningWindow(late, new Date('2026-09-05T19:50:00Z'))).toBe(true) // 23:50 Dubai
    expect(isMorningWindow(late, new Date('2026-09-05T19:59:59Z'))).toBe(true) // 23:59:59 Dubai
    expect(isMorningWindow(late, new Date('2026-09-05T20:10:00Z'))).toBe(false) // 00:10 next day
  })

  it('is false when the morning time is unreadable', () => {
    expect(isMorningWindow({ ...DUBAI, morning_time: 'breakfast' }, new Date('2026-09-05T04:30:00Z'))).toBe(false)
  })
})

describe('weekStartFor', () => {
  it('a Monday is its own week start', () => {
    expect(weekStartFor('2026-09-07')).toBe('2026-09-07') // Monday
  })

  it('a Sunday belongs to the week that began six days earlier', () => {
    // The weekly review is GENERATED on a Sunday. Treating that Sunday as a week start would open a
    // new week containing exactly one day, every week, forever.
    expect(weekStartFor('2026-09-06')).toBe('2026-08-31') // Sunday -> previous Monday
  })

  it('a Saturday in Dubai belongs to the same week as the Thursday before it', () => {
    expect(weekStartFor('2026-09-05')).toBe('2026-08-31') // Saturday
    expect(weekStartFor('2026-09-03')).toBe('2026-08-31') // Thursday
  })

  it('crosses a month boundary', () => {
    expect(weekStartFor('2026-09-01')).toBe('2026-08-31') // Tuesday
  })

  it('returns null for a date it cannot read', () => {
    expect(weekStartFor('not-a-date')).toBeNull()
  })
})

describe('isWeekendInTz', () => {
  it('the UAE weekend is SATURDAY and SUNDAY', () => {
    // The UAE moved off a Friday-Saturday weekend on 1 January 2022. Friday is a working day, and
    // anyone porting an older Gulf assumption in here quietly halves a client's Friday output.
    expect(isWeekendInTz(DUBAI, new Date('2026-09-05T09:00:00Z'))).toBe(true) // Saturday
    expect(isWeekendInTz(DUBAI, new Date('2026-09-06T09:00:00Z'))).toBe(true) // Sunday
    expect(isWeekendInTz(DUBAI, new Date('2026-09-04T09:00:00Z'))).toBe(false) // Friday
    expect(isWeekendInTz(DUBAI, new Date('2026-09-07T09:00:00Z'))).toBe(false) // Monday
  })

  it('reads the routine zone, not UTC', () => {
    // 21:00Z on Friday is already 01:00 Saturday in Dubai.
    expect(isWeekendInTz(DUBAI, new Date('2026-09-04T21:00:00Z'))).toBe(true)
    expect(isWeekendInTz({ timezone: 'UTC' }, new Date('2026-09-04T21:00:00Z'))).toBe(false)
  })
})

describe('maxPiecesForDay', () => {
  const routine = { ...DUBAI, max_pieces: 3, weekend_max_pieces: 2 }

  it('uses the weekday cap on a weekday and the weekend cap on a weekend', () => {
    expect(maxPiecesForDay(routine, new Date('2026-09-07T09:00:00Z'))).toBe(3) // Monday
    expect(maxPiecesForDay(routine, new Date('2026-09-05T09:00:00Z'))).toBe(2) // Saturday
  })

  it('falls back to the weekday cap when no weekend cap is set', () => {
    expect(maxPiecesForDay({ ...DUBAI, max_pieces: 4 }, new Date('2026-09-05T09:00:00Z'))).toBe(4)
  })

  it('honours a weekend cap of zero', () => {
    // 0 is a legitimate setting — "we do not post at the weekend" — and `?? ` rather than `||` is
    // what keeps it from being read as "unset".
    expect(maxPiecesForDay({ ...routine, weekend_max_pieces: 0 }, new Date('2026-09-05T09:00:00Z'))).toBe(0)
  })
})

describe('a zone that DOES observe DST', () => {
  const NY = { timezone: 'America/New_York', morning_time: '08:30:00', deadline_time: '11:00:00' }

  it('resolves a wall time correctly on either side of a transition', () => {
    // 2026-03-08 is the US spring-forward; 2026-11-01 is the fall-back.
    expect(deadlineAtFor(NY, '2026-03-07')?.toISOString()).toBe('2026-03-07T16:00:00.000Z') // EST, UTC-5
    expect(deadlineAtFor(NY, '2026-03-09')?.toISOString()).toBe('2026-03-09T15:00:00.000Z') // EDT, UTC-4
    expect(deadlineAtFor(NY, '2026-10-31')?.toISOString()).toBe('2026-10-31T15:00:00.000Z') // EDT
    expect(deadlineAtFor(NY, '2026-11-02')?.toISOString()).toBe('2026-11-02T16:00:00.000Z') // EST
  })

  it('resolves a wall time ON the transition day itself', () => {
    // 11:00 local on 8 March is after the 02:00 jump, so it is EDT (UTC-4). A single-pass offset
    // lookup — take the offset at 11:00 UTC and shift — would answer 16:00Z here, an hour late.
    expect(deadlineAtFor(NY, '2026-03-08')?.toISOString()).toBe('2026-03-08T15:00:00.000Z')
    // 11:00 local on 1 November is after the 02:00 fall-back, so it is EST (UTC-5).
    expect(deadlineAtFor(NY, '2026-11-01')?.toISOString()).toBe('2026-11-01T16:00:00.000Z')
  })

  it('still reports the morning window correctly across the spring-forward day', () => {
    // The clocks moved forward at 02:00, so 08:30 local is 12:30Z on the 8th and 13:30Z on the 7th
    // — the SAME wall time, an hour apart in UTC. A cron firing at a fixed UTC minute would miss
    // one of these two days entirely; the window is read in local time for exactly that reason.
    expect(isMorningWindow(NY, new Date('2026-03-08T12:30:00Z'))).toBe(true) // 08:30 EDT
    expect(isMorningWindow(NY, new Date('2026-03-08T13:00:00Z'))).toBe(false) // 09:00 EDT
    expect(isMorningWindow(NY, new Date('2026-03-07T13:30:00Z'))).toBe(true) // 08:30 EST
    expect(isMorningWindow(NY, new Date('2026-03-07T14:00:00Z'))).toBe(false) // 09:00 EST
  })
})
