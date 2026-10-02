import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EditorialRoutineRow } from '@/types/database'

import {
  MIN_MS_PER_ROUTINE,
  SWEEP_BUDGET_MS,
  isDueThisMinute,
  reapStalePlanning,
  runMorningSweep,
} from '../morning-sweep'
import { STALE_PLANNING_MS } from '../types'
import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'

/**
 * ENG-532 — which routines plan a day this minute, and what frees a stuck one.
 *
 * Every clock in here is injected. Vercel crons fire in UTC and are not serialised, so the two
 * things worth pinning are (a) "is it 08:30 where this client lives", computed in the routine's own
 * zone, and (b) that the sweep stops starting routines it cannot finish.
 */

const WS_A = 'ws-a'
const WS_B = 'ws-b'
const OWNER = '11111111-1111-4111-8111-111111111111'

/** 08:35 Monday in Dubai (UTC+4) — inside a 08:30 routine's 30-minute window. */
const IN_WINDOW = new Date('2026-09-07T04:35:00.000Z')
/** 09:05 Dubai — past the window's half-open upper bound. */
const PAST_WINDOW = new Date('2026-09-07T05:05:00.000Z')

function routineRow(over: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: 'routine-a',
    client_workspace_id: WS_A,
    owner_user_id: OWNER,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: [],
    format_preferences: {},
    off_limits: {},
    cleared_footage_accounts: [],
    weekend_max_pieces: 2,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: OWNER,
    updated_by: null,
    created_at: IN_WINDOW.toISOString(),
    updated_at: IN_WINDOW.toISOString(),
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...over,
  } as EditorialRoutineRow
}

describe('isDueThisMinute', () => {
  it('is due inside the 30-minute window in the routine\'s OWN zone', () => {
    expect(isDueThisMinute(routineRow(), IN_WINDOW)).toBe(true)
  })

  it('is not due once the window has closed', () => {
    expect(isDueThisMinute(routineRow(), PAST_WINDOW)).toBe(false)
  })

  it('is not due once today has already been planned', () => {
    // `last_morning_run_date` holds a LOCAL date. Comparing against a UTC "today" would let a Gulf
    // routine skip its own morning for the four hours either side of midnight.
    expect(isDueThisMinute(routineRow({ last_morning_run_date: '2026-09-07' }), IN_WINDOW)).toBe(false)
    expect(isDueThisMinute(routineRow({ last_morning_run_date: '2026-09-06' }), IN_WINDOW)).toBe(true)
  })

  it('is never due for a paused routine', () => {
    expect(isDueThisMinute(routineRow({ status: 'paused' }), IN_WINDOW)).toBe(false)
  })

  it('a routine in a different zone is due at ITS 08:30, not ours', () => {
    // 08:35 in London on the same instant is 11:35 in Dubai, so exactly one of these is due.
    const london = routineRow({ id: 'routine-london', timezone: 'Europe/London' })
    const at0835London = new Date('2026-09-07T07:35:00.000Z')
    expect(isDueThisMinute(london, at0835London)).toBe(true)
    expect(isDueThisMinute(routineRow(), at0835London)).toBe(false)
  })
})

