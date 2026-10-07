import { describe, expect, it } from 'vitest'

import {
  buildWeeklyReview,
  generateWeeklyReviewForRoutine,
  generateWeeklyReviews,
  getWeeklyReview,
  listWeeklyReviewWeeks,
  loadWeeklyReviewView,
  medianOf,
  weeklyNotificationMessage,
  weeklyReviewDue,
  MAX_PLANS_READ,
  WEEKLY_REVIEW_LOCAL_TIME,
} from '../weekly-review'
import { REACH_UNAVAILABLE_REASON } from '../types'
import type { EditorialRoutineRow } from '@/types/database'

import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'

/**
 * ENG-539 (ENG-529 U8) — the weekly review, counted against a little real database.
 *
 * ── Why the fake client and not canned rows ──
 * Almost everything this unit gets wrong is an arithmetic mistake over a SET of rows: a week's
 * boundary that includes a Monday twice, a cumulative window that quietly counts only the week, a
 * silence day counted as a human one. A mock returning a fixed report would agree with an
 * implementation that summed nothing. So the plans, items, runs and ledger rows go into
 * `FakeSupabase` and the assertions are about the numbers that come back out.
 *
 * ── The week under test ──
 * `2026-08-31` (Monday) through `2026-09-06` (Sunday), in `Asia/Dubai`. Dubai has no DST, which
 * makes every instant below checkable by hand: 08:00 local is 04:00Z.
 */

const ROUTINE_ID = 'routine-1'
const WORKSPACE = 'ws-1'
const WEEK_START = '2026-08-31'
const WEEK_END = '2026-09-06'

function routine(overrides: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: ROUTINE_ID,
    client_workspace_id: WORKSPACE,
    owner_user_id: 'owner-1',
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x'],
    format_preferences: {},
    off_limits: {},
    cleared_footage_accounts: [],
    weekend_max_pieces: 2,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: 'owner-1',
    updated_by: null,
    created_at: '2026-08-10T06:00:00.000Z',
    updated_at: '2026-08-10T06:00:00.000Z',
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...overrides,
  } as EditorialRoutineRow
}

let seq = 0
function plan(planDate: string, overrides: FakeRow = {}): FakeRow {
  seq += 1
  return {
    id: `plan-${planDate}-${seq}`,
    routine_id: ROUTINE_ID,
    client_workspace_id: WORKSPACE,
    plan_date: planDate,
    timezone: 'Asia/Dubai',
    status: 'completed',
    attempt: 1,
    thin_day: false,
    thin_day_reason: null,
    confirmation_kind: null,
    confirmed_by: null,
    confirmed_at: null,
    deadline_at: `${planDate}T07:00:00.000Z`,
    proposed_at: `${planDate}T04:30:00.000Z`,
    completed_at: null,
    context: {},
    failure_reason: null,
    ...overrides,
  }
}

function item(planId: string, overrides: FakeRow = {}): FakeRow {
  seq += 1
  return {
    id: `item-${seq}`,
    plan_id: planId,
    client_workspace_id: WORKSPACE,
    kind: 'pick',
    position: 1,
    headline: `Headline ${seq}`,
    bucket: 'daily_brief',
    format: 'carousel',
    format_delivered: null,
    risk_flag: false,
    decision: null,
    swapped_from_item_id: null,
    execution_status: 'published',
    held_reason: null,
    failure_reason: null,
    rejection_gate: null,
    agent_task_id: null,
    published_at: null,
    published_url: null,
    ...overrides,
  }
}

