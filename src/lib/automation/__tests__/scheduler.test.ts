import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  describeSlot,
  dueScheduledSlot,
  getDueAutomations,
  latestScheduledSlot,
  missedScheduledSlot,
} from '@/lib/automation/scheduler'

const KL = 'Asia/Kuala_Lumpur'

function daily(time: string, lastRunAt: string | null, timezone = KL) {
  return { schedule_type: 'daily', schedule_time: time, timezone, last_run_at: lastRunAt }
}

const at = (iso: string) => new Date(iso)

describe('dueScheduledSlot (ENG-2438)', () => {
  it('runs the 06:15 slot although Run now ran 13 hours earlier (Proof & Crumb, 27 Nov)', () => {
    const row = daily('06:15:00', '2026-11-26T09:08:43.843Z')
    expect(dueScheduledSlot(row, at('2026-11-26T22:15:30Z'))?.toISOString()).toBe('2026-11-26T22:15:00.000Z')
  })

  it('runs Lick & Purr at 06:45 and Hush Patch at 07:00 after their morning Run now', () => {
    expect(dueScheduledSlot(daily('06:45:00', '2026-11-26T08:54:37.174Z'), at('2026-11-26T22:45:40Z'))).not.toBeNull()
    expect(dueScheduledSlot(daily('07:00:00', '2026-11-26T09:45:28.795Z'), at('2026-11-26T23:00:50Z'))).not.toBeNull()
  })

  it('runs the 06:00 slot although Run now ran at 04:15 the same morning (Kettle & Co)', () => {
    expect(dueScheduledSlot(daily('06:00:00', '2026-11-26T20:15:30.533Z'), at('2026-11-26T22:00:50Z'))).not.toBeNull()
  })

  it('is not due before the slot', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-25T22:15:50Z'), at('2026-11-26T22:14:59Z'))).toBeNull()
  })

  it('does not run twice once the slot has been claimed', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T22:15:51Z'), at('2026-11-26T22:16:50Z'))).toBeNull()
  })

  it('counts a Run now made after the slot began as that slot', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T22:20:00Z'), at('2026-11-26T22:40:00Z'))).toBeNull()
  })

  it('stays due for an hour after the slot, then gives up', () => {
    const row = daily('06:45:00', '2026-11-25T22:45:50Z')
    expect(dueScheduledSlot(row, at('2026-11-26T23:44:59Z'))).not.toBeNull()
    expect(dueScheduledSlot(row, at('2026-11-26T23:45:00Z'))).toBeNull()
  })

  it('runs a never-run row at its slot', () => {
    expect(dueScheduledSlot(daily('13:00:00', null, 'Asia/Karachi'), at('2026-11-27T08:00:30Z'))).not.toBeNull()
  })

  it('keeps the window open across local midnight', () => {
    const row = daily('23:30:00', '2026-11-25T23:31:00Z', 'UTC')
    expect(dueScheduledSlot(row, at('2026-11-27T00:10:00Z'))?.toISOString()).toBe('2026-11-26T23:30:00.000Z')
  })

  it('follows daylight saving time', () => {
    const row = daily('09:00:00', null, 'America/New_York')
    // 8 Mar 2026 is the first day of EDT (UTC-4); the day before is EST (UTC-5).
    expect(latestScheduledSlot(row, at('2026-03-08T13:30:00Z'))?.toISOString()).toBe('2026-03-08T13:00:00.000Z')
    expect(latestScheduledSlot(row, at('2026-03-07T14:30:00Z'))?.toISOString()).toBe('2026-03-07T14:00:00.000Z')
  })

  it('puts a time the clocks skip just after the gap, and a repeated time at its first pass', () => {
    // 02:30 does not exist in New York on 8 Mar 2026: run at 03:30 EDT (07:30Z), not 01:30 EST.
    expect(latestScheduledSlot(daily('02:30:00', null, 'America/New_York'), at('2026-03-08T12:00:00Z'))?.toISOString())
      .toBe('2026-03-08T07:30:00.000Z')
    // 01:30 happens twice on 1 Nov 2026: the first one, EDT (05:30Z).
    expect(latestScheduledSlot(daily('01:30:00', null, 'America/New_York'), at('2026-11-01T12:00:00Z'))?.toISOString())
      .toBe('2026-11-01T05:30:00.000Z')
  })

  it('does not start a slot that came round before the row was resumed or edited', () => {
    const row = { ...daily('06:15:00', '2026-11-25T22:15:50Z'), updated_at: '2026-11-26T23:05:00Z' }
    expect(dueScheduledSlot(row, at('2026-11-26T23:05:30Z'))).toBeNull()
    expect(dueScheduledSlot({ ...row, updated_at: '2026-11-26T20:00:00Z' }, at('2026-11-26T23:05:30Z'))).not.toBeNull()
  })

  it('falls back to UTC for an unknown time zone', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(dueScheduledSlot(daily('06:00:00', null, 'Not/AZone'), at('2026-11-26T06:00:30Z'))).not.toBeNull()
    warn.mockRestore()
  })

  it('runs weekly rows only on their days', () => {
    // 30 Nov 2026 is a Monday.
    const weekly = { schedule_type: 'weekly', schedule_time: '06:00:00', schedule_days: [1], timezone: KL, last_run_at: null }
    expect(dueScheduledSlot(weekly, at('2026-11-29T22:00:30Z'))).not.toBeNull()
    expect(dueScheduledSlot(weekly, at('2026-11-28T22:00:30Z'))).toBeNull()
    expect(dueScheduledSlot({ ...weekly, schedule_days: [] }, at('2026-11-29T22:00:30Z'))).toBeNull()
  })

  it('ignores rows with no time or a bad time', () => {
    expect(dueScheduledSlot(daily('', null), at('2026-11-26T22:00:30Z'))).toBeNull()
    expect(dueScheduledSlot(daily('25:00', null), at('2026-11-26T22:00:30Z'))).toBeNull()
  })
})