describe('reapStalePlanning', () => {
  let db: FakeSupabase

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db = new FakeSupabase()
  })

  function planning(over: FakeRow = {}): FakeRow {
    return {
      id: 'plan-stuck',
      routine_id: 'routine-a',
      client_workspace_id: WS_A,
      plan_date: '2026-09-07',
      timezone: 'Asia/Dubai',
      status: 'planning',
      attempt: 1,
      deadline_at: '2026-09-07T07:00:00.000Z',
      proposed_at: null,
      context: {},
      updated_at: new Date(IN_WINDOW.getTime() - STALE_PLANNING_MS - 60_000).toISOString(),
      ...over,
    }
  }

  it('fails a plan that has sat in planning past the stale window', async () => {
    db.tables.daily_plans = [planning()]

    const reaped = await reapStalePlanning(fakeClient(db), IN_WINDOW)

    expect(reaped).toBe(1)
    const plan = db.row('daily_plans', 'plan-stuck')
    // `failed` is the ONE status `claimPlanForDate` can reclaim, so the day is freed rather than
    // permanently blocked by its own UNIQUE claim.
    expect(plan?.status).toBe('failed')
    expect(String(plan?.failure_reason)).toMatch(/stopped without finishing/)
  })

  it('leaves a run that is still making progress alone', async () => {
    // `updated_at`, not `created_at`: a run that is working touches the row, and reaping a live run
    // would put two morning runs on one plan.
    db.tables.daily_plans = [planning({ updated_at: new Date(IN_WINDOW.getTime() - 60_000).toISOString() })]

    expect(await reapStalePlanning(fakeClient(db), IN_WINDOW)).toBe(0)
    expect(db.row('daily_plans', 'plan-stuck')?.status).toBe('planning')
  })

  it('never touches a plan that already proposed', async () => {
    db.tables.daily_plans = [planning({ status: 'proposed', proposed_at: IN_WINDOW.toISOString() })]

    expect(await reapStalePlanning(fakeClient(db), IN_WINDOW)).toBe(0)
    expect(db.row('daily_plans', 'plan-stuck')?.status).toBe('proposed')
  })
})