/** A week of five confirmed days: three by a human, two by silence, with nine published pieces. */
function seedTypicalWeek(): FakeSupabase {
  const plans: FakeRow[] = [
    plan('2026-08-31', {
      confirmation_kind: 'human',
      confirmed_by: 'owner-1',
      confirmed_at: '2026-08-31T05:00:00.000Z', // 30 minutes after 04:30Z proposal
    }),
    plan('2026-09-01', {
      confirmation_kind: 'human',
      confirmed_by: 'owner-1',
      confirmed_at: '2026-09-01T05:30:00.000Z', // 60 minutes
    }),
    plan('2026-09-02', {
      confirmation_kind: 'human',
      confirmed_by: 'owner-1',
      confirmed_at: '2026-09-02T06:30:00.000Z', // 120 minutes
    }),
    plan('2026-09-03', { confirmation_kind: 'silence' }),
    plan('2026-09-04', { confirmation_kind: 'silence' }),
    plan('2026-09-05', { status: 'empty', thin_day: true, proposed_at: null }),
    plan('2026-09-06', { status: 'failed', proposed_at: null }),
  ]

  const items: FakeRow[] = []
  for (const row of plans.slice(0, 5)) {
    const id = row.id as string
    items.push(
      item(id, { position: 1, execution_status: 'published', published_at: `${row.plan_date}T09:00:00.000Z`, published_url: `https://instagram.test/${row.plan_date}` }),
      item(id, { position: 2, execution_status: 'published', bucket: 'gcc_hustle', published_at: `${row.plan_date}T13:00:00.000Z` }),
      item(id, { position: 3, kind: 'rejected', rejection_gate: 'G2', execution_status: 'pending' }),
    )
  }

  return new FakeSupabase({
    editorial_routines: [routine() as unknown as FakeRow],
    client_workspaces: [{ id: WORKSPACE, archived_at: null }],
    daily_plans: plans,
    daily_plan_items: items,
  })
}