describe('Run now near the slot (ENG-2475)', () => {
  // Proof & Crumb's 06:15 Kuala Lumpur slot on 27 Nov is 22:15 UTC on 26 Nov. Yesterday's cron run is 22:15:50 on 25 Nov.
  const slotNow = at('2026-11-26T22:15:30Z')

  it('Run now 30 minutes before the slot takes that slot: no scheduled run', () => {
    const row = daily('06:15:00', '2026-11-26T21:45:00Z')
    expect(dueScheduledSlot(row, slotNow)).toBeNull()
    expect(dueScheduledSlot(row, at('2026-11-26T22:45:00Z'))).toBeNull()
  })

  it('Run now exactly 1 hour before still takes the slot; 1 hour and 1 second before does not', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T21:15:00.000Z'), slotNow)).toBeNull()
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T21:14:59.000Z'), slotNow)?.toISOString())
      .toBe('2026-11-26T22:15:00.000Z')
  })

  it('Run now 2 hours before is an extra run: the scheduled run still happens', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T20:15:00Z'), slotNow)?.toISOString())
      .toBe('2026-11-26T22:15:00.000Z')
  })

  it('Run now after the slot began takes the slot', () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-26T22:16:10Z'), at('2026-11-26T22:17:00Z'))).toBeNull()
  })

  it("leaves the next day's slot alone after a Run now that took today's", () => {
    const row = daily('06:15:00', '2026-11-26T21:45:00Z')
    expect(dueScheduledSlot(row, at('2026-11-27T22:15:30Z'))?.toISOString()).toBe('2026-11-27T22:15:00.000Z')
  })

  it("yesterday's scheduled run never counts for today's slot", () => {
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-25T22:15:50Z'), slotNow)).not.toBeNull()
    // Even one that started late, at the end of yesterday's window.
    expect(dueScheduledSlot(daily('06:15:00', '2026-11-25T23:14:59Z'), slotNow)).not.toBeNull()
  })

  it('works across a daylight saving change (New York, 8 Mar 2026)', () => {
    // 09:00 EDT is 13:00Z. A Run now at 12:30Z (08:30 EDT) takes it; one at 10:30Z (06:30 EDT) does not.
    const ny = (lastRunAt: string) => daily('09:00:00', lastRunAt, 'America/New_York')
    expect(dueScheduledSlot(ny('2026-03-08T12:30:00Z'), at('2026-03-08T13:00:30Z'))).toBeNull()
    expect(dueScheduledSlot(ny('2026-03-08T10:30:00Z'), at('2026-03-08T13:00:30Z'))).not.toBeNull()
  })

  it('applies to weekly rows on their days', () => {
    const weekly = { schedule_type: 'weekly', schedule_time: '06:00:00', schedule_days: [1], timezone: KL }
    expect(dueScheduledSlot({ ...weekly, last_run_at: '2026-11-29T21:30:00Z' }, at('2026-11-29T22:00:30Z'))).toBeNull()
    expect(dueScheduledSlot({ ...weekly, last_run_at: '2026-11-29T19:30:00Z' }, at('2026-11-29T22:00:30Z'))).not.toBeNull()
  })

  it('a run from before the schedule was changed never takes the new slot (review)', () => {
    // Hourly run at 05:30 KL, switched to daily 06:15 at 05:40: the 06:15 slot runs.
    const switched = { ...daily('06:15:00', '2026-11-26T21:30:00Z'), updated_at: '2026-11-26T21:40:00Z' }
    expect(dueScheduledSlot(switched, slotNow)).not.toBeNull()
    // A Run now after that change does take it.
    expect(dueScheduledSlot({ ...switched, last_run_at: '2026-11-26T21:45:00Z' }, slotNow)).toBeNull()
    // Today's 06:15 run, then the time moved to 07:00 at 06:20: the 07:00 slot runs.
    const moved = { ...daily('07:00:00', '2026-11-26T22:15:50Z'), updated_at: '2026-11-26T22:20:00Z' }
    expect(dueScheduledSlot(moved, at('2026-11-26T23:00:30Z'))?.toISOString()).toBe('2026-11-26T23:00:00.000Z')
  })

  it('does not report a slot taken by an early Run now as missed', () => {
    const row = { ...daily('06:15:00', '2026-11-26T21:45:00Z'), status: 'active', updated_at: '2026-11-23T12:19:52Z' }
    expect(missedScheduledSlot(row, at('2026-11-27T00:02:00Z'))).toBeNull()
  })

  it('leaves hourly rows as they were', async () => {
    const rows = [{ id: 'hourly', schedule_type: 'hourly', last_run_at: '2026-11-26T21:14:00Z' }]
    const query = { select: () => query, eq: () => query, is: () => Promise.resolve({ data: rows, error: null }) }
    const client = { from: () => query } as unknown as SupabaseClient
    expect((await getDueAutomations(client, slotNow)).map((row) => row.id)).toEqual(['hourly'])
  })
})