describe('runMorningSweep', () => {
  let db: FakeSupabase

  function seed(routines: FakeRow[]): FakeSupabase {
    return new FakeSupabase({
      client_workspaces: [
        { id: WS_A, created_by: OWNER, archived_at: null },
        { id: WS_B, created_by: OWNER, archived_at: null },
      ],
      editorial_routines: routines,
    })
  }

  function routineSeed(id: string, workspaceId: string, over: FakeRow = {}): FakeRow {
    return {
      id,
      client_workspace_id: workspaceId,
      owner_user_id: OWNER,
      status: 'active',
      timezone: 'Asia/Dubai',
      morning_time: '08:30:00',
      deadline_time: '11:00:00',
      slot_times: ['13:00'],
      max_pieces: 3,
      scan_platforms: [],
      last_morning_run_date: null,
      ...over,
    }
  }

  const THIN_PACK = {
    routineId: 'r',
    workspaceId: WS_A,
    audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    candidates: [],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: { planDate: '2026-09-07', weekday: 'Monday', isWeekend: false, holidayNote: null },
    guardrails: { beat: null, bannedBeats: [], redLines: [], thingsWeNeverDo: [], offLimits: [], regulated: false },
    scanSummaries: [],
    maxPieces: 3,
    videoAllowed: true,
    feedHealth: { enabled: 0, failing: 0 },
    creditsCharged: 0,
    vendorCalls: 1,
  }

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('runs every due routine and stamps last_morning_run_date after a claim succeeds', async () => {
    db = seed([routineSeed('routine-a', WS_A), routineSeed('routine-b', WS_B)])

    const summary = await runMorningSweep(fakeClient(db), {
      now: IN_WINDOW,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary).toMatchObject({ considered: 2, empty: 2, deferred: 0, failed: 0, skipped_idle: false })
    expect(db.rows('editorial_routines').map((row) => row.last_morning_run_date)).toEqual([
      '2026-09-07',
      '2026-09-07',
    ])
  })

  it('skips a routine outside its window entirely', async () => {
    db = seed([routineSeed('routine-a', WS_A, { morning_time: '06:00:00' })])

    const summary = await runMorningSweep(fakeClient(db), {
      now: IN_WINDOW,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary.considered).toBe(0)
    expect(summary.skipped_idle).toBe(true)
    expect(db.rows('daily_plans')).toHaveLength(0)
  })

  it('marks skipped_idle when nothing is due and nothing is stuck planning', async () => {
    db = seed([
      routineSeed('routine-a', WS_A, {
        morning_time: '06:00:00',
        last_morning_run_date: '2026-09-07',
      }),
    ])

    const summary = await runMorningSweep(fakeClient(db), {
      now: PAST_WINDOW,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary).toMatchObject({
      considered: 0,
      reaped: 0,
      skipped_idle: true,
      proposed: 0,
      empty: 0,
    })
    expect(db.rows('daily_plans')).toHaveLength(0)
  })

  it('still reaps a stale planning row outside the morning window (not an idle skip)', async () => {
    db = seed([routineSeed('routine-a', WS_A, { morning_time: '06:00:00' })])
    db.tables.daily_plans = [
      {
        id: 'plan-stuck',
        routine_id: 'routine-a',
        client_workspace_id: WS_A,
        plan_date: '2026-09-07',
        timezone: 'Asia/Dubai',
        status: 'planning',
        attempt: 1,
        deadline_at: '2026-09-07T07:00:00.000Z',
        proposed_at: null,
        context: {},
        updated_at: new Date(PAST_WINDOW.getTime() - STALE_PLANNING_MS - 1).toISOString(),
      },
    ]

    const summary = await runMorningSweep(fakeClient(db), {
      now: PAST_WINDOW,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary.skipped_idle).toBe(false)
    expect(summary.reaped).toBe(1)
    expect(summary.considered).toBe(0)
    expect(db.row('daily_plans', 'plan-stuck')?.status).toBe('failed')
  })

  it('DEFERS a routine it cannot finish rather than starting one that will be killed', async () => {
    db = seed([routineSeed('routine-a', WS_A), routineSeed('routine-b', WS_B)])

    // The clock jumps past the safe threshold after the first routine, exactly as a real sweep's
    // would after a run of two live searches.
    // Call 1 is `startedAt`, call 2 is the first routine's budget check (still fresh), call 3 is
    // the second routine's — by which point the first run has eaten the budget.
    let ticks = 0
    const clock = () => {
      ticks += 1
      return ticks <= 2 ? 0 : SWEEP_BUDGET_MS - MIN_MS_PER_ROUTINE + 1
    }

    const summary = await runMorningSweep(fakeClient(db), {
      now: IN_WINDOW,
      clock,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary.considered).toBe(2)
    expect(summary.deferred).toBe(1)
    // Deferred is NOT failed: the window is 30 minutes wide and the next invocation is 60 seconds
    // away with a full budget.
    expect(summary.failed).toBe(0)
    expect(db.rows('daily_plans')).toHaveLength(1)
  })

  it('reaps before it plans, so a crashed attempt can be reclaimed in the same minute', async () => {
    db = seed([routineSeed('routine-a', WS_A)])
    db.tables.daily_plans = [
      {
        id: 'plan-stuck',
        routine_id: 'routine-a',
        client_workspace_id: WS_A,
        plan_date: '2026-09-07',
        timezone: 'Asia/Dubai',
        status: 'planning',
        attempt: 1,
        deadline_at: '2026-09-07T07:00:00.000Z',
        proposed_at: null,
        context: {},
        updated_at: new Date(IN_WINDOW.getTime() - STALE_PLANNING_MS - 1).toISOString(),
      },
    ]

    const summary = await runMorningSweep(fakeClient(db), {
      now: IN_WINDOW,
      deps: { assemblePack: async () => THIN_PACK as never },
    })

    expect(summary.reaped).toBe(1)
    // The same invocation then reclaimed the freed day rather than waiting until tomorrow.
    expect(summary.empty).toBe(1)
    expect(db.rows('daily_plans')).toHaveLength(1)
    expect(db.row('daily_plans', 'plan-stuck')?.attempt).toBe(2)
  })

  it('one routine throwing does not end the sweep for the others', async () => {
    db = seed([routineSeed('routine-a', WS_A), routineSeed('routine-b', WS_B)])

    let call = 0
    const summary = await runMorningSweep(fakeClient(db), {
      now: IN_WINDOW,
      deps: {
        assemblePack: async () => {
          call += 1
          if (call === 1) throw new Error('the feed reader exploded')
          return THIN_PACK as never
        },
      },
    })

    expect(summary.failed).toBe(1)
    expect(summary.empty).toBe(1)
  })
})