describe('the report counts a week and everything since, from the same code', () => {
  it('separates the days a human confirmed from the days that went out unread', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.days_planned).toBe(7)
    expect(report.week.days_confirmed_by_human).toBe(3)
    // The number §7 bought D5 with. `silence` is its own confirmation kind and must never fold
    // into the human count — that fold is how "nobody is reading these" becomes invisible.
    expect(report.week.days_confirmed_by_silence).toBe(2)
    expect(report.week.days_empty).toBe(1)
    expect(report.week.days_failed).toBe(1)
    expect(report.week.days_unconfirmed).toBe(0)
  })

  it('ENG-1007 — a silence day a "don\'t post it" routine held is not a day that went out unread', async () => {
    const db = seedTypicalWeek()
    // Day 4 (silence): every piece held because nobody approved it.
    const dayFour = db.rows('daily_plans').find((row) => row.plan_date === '2026-09-04')!
    for (const row of db.rows('daily_plan_items').filter((r) => r.plan_id === dayFour.id && r.kind === 'pick')) {
      row.execution_status = 'held'
      row.held_reason = 'no_approval'
      row.published_at = null
      row.published_url = null
    }
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.days_confirmed_by_silence).toBe(1)
    expect(report.week.days_held_unapproved).toBe(1)
  })

  it('mirrors the week onto the top-level keys U1 declared, from ONE count', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // Written from the same window object, never counted a second way: two counts of one thing is
    // how a header ends up disagreeing with the paragraph under it.
    expect(report.days_confirmed_by_silence).toBe(report.week.days_confirmed_by_silence)
    expect(report.days_confirmed_by_human).toBe(report.week.days_confirmed_by_human)
    expect(report.pieces_published).toBe(report.week.pieces_published)
    expect(report.days_planned).toBe(report.week.days_planned)
  })

  it('takes the MEDIAN time to confirm, not the mean', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // 30, 60 and 120 minutes. The mean is 70; the median is 60. One card left open over a weekend
    // must not be able to move the number the team acts on.
    expect(report.week.median_minutes_to_confirm).toBe(60)
  })

  it('counts pieces with the same predicate the card previews', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // Five confirmed days × two picks. The rejected line on each day is NOT a piece.
    expect(report.week.pieces_planned).toBe(10)
    expect(report.week.pieces_published).toBe(10)
    expect(report.week.rejection_gates).toEqual([{ key: 'G2', count: 5 }])
  })

  it('lists the week’s published pieces with their link, oldest first', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.published_pieces).toHaveLength(10)
    expect(report.published_pieces[0].plan_date).toBe('2026-08-31')
    expect(report.published_pieces[0].published_url).toBe('https://instagram.test/2026-08-31')
  })

  it('counts a week with no plans at all as zero, not as an error', async () => {
    const db = new FakeSupabase({
      editorial_routines: [routine() as unknown as FakeRow],
      client_workspaces: [{ id: WORKSPACE, archived_at: null }],
    })

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.days_planned).toBe(0)
    expect(report.week.pieces_planned).toBe(0)
    expect(report.cumulative.days_planned).toBe(0)
    expect(report.published_pieces).toEqual([])
    // A zero week is still a report. Refusing to write one would leave the team with no record that
    // the routine did nothing, which is the very thing worth knowing.
    expect(report.week_start).toBe(WEEK_START)
    expect(report.week_end).toBe(WEEK_END)
  })

  it('says so when the routine did not exist for the whole week', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine({ created_at: '2026-09-03T06:00:00.000Z' }),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // Without this flag "2 of 7 days went out" reads as five missed days, three of which never
    // existed to miss.
    expect(report.partial_week).toBe(true)
    expect(report.routine_started_on).toBe('2026-09-03')
  })

  it('does not mark a full week partial', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })
    expect(report.partial_week).toBe(false)
  })

  it('counts the week as a SUBSET of the cumulative window', async () => {
    const db = seedTypicalWeek()
    // A day from the week before, which belongs to the cumulative window and not to the week.
    const older = plan('2026-08-24', { confirmation_kind: 'silence' })
    db.rows('daily_plans').push(older)
    db.rows('daily_plan_items').push(item(older.id as string, { execution_status: 'published' }))

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.days_planned).toBe(7)
    expect(report.cumulative.days_planned).toBe(8)
    expect(report.week.days_confirmed_by_silence).toBe(2)
    expect(report.cumulative.days_confirmed_by_silence).toBe(3)
    expect(report.cumulative.pieces_published).toBe(11)
  })

  it('lists a piece made as something other than what was approved', async () => {
    const db = seedTypicalWeek()
    const target = db.rows('daily_plan_items')[0]
    target.format = 'clip_reel'
    target.format_delivered = 'carousel'
    target.headline = 'Ports deal explained'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.made_as_something_else).toEqual([
      {
        plan_date: '2026-08-31',
        headline: 'Ports deal explained',
        planned: 'clip_reel',
        delivered: 'carousel',
      },
    ])
    // …and the by-format counts carry both sides, so "we planned nine reels and made one" is
    // visible without reading the list.
    const clip = report.week.by_format.find((row) => row.key === 'clip_reel')
    const carousel = report.week.by_format.find((row) => row.key === 'carousel')
    expect(clip?.planned).toBe(1)
    expect(clip?.delivered).toBe(0)
    expect(carousel?.delivered).toBe(1)
  })

  it('groups held pieces by the reason confirmPlan wrote', async () => {
    const db = seedTypicalWeek()
    const items = db.rows('daily_plan_items')
    items[0].execution_status = 'held'
    items[0].held_reason = 'risk_flagged_on_silence'
    items[1].execution_status = 'held'
    items[1].held_reason = 'risk_flagged_on_silence'
    items[3].execution_status = 'held'
    items[3].held_reason = 'silence_cap'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.pieces_held).toBe(3)
    expect(report.week.held_reasons).toEqual([
      { key: 'risk_flagged_on_silence', count: 2 },
      { key: 'silence_cap', count: 1 },
    ])
  })

  it('records what happened to every risk-flagged pick', async () => {
    const db = seedTypicalWeek()
    const items = db.rows('daily_plan_items')
    items[0].risk_flag = true
    items[0].execution_status = 'held'
    items[0].held_reason = 'risk_flagged_on_silence'
    items[1].risk_flag = true // stays published
    items[3].risk_flag = true
    items[3].decision = 'drop'
    items[3].execution_status = 'cancelled'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.risk_flagged).toMatchObject({ total: 3, held: 1, published: 1, dropped: 1 })
  })

  it('groups failures on the run’s own words, cut to something readable', async () => {
    const db = seedTypicalWeek()
    const items = db.rows('daily_plan_items')
    items[0].execution_status = 'failed'
    items[0].failure_reason = '  Instagram   rejected the carousel\n'
    items[1].execution_status = 'failed'
    items[1].failure_reason = 'Instagram rejected the carousel'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // Whitespace collapsed so two reports of the same failure group as one line.
    expect(report.week.failure_reasons).toEqual([
      { key: 'Instagram rejected the carousel', count: 2 },
    ])
    expect(report.week.pieces_failed).toBe(2)
  })

  it('strips the machine prefix ENG-534’s sweeps write onto `failure_reason`', async () => {
    // The sweeps store `<code>: <sentence>` so the weekly review and an operator grepping production
    // can group failures without parsing English. The code belongs on the ROW; a client's report is
    // not where a database column goes, and `today-copy.ts` strips it on the card for the same
    // reason. Mutation that kills this: dropping `failureDetail` from the tally.
    const db = seedTypicalWeek()
    const items = db.rows('daily_plan_items')
    items[0].execution_status = 'failed'
    items[0].failure_reason = 'publish_refused: Instagram is not connected for this client.'
    items[1].execution_status = 'failed'
    items[1].failure_reason = 'stale_making: no agent run was ever recorded for it'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    const keys = report.week.failure_reasons.map((row) => row.key)
    expect(keys).toContain('Instagram is not connected for this client.')
    expect(keys).toContain('no agent run was ever recorded for it')
    expect(keys.some((key) => key.includes('publish_refused'))).toBe(false)
    expect(keys.some((key) => key.includes('stale_making'))).toBe(false)
  })

  it('counts a dropped pick as dropped and never as planned', async () => {
    const db = seedTypicalWeek()
    const items = db.rows('daily_plan_items')
    items[0].decision = 'drop'
    items[0].execution_status = 'cancelled'

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.pieces_dropped).toBe(1)
    expect(report.week.pieces_planned).toBe(9)
  })

  it('counts a swapped-in backup as a piece', async () => {
    const db = seedTypicalWeek()
    const first = db.rows('daily_plans')[0]
    const pickId = (db.rows('daily_plan_items')[0] as FakeRow).id as string
    db.rows('daily_plan_items').push(
      item(first.id as string, {
        kind: 'backup',
        position: 4,
        swapped_from_item_id: pickId,
        execution_status: 'published',
      }),
    )

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.pieces_swapped_in).toBe(1)
    expect(report.week.pieces_planned).toBe(11)
  })

  it('never invents reach, and says why in the report itself', async () => {
    const db = seedTypicalWeek()
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.reach.available).toBe(false)
    expect(report.reach.reason).toBe(REACH_UNAVAILABLE_REASON)
    expect(report.reach.reason).toMatch(/Post for Me/)
    // Best-and-worst is OMITTED with a reason, not shipped as a ranking of nothing.
    expect(report.best_and_worst.available).toBe(false)
    expect(report.best_and_worst.reason).toMatch(/until reach exists/)
    expect(report.reach_available).toBe(false)
  })
})