describe('Monday 1 Dec restart (ENG-2475)', () => {
  // A row paused before 28 Nov and resumed on Sunday evening or Monday morning before its slot.
  const paused = (time: string, resumedAt: string) => ({
    ...daily(time, '2026-11-26T22:15:50Z'),
    status: 'active',
    created_at: '2026-11-20T10:00:00Z',
    updated_at: resumedAt,
  })

  it('runs the first Monday slot once, then not again that hour', () => {
    // 06:15 Kuala Lumpur on Mon 1 Dec is 22:15 UTC on 30 Nov.
    const row = paused('06:15:00', '2026-11-30T21:50:00Z')
    expect(dueScheduledSlot(row, at('2026-11-30T22:14:50Z'))).toBeNull()
    expect(dueScheduledSlot(row, at('2026-11-30T22:15:50Z'))?.toISOString()).toBe('2026-11-30T22:15:00.000Z')
    expect(dueScheduledSlot({ ...row, last_run_at: '2026-11-30T22:15:51Z' }, at('2026-11-30T22:16:50Z'))).toBeNull()
  })

  it('29 Nov: resumed at 15:20 UTC, first slot 03:00 KL (19:00 UTC) runs; a Run now before the resume does not take it', () => {
    const resumed = { ...daily('03:00:00', '2026-11-29T18:30:00Z'), status: 'active', created_at: '2026-11-20T10:00:00Z', updated_at: '2026-11-29T15:20:00Z' }
    // A Run now at 18:30 UTC, after the resume and in the hour before: takes the slot (no second run).
    expect(dueScheduledSlot(resumed, at('2026-11-29T19:00:50Z'))).toBeNull()
    // A run from before the resume (14:42 UTC, as on production) never does.
    expect(dueScheduledSlot({ ...resumed, last_run_at: '2026-11-29T14:42:22Z' }, at('2026-11-29T19:00:50Z'))?.toISOString())
      .toBe('2026-11-29T19:00:00.000Z')
    // Nothing is due before 19:00, and nothing for any slot before the resume.
    expect(dueScheduledSlot({ ...resumed, last_run_at: '2026-11-29T14:42:22Z' }, at('2026-11-29T18:59:50Z'))).toBeNull()
  })

  it('does not start a slot whose time had passed when the row was resumed', () => {
    const row = paused('06:15:00', '2026-11-30T22:20:00Z')
    expect(dueScheduledSlot(row, at('2026-11-30T22:20:50Z'))).toBeNull()
    expect(missedScheduledSlot(row, at('2026-12-01T00:00:00Z'))).toBeNull()
  })
})