describe('the cumulative read admits its own ceiling', () => {
  /** `n` consecutive plan dates ending on `2026-09-06`, oldest last — the order the store returns. */
  function seedDays(count: number): FakeSupabase {
    const rows: FakeRow[] = []
    for (let back = 0; back < count; back += 1) {
      const date = new Date(Date.UTC(2026, 8, 6) - back * 86_400_000).toISOString().slice(0, 10)
      rows.push(plan(date, { confirmation_kind: 'human', confirmed_at: `${date}T05:00:00.000Z` }))
    }
    return new FakeSupabase({
      editorial_routines: [routine() as unknown as FakeRow],
      client_workspaces: [{ id: WORKSPACE, archived_at: null }],
      daily_plans: rows,
    })
  }

  it('does not claim a truncation it did not hit', async () => {
    const db = seedDays(MAX_PLANS_READ - 1)
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.cumulative.days_planned).toBe(MAX_PLANS_READ - 1)
    expect(report.cumulative.truncated).toBe(false)
  })

  it('says so when it stopped at the ceiling, and dates the window from what it could see', async () => {
    const db = seedDays(MAX_PLANS_READ + 20)
    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    // The LAST page before the ceiling asks for fewer than a full page, so a short-page test against
    // the page SIZE rather than against what was asked for would report `false` here — and a
    // cumulative total quietly missing its oldest months is a number the team would spend against.
    expect(report.cumulative.days_planned).toBe(MAX_PLANS_READ)
    expect(report.cumulative.truncated).toBe(true)
    // Dated from the oldest card actually read, not from the routine's own start.
    expect(report.cumulative.from).not.toBe(report.routine_started_on)
    // The WEEK is unaffected: it is the newest slice, and it was read in full.
    expect(report.week.days_planned).toBe(7)
  })
})

describe('cost', () => {
  it('adds up the runs’ own cost, and splits the week out of the total', async () => {
    const db = seedTypicalWeek()
    db.rows('editorial_routine_runs').push(
      {
        id: 'run-1',
        routine_id: ROUTINE_ID,
        client_workspace_id: WORKSPACE,
        plan_id: null,
        kind: 'morning',
        status: 'succeeded',
        started_at: '2026-09-01T04:30:00.000Z', // inside the week
        finished_at: null,
        summary: {},
        error: null,
        cost: { credits: 2, vendor_cost_usd: 0.4, vendor_calls: 3 },
      },
      {
        id: 'run-2',
        routine_id: ROUTINE_ID,
        client_workspace_id: WORKSPACE,
        plan_id: null,
        kind: 'morning',
        status: 'failed',
        started_at: '2026-08-24T04:30:00.000Z', // the week BEFORE
        finished_at: null,
        summary: {},
        error: 'boom',
        cost: { credits: 5, vendor_cost_usd: 1 },
      },
    )
    // ENG-1142: both runs are after the switch to usage cents.
    db.rows('usage_conversions').push({ id: 'eng-1142-credits-x15', ran_at: '2026-08-01T00:00:00.000Z' })

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.cost.credits).toBe(2)
    expect(report.week.cost.vendor_usd).toBe(0.4)
    expect(report.week.cost.vendor_calls).toBe(3)
    expect(report.cumulative.cost.credits).toBe(7)
    expect(report.cumulative.cost.vendor_usd).toBe(1.4)
    // A short read is not a partial one — the flag must stay false or every report would carry a
    // caveat it has not earned.
    expect(report.cumulative.cost.partial).toBe(false)
    expect(report.week.runs).toEqual([{ kind: 'morning', succeeded: 1, failed: 0, skipped: 0, running: 0 }])
  })

  it('never adds old credits from runs before the switch to usage cents into the total', async () => {
    const db = seedTypicalWeek()
    const run = (id: string, startedAt: string, credits: number) => ({
      id, routine_id: ROUTINE_ID, client_workspace_id: WORKSPACE, plan_id: null, kind: 'morning',
      status: 'succeeded', started_at: startedAt, finished_at: null, summary: {}, error: null,
      cost: { credits, vendor_cost_usd: 0.1 },
    })
    db.rows('editorial_routine_runs').push(
      run('after', '2026-09-01T04:30:00.000Z', 160),
      run('before', '2026-08-24T04:30:00.000Z', 5),
    )
    db.rows('usage_conversions').push({ id: 'eng-1142-credits-x15', ran_at: '2026-08-28T00:00:00.000Z' })

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.cumulative.cost.credits).toBe(160)
    expect(report.cumulative.cost.vendor_usd).toBe(0.2)
  })

  it('counts no usage at all before the database is switched', async () => {
    const db = seedTypicalWeek()
    db.rows('editorial_routine_runs').push({
      id: 'old', routine_id: ROUTINE_ID, client_workspace_id: WORKSPACE, plan_id: null, kind: 'morning',
      status: 'succeeded', started_at: '2026-09-01T04:30:00.000Z', finished_at: null, summary: {}, error: null,
      cost: { credits: 3 },
    })

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.cost.credits).toBe(0)
  })

  it('attributes ledger spend through the plan item’s agent task, and only for this workspace', async () => {
    const db = seedTypicalWeek()
    const first = db.rows('daily_plan_items')[0]
    first.agent_task_id = 'task-a'

    db.rows('workspace_cost_ledger').push(
      { id: 'l1', client_workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: '0.250000', provider: 'openrouter', operation: 'x' },
      // Same task id, ANOTHER workspace. A uuid match alone would bill this to the wrong client.
      { id: 'l2', client_workspace_id: 'ws-other', task_id: 'task-a', cost_usd: '9.000000', provider: 'openrouter', operation: 'x' },
      // A task this routine never ran.
      { id: 'l3', client_workspace_id: WORKSPACE, task_id: 'task-z', cost_usd: '4.000000', provider: 'openrouter', operation: 'x' },
    )

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.cost.ledger_usd).toBe(0.25)
    expect(report.week.cost.ledger_rows).toBe(1)
  })

  it('ENG-1141 — adds the pieces’ model calls, counting a call the ledger also holds once', async () => {
    const db = seedTypicalWeek()
    db.rows('daily_plan_items')[0].agent_task_id = 'task-a'

    db.rows('workspace_cost_ledger').push(
      { id: 'l1', client_workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: '0.100000', provider: 'byteplus', operation: 'image_generation', external_id: null },
      { id: 'l2', client_workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: '0.050000', provider: 'openrouter', operation: 'reel_copy', external_id: 'gen-dup' },
    )
    db.rows('ai_call_usage').push(
      { id: 'u1', workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: '0.200000', request_id: 'gen-writer' },
      // The same OpenRouter request the ledger already holds.
      { id: 'u2', workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: '0.050000', request_id: 'gen-dup' },
      // A failed attempt: no cost.
      { id: 'u3', workspace_id: WORKSPACE, task_id: 'task-a', cost_usd: null, request_id: null },
      // Another workspace's call on a colliding task id.
      { id: 'u4', workspace_id: 'ws-other', task_id: 'task-a', cost_usd: '5.000000', request_id: 'gen-other' },
    )

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.cost.ledger_usd).toBe(0.35)
    expect(report.week.cost.ledger_rows).toBe(3)
  })

  it('counts one agent task once when the same id lands in two read chunks', async () => {
    const db = seedTypicalWeek()
    const day = db.rows('daily_plans')[0].id as string

    // One agent turn that made two pieces, far enough apart in the item list that the shared id
    // falls in two different 50-id `in()` chunks. Within ONE chunk a duplicate is harmless —
    // PostgREST returns each matching row once — so a two-item fixture would pass against the bug.
    // Across chunks the same ledger row comes back twice and is summed twice, which reads as a cost
    // overrun that never happened on exactly the busiest days.
    for (let index = 0; index < 60; index += 1) {
      db.rows('daily_plan_items').push(
        item(day, {
          position: 100 + index,
          execution_status: 'published',
          agent_task_id: index === 0 || index === 55 ? 'task-shared' : `task-${index}`,
        }),
      )
    }
    db.rows('workspace_cost_ledger').push({
      id: 'l1',
      client_workspace_id: WORKSPACE,
      task_id: 'task-shared',
      cost_usd: '1.000000',
      provider: 'openrouter',
      operation: 'x',
    })

    const report = await buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    })

    expect(report.week.cost.ledger_usd).toBe(1)
    expect(report.week.cost.ledger_rows).toBe(1)
  })
})