describe('missedScheduledSlot (ENG-2438)', () => {
  const base = {
    ...daily('06:15:00', '2026-11-26T09:08:43.843Z'),
    status: 'active',
    created_at: '2026-11-23T12:19:52Z',
    updated_at: '2026-11-23T12:19:52Z',
  }

  it('names the slot that never started once its hour has passed', () => {
    expect(missedScheduledSlot(base, at('2026-11-27T00:02:00Z'))?.toISOString()).toBe('2026-11-26T22:15:00.000Z')
  })

  it('says nothing while the slot can still start, or after it ran', () => {
    expect(missedScheduledSlot(base, at('2026-11-26T22:30:00Z'))).toBeNull()
    expect(missedScheduledSlot({ ...base, last_run_at: '2026-11-26T22:15:50Z' }, at('2026-11-27T00:02:00Z'))).toBeNull()
  })

  it('says nothing for a paused row, or a slot from before the last change', () => {
    expect(missedScheduledSlot({ ...base, status: 'paused' }, at('2026-11-27T00:02:00Z'))).toBeNull()
    expect(missedScheduledSlot({ ...base, updated_at: '2026-11-26T23:00:00Z' }, at('2026-11-27T00:02:00Z'))).toBeNull()
  })
})

describe('describeSlot', () => {
  it('reads in the automation time zone', () => {
    expect(describeSlot(at('2026-11-26T22:15:00Z'), KL)).toBe('06:15 on 27 Nov (Asia/Kuala_Lumpur)')
  })
})

describe('getDueAutomations', () => {
  it('returns only the rows due this minute', async () => {
    const rows = [
      { id: 'proof', ...daily('06:15:00', '2026-11-26T09:08:43.843Z') },
      { id: 'later', ...daily('07:00:00', '2026-11-26T09:45:28.795Z') },
      { id: 'hourly-fresh', schedule_type: 'hourly', last_run_at: '2026-11-26T22:00:00Z' },
      { id: 'hourly-stale', schedule_type: 'hourly', last_run_at: '2026-11-26T21:00:00Z' },
    ]
    const query = {
      select: () => query,
      eq: () => query,
      is: () => Promise.resolve({ data: rows, error: null }),
    }
    const client = { from: () => query } as unknown as SupabaseClient
    const due = await getDueAutomations(client, at('2026-11-26T22:15:30Z'))
    expect(due.map((row) => row.id)).toEqual(['proof', 'hourly-stale'])
  })
})