describe('medianOf', () => {
  it('is null for nothing, which is not the same fact as zero', () => {
    expect(medianOf([])).toBeNull()
    expect(medianOf([0])).toBe(0)
  })

  it('averages the two middles on an even count', () => {
    expect(medianOf([10, 20, 30, 40])).toBe(25)
  })

  it('is unmoved by one enormous outlier, which a mean would not be', () => {
    expect(medianOf([5, 10, 15, 3000])).toBe(12.5)
  })
})

describe('when a review is due', () => {
  const sundayEightDubai = new Date('2026-09-06T04:00:00.000Z') // 08:00 Asia/Dubai

  it('is due on a Sunday at 08:00 local, for the week ENDING that Sunday', () => {
    const due = weeklyReviewDue(routine(), sundayEightDubai)
    expect(due.due).toBe(true)
    // Not the Sunday itself: a Sunday's week started six days earlier, and getting that backwards
    // would open a new week containing one day, every week.
    expect(due.weekStart).toBe(WEEK_START)
  })

  it('is not due one minute before 08:00 local', () => {
    const due = weeklyReviewDue(routine(), new Date('2026-09-06T03:59:00.000Z'))
    expect(due.due).toBe(false)
    expect(due.reason).toContain(WEEKLY_REVIEW_LOCAL_TIME)
  })

  it('reads the SUNDAY in the routine’s zone, not the server’s', () => {
    // 2026-09-05T21:00Z is Saturday in UTC and already Sunday 01:00 in Dubai. It is not yet 08:00
    // there, so it is not due — but the weekday check must not be the thing that refuses it.
    const dubai = weeklyReviewDue(routine(), new Date('2026-09-05T21:00:00.000Z'))
    expect(dubai.localDate).toBe('2026-09-06')
    expect(dubai.reason).toContain(WEEKLY_REVIEW_LOCAL_TIME)

    // The same instant for a routine in UTC is still Saturday, and IS refused on the weekday.
    const utc = weeklyReviewDue(routine({ timezone: 'UTC' }), new Date('2026-09-05T21:00:00.000Z'))
    expect(utc.reason).toContain('not Sunday')
  })

  it('is not due on any other day', () => {
    expect(weeklyReviewDue(routine(), new Date('2026-09-02T04:00:00.000Z')).due).toBe(false)
  })

  it('is not due when this week is already reported', () => {
    const due = weeklyReviewDue(routine({ last_weekly_review_week: WEEK_START }), sundayEightDubai)
    expect(due.due).toBe(false)
    expect(due.reason).toContain('already reported')
  })

  it('IS due when the hint points at an older week', () => {
    expect(weeklyReviewDue(routine({ last_weekly_review_week: '2026-08-24' }), sundayEightDubai).due).toBe(true)
  })

  it('is never due for a paused routine', () => {
    expect(weeklyReviewDue(routine({ status: 'paused' }), sundayEightDubai).due).toBe(false)
  })
})

describe('generating and storing', () => {
  const sunday = new Date('2026-09-06T04:00:00.000Z')

  it('writes the row, stamps the hint, records a run and notifies the owner', async () => {
    const db = seedTypicalWeek()
    const outcome = await generateWeeklyReviewForRoutine(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: sunday,
      notify: true,
    })

    expect(outcome.status).toBe('created')
    expect(db.rows('editorial_weekly_reviews')).toHaveLength(1)
    expect(db.rows('editorial_routines')[0].last_weekly_review_week).toBe(WEEK_START)

    const run = db.rows('editorial_routine_runs')[0]
    expect(run.kind).toBe('weekly_review')
    expect(run.status).toBe('succeeded')

    const note = db.rows('notifications')[0]
    expect(note.type).toBe('weekly_review_ready')
    // The deep link is built by the shared href builder, so the bell and the page cannot disagree
    // about where a review lives.
    expect((note.preview_data as { href: string }).href).toBe(`/w/${WORKSPACE}/today?review=${WEEK_START}`)
  })

  it('a second run for the same week writes nothing and reports already_done', async () => {
    const db = seedTypicalWeek()
    await generateWeeklyReviewForRoutine(fakeClient(db), { routine: routine(), weekStart: WEEK_START, now: sunday })
    const second = await generateWeeklyReviewForRoutine(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: sunday,
    })

    // The UNIQUE index is the claim, not the skip hint — so two crons in one hour produce ONE report.
    expect(second.status).toBe('already_done')
    expect(db.rows('editorial_weekly_reviews')).toHaveLength(1)
    expect(db.rows('editorial_routine_runs')[1].status).toBe('skipped')
  })

  it('replaces the week only when force is passed, and still writes one row', async () => {
    const db = seedTypicalWeek()
    await generateWeeklyReviewForRoutine(fakeClient(db), { routine: routine(), weekStart: WEEK_START, now: sunday })

    const replaced = await generateWeeklyReviewForRoutine(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T09:00:00.000Z'),
      force: true,
      notify: false,
    })

    expect(replaced.status).toBe('replaced')
    expect(db.rows('editorial_weekly_reviews')).toHaveLength(1)
    expect(db.rows('editorial_weekly_reviews')[0].generated_at).toBe('2026-09-06T09:00:00.000Z')
  })

  it('does not notify when the caller said not to', async () => {
    const db = seedTypicalWeek()
    await generateWeeklyReviewForRoutine(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: sunday,
      notify: false,
    })
    // A staff test run must not ring a client's bell for a report they did not ask for.
    expect(db.rows('notifications')).toHaveLength(0)
  })

  it('never drags the skip hint backwards', async () => {
    const db = new FakeSupabase({
      editorial_routines: [routine({ last_weekly_review_week: '2026-09-07' }) as unknown as FakeRow],
      client_workspaces: [{ id: WORKSPACE, archived_at: null }],
    })

    await generateWeeklyReviewForRoutine(fakeClient(db), {
      routine: routine({ last_weekly_review_week: '2026-09-07' }),
      weekStart: WEEK_START,
      now: sunday,
      force: true,
    })

    // A staff rebuild of an older week must not make the hourly cron replay every week since.
    expect(db.rows('editorial_routines')[0].last_weekly_review_week).toBe('2026-09-07')
  })

  it('sweeps every active routine and skips the ones that are not due', async () => {
    const db = seedTypicalWeek()
    db.rows('editorial_routines').push(
      routine({ id: 'routine-2', client_workspace_id: 'ws-2', timezone: 'UTC' }) as unknown as FakeRow,
    )
    db.rows('client_workspaces').push({ id: 'ws-2', archived_at: null })

    const summary = await generateWeeklyReviews(fakeClient(db), { now: sunday })

    // Dubai is at 08:00 and due; UTC is at 04:00 on the same Sunday and is not.
    expect(summary.considered).toBe(1)
    expect(summary.created).toBe(1)
    expect(summary.not_due).toBe(1)
    expect(db.rows('editorial_weekly_reviews')).toHaveLength(1)
  })

  it('one routine’s failure does not end the sweep', async () => {
    const db = seedTypicalWeek()
    db.rows('editorial_routines').push(
      // No workspace row for this one, so `listActiveRoutines`' inner join drops it entirely —
      // the cheapest way to prove the loop survives a routine it cannot use.
      routine({ id: 'routine-3', client_workspace_id: 'ws-missing' }) as unknown as FakeRow,
    )

    const summary = await generateWeeklyReviews(fakeClient(db), { now: sunday })
    expect(summary.created).toBe(1)
    expect(summary.failed).toBe(0)
  })
})

describe('what the card reads back', () => {
  const sunday = new Date('2026-09-06T04:00:00.000Z')

  it('returns the latest review when no week is asked for', async () => {
    const db = seedTypicalWeek()
    await generateWeeklyReviewForRoutine(fakeClient(db), { routine: routine(), weekStart: '2026-08-24', now: sunday })
    await generateWeeklyReviewForRoutine(fakeClient(db), { routine: routine(), weekStart: WEEK_START, now: sunday })

    const latest = await getWeeklyReview(fakeClient(db), { routineId: ROUTINE_ID })
    expect(latest?.week_start).toBe(WEEK_START)

    const named = await getWeeklyReview(fakeClient(db), { routineId: ROUTINE_ID, weekStart: '2026-08-24' })
    expect(named?.week_start).toBe('2026-08-24')

    expect(await listWeeklyReviewWeeks(fakeClient(db), ROUTINE_ID)).toEqual([WEEK_START, '2026-08-24'])
  })

  it('is a state, not an error, when a routine has no review yet', async () => {
    const db = seedTypicalWeek()
    const view = await loadWeeklyReviewView(fakeClient(db), { workspaceId: WORKSPACE })

    expect(view.hasRoutine).toBe(true)
    expect(view.report).toBeNull()
    expect(view.availableWeeks).toEqual([])
  })

  it('reports no routine separately from no review', async () => {
    const db = new FakeSupabase({ client_workspaces: [{ id: WORKSPACE, archived_at: null }] })
    const view = await loadWeeklyReviewView(fakeClient(db), { workspaceId: WORKSPACE })

    expect(view.hasRoutine).toBe(false)
    expect(view.report).toBeNull()
  })

  it('parses a stored report back into the shape the card renders', async () => {
    const db = seedTypicalWeek()
    await generateWeeklyReviewForRoutine(fakeClient(db), { routine: routine(), weekStart: WEEK_START, now: sunday })

    const view = await loadWeeklyReviewView(fakeClient(db), { workspaceId: WORKSPACE })
    expect(view.report?.week.days_confirmed_by_silence).toBe(2)
    expect(view.report?.reach.available).toBe(false)
    expect(view.weekStart).toBe(WEEK_START)
    expect(view.timezone).toBe('Asia/Dubai')
  })
})

describe('the bell’s sentence', () => {
  it('leads with the unread count, the same number the card leads with', () => {
    const db = seedTypicalWeek()
    return buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    }).then((report) => {
      expect(weeklyNotificationMessage(report)).toBe(
        '2 of the 5 days that went out went out without anyone looking.',
      )
    })
  })

  it('says something different when someone answered every card', () => {
    const db = seedTypicalWeek()
    for (const row of db.rows('daily_plans')) {
      if (row.confirmation_kind === 'silence') row.confirmation_kind = 'human'
    }
    return buildWeeklyReview(fakeClient(db), {
      routine: routine(),
      weekStart: WEEK_START,
      now: new Date('2026-09-06T04:00:00.000Z'),
    }).then((report) => {
      expect(weeklyNotificationMessage(report)).toMatch(/someone looked at every one/)
    })
  })
})
