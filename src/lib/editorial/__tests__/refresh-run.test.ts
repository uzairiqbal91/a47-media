import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DailyPlanItemRow, DailyPlanRow, EditorialRoutineRow } from '@/types/database'

import type { MorningPack } from '../morning-pack'
import {
  ApproveRefusedError,
  RefreshRefusedError,
  approveRefreshedItem,
  beginRefresh,
  nextFreeSlot,
  runRefresh,
} from '../refresh-run'
import { OWNER_REFRESHES_PER_DAY, isRefreshing, refreshRecordOf, refreshSince } from '../refresh-state'
import { HELD_REASONS } from '../types'
import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'

/**
 * ENG-1072 — refreshing today's card (Andre, 6 Oct 2026), against the small real database. The
 * replacement SQL (`supersede_for_refresh`) is checked against a real Postgres separately; here a
 * stand-in with the SAME predicate shows what the run and the Approve do around it.
 */

const WS = 'ws-1'
const OWNER = '11111111-1111-4111-8111-111111111111'
/** 08:35 Monday in Dubai — inside the morning window, well before the 11:00 deadline. */
const NOW = new Date('2026-09-07T04:35:00.000Z')
const PLAN_DATE = '2026-09-07'

function routine(over: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: 'routine-1',
    client_workspace_id: WS,
    owner_user_id: OWNER,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00', '17:00', '21:00'],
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
    created_by: OWNER,
    updated_by: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...over,
  } as EditorialRoutineRow
}

function pack(over: Partial<MorningPack> = {}): MorningPack {
  return {
    routineId: 'routine-1',
    workspaceId: WS,
    audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    candidates: [
      {
        id: 'c1',
        title: 'Fuel prices for September',
        summary: 'The new prices apply from Monday.',
        publisher: 'khaleejtimes',
        url: 'https://www.khaleejtimes.com/one',
        tier: 'tier1',
        publishedAt: '2026-09-07T02:00:00.000Z',
        feedArticleId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        // ENG-1025 — two separate reputable outlets, so the two-source gate has nothing to search.
        sources: [
          { url: 'https://www.khaleejtimes.com/one', title: 'Fuel prices for September', publisher: 'khaleejtimes', publishedAt: '2026-09-07T02:00:00.000Z' },
          { url: 'https://www.thenationalnews.com/one', title: 'September fuel prices announced', publisher: 'The National', publishedAt: '2026-09-07T03:00:00.000Z' },
        ],
      },
      {
        id: 'c2',
        title: 'New rules for school buses',
        summary: 'What changes for parents.',
        publisher: 'gulfnews',
        url: 'https://gulfnews.com/two',
        tier: 'tier1',
        publishedAt: '2026-09-07T01:00:00.000Z',
        feedArticleId: null,
        sources: [
          { url: 'https://gulfnews.com/two', title: 'New rules for school buses', publisher: 'gulfnews', publishedAt: '2026-09-07T01:00:00.000Z' },
          { url: 'https://www.khaleejtimes.com/buses', title: 'School bus rules change', publisher: 'khaleejtimes', publishedAt: '2026-09-07T01:30:00.000Z' },
        ],
      },
    ],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: { planDate: PLAN_DATE, weekday: 'Monday', isWeekend: false, holidayNote: null },
    guardrails: {
      beat: 'UAE business',
      bannedBeats: [],
      redLines: [],
      thingsWeNeverDo: [],
      offLimits: [],
      regulated: false,
    },
    scanSummaries: [{ platform: 'x', status: 'found', topics_found: 2 }],
    feedsRead: [],
    unsearchedPlatforms: [],
    candidatesCapped: false,
    maxPieces: 3,
    videoAllowed: true,
    preferClipReel: false,
    feedHealth: { enabled: 2, failing: 0 },
    creditsCharged: 1,
    vendorCalls: 1,
    ...over,
  }
}

const GOOD_RESPONSE = JSON.stringify({
  thin_day: false,
  picks: [
    {
      candidate_id: 'c1',
      headline: 'Fuel prices change on Monday',
      angle: 'What it costs a daily commuter',
      bucket: 'daily_brief',
      format: 'carousel',
      slide_count: 6,
      reason: 'Everyone who drives pays this on Monday morning.',
      scores: { p1: 3, p2: 1, p3: 2, p4: 2, p5: 1, p6: 3, p7: 0 },
      risk_flag: false,
    },
  ],
  backups: [
    {
      candidate_id: 'c2',
      headline: 'School bus rules change',
      bucket: 'daily_brief',
      format: 'carousel',
      reason: 'Parents ask about this every term.',
      scores: { p1: 2, p2: 1, p3: 2, p4: 2, p5: 2, p6: 2, p7: 0 },
      risk_flag: false,
    },
  ],
  rejected: [],
  parked: [],
})


const PLAN_ID = 'plan-1'
/** 16:00 in Dubai — the morning card is long out. */
const LATER = new Date('2026-09-07T12:00:00.000Z')

function planRow(over: Partial<DailyPlanRow> = {}): FakeRow {
  return {
    id: PLAN_ID,
    routine_id: 'routine-1',
    client_workspace_id: WS,
    plan_date: PLAN_DATE,
    timezone: 'Asia/Dubai',
    status: 'confirmed',
    attempt: 1,
    thin_day: false,
    thin_day_reason: null,
    confirmation_kind: 'silence',
    confirmed_by: null,
    confirmed_at: '2026-09-07T07:00:00.000Z',
    deadline_at: '2026-09-07T07:00:00.000Z',
    proposed_at: '2026-09-07T04:40:00.000Z',
    completed_at: null,
    context: {},
    failure_reason: null,
    refreshing_since: null,
    created_at: '2026-09-07T04:35:00.000Z',
    updated_at: '2026-09-07T07:00:00.000Z',
    ...over,
  } as FakeRow
}

let n = 0
function itemRow(over: Partial<DailyPlanItemRow> = {}): FakeRow {
  n += 1
  return {
    id: `item-${n}`,
    plan_id: PLAN_ID,
    client_workspace_id: WS,
    kind: 'pick',
    position: n,
    headline: `Morning story ${n}`,
    reason: 'why',
    sources: [],
    material: {},
    decision: null,
    decided_by: null,
    decided_at: null,
    execution_status: 'queued',
    held_reason: null,
    content_output_id: null,
    agent_task_id: null,
    slot_time: null,
    slot_at: null,
    auto_approved: true,
    risk_flag: false,
    created_at: '2026-09-07T04:40:00.000Z',
    updated_at: '2026-09-07T07:00:00.000Z',
    ...over,
  } as FakeRow
}

/** The migration's predicate, restated for the fake — kept in step by the staging check in the PR. */
const REPLACEABLE_HOLDS = ['no_approval', 'silence_cap', 'risk_flagged_on_silence', 'outlet_trust_pending', 'refresh_awaiting_approval']
function installSupersede(db: FakeSupabase) {
  db.rpcs.supersede_for_refresh = (fake, args) => {
    const keep = new Set((args.p_keep_ids as string[]) ?? [])
    const replaced: string[] = []
    for (const row of fake.rows('daily_plan_items')) {
      if (row.plan_id !== args.p_plan_id || keep.has(row.id as string)) continue
      if (row.kind !== 'pick' && row.kind !== 'backup') continue
      if (!['pending', 'queued', 'held'].includes(row.execution_status as string)) continue
      if (row.content_output_id || row.agent_task_id || row.decided_by || row.swapped_from_item_id) continue
      if (row.held_reason && !REPLACEABLE_HOLDS.includes(row.held_reason as string)) continue
      row.execution_status = 'cancelled'
      if (row.kind === 'pick') row.decision = 'drop'
      row.material = { ...((row.material as object) ?? {}), replaced_by_refresh_at: args.p_at, ...(row.held_reason ? { replaced_held_reason: row.held_reason } : {}) }
      row.held_reason = null
      replaced.push(row.id as string)
    }
    return { data: replaced, error: null }
  }
}

let db: FakeSupabase

function seed(items: FakeRow[] = [], plan: Partial<DailyPlanRow> = {}): FakeSupabase {
  const fake = new FakeSupabase({
    client_workspaces: [{ id: WS, created_by: OWNER, archived_at: null }],
    editorial_routines: [routine() as unknown as FakeRow],
    daily_plans: [planRow(plan)],
    daily_plan_items: items,
  })
  installSupersede(fake)
  return fake
}

beforeEach(() => {
  n = 0
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('beginRefresh — the checks and the lock', () => {
  it('takes the lock, and a second refresh while it runs is refused', async () => {
    db = seed()
    const { plan, lockedAt } = await beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false })
    expect(plan.refreshing_since).toBe(lockedAt)
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false }))
      .rejects.toMatchObject({ code: 'refresh_running' })
  })

  it('a lock older than six minutes is a dead run and is taken over', async () => {
    db = seed([], { refreshing_since: new Date(LATER.getTime() - 7 * 60_000).toISOString() })
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false })).resolves.toBeTruthy()
  })

  it.each([
    ['paused', {}, { status: 'paused' as const }],
    ['planning', { status: 'planning' as const }, {}],
    ['cancelled', { status: 'cancelled' as const }, {}],
    ['use_run_now', { status: 'failed' as const, proposed_at: null }, {}],
  ])('refuses: %s', async (code, plan, routineOver) => {
    db = seed([], plan)
    await expect(beginRefresh(fakeClient(db), { routine: routine(routineOver), now: LATER, byStaff: false }))
      .rejects.toMatchObject({ code })
  })

  it('no card today is refused', async () => {
    db = seed([], { plan_date: '2026-09-06' })
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false }))
      .rejects.toBeInstanceOf(RefreshRefusedError)
  })

  it('an owner gets two a day; staff are not limited', async () => {
    db = seed([], { context: { owner_refreshes: OWNER_REFRESHES_PER_DAY } })
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false }))
      .rejects.toMatchObject({ code: 'refresh_limit' })
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: true })).resolves.toBeTruthy()
  })
})

describe('runRefresh — what the card looks like afterwards', () => {
  async function refresh(items: FakeRow[], options: { pack?: MorningPack; byStaff?: boolean; plan?: Partial<DailyPlanRow> } = {}) {
    db = seed(items, options.plan)
    const begun = await beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: options.byStaff ?? false })
    const assemblePack = vi.fn(async () => options.pack ?? pack())
    const outcome = await runRefresh(fakeClient(db), {
      routine: routine(),
      plan: begun.plan,
      lockedAt: begun.lockedAt,
      now: LATER,
      actorUserId: OWNER,
      byStaff: options.byStaff ?? false,
      deps: { assemblePack, callModel: async () => GOOD_RESPONSE },
    })
    return { outcome, assemblePack, plan: db.row('daily_plans', PLAN_ID)! }
  }

  it('new stories wait for Approve; undecided unmade ones are replaced; made, posted and chosen ones stay', async () => {
    const { outcome, assemblePack, plan } = await refresh([
      itemRow({ headline: 'queued by silence' }),
      itemRow({ headline: 'held, nobody approved', execution_status: 'held', held_reason: HELD_REASONS.noApproval }),
      itemRow({ headline: 'made', execution_status: 'made', content_output_id: 'out-1' }),
      itemRow({ headline: 'posted', execution_status: 'published', content_output_id: 'out-2' }),
      itemRow({ headline: 'kept by a person', decided_by: OWNER, decision: 'keep' }),
      itemRow({ headline: 'being made', execution_status: 'making', agent_task_id: 'task-1' }),
      itemRow({ headline: 'video brief', execution_status: 'held', held_reason: HELD_REASONS.videoBriefForHuman }),
      itemRow({ headline: 'swapped in by a person', kind: 'backup', swapped_from_item_id: 'item-1' }),
    ])
    expect(outcome).toMatchObject({ outcome: 'refreshed', added: 1, replaced: 2 })

    const rows = db.rows('daily_plan_items')
    const byHeadline = (h: string) => rows.find((row) => row.headline === h)!
    expect(byHeadline('queued by silence')).toMatchObject({ execution_status: 'cancelled', decision: 'drop' })
    expect(byHeadline('held, nobody approved')).toMatchObject({ execution_status: 'cancelled' })
    for (const kept of ['made', 'posted', 'kept by a person', 'being made', 'video brief', 'swapped in by a person']) {
      expect(byHeadline(kept).execution_status).not.toBe('cancelled')
    }
    const added = rows.filter((row) => row.held_reason === HELD_REASONS.refreshAwaitingApproval)
    expect(added).toHaveLength(1)
    // Held, with no slot yet: no confirmation path and no sweep reads a held story.
    expect(added[0]).toMatchObject({ kind: 'pick', execution_status: 'held', slot_time: null, slot_at: null })

    // Only posts since the last card, and the scans charged under the refresh's own key.
    const packInput = (assemblePack.mock.calls[0] as unknown[])[1] as { refresh: { since: Date; key: string }; io: { recentPicks: string[] } }
    expect(packInput.refresh.since.toISOString()).toBe('2026-09-07T04:40:00.000Z')
    // The scan charge key is this refresh's own lock instant: unique even after a crash.
    expect(packInput.refresh.key).toBe(LATER.toISOString())
    // Never offered again: every story already on today's card.
    expect(packInput.io.recentPicks).toEqual(expect.arrayContaining(['queued by silence', 'posted']))

    expect(plan.refreshing_since).toBeNull()
    expect(refreshRecordOf(plan as never)).toMatchObject({ refresh_count: 1, owner_refreshes: 1, last_card_at: LATER.toISOString() })
    expect(db.rows('daily_plan_events').find((e) => e.event_type === 'refreshed')?.payload).toMatchObject({ counted: true })
  })

  it('nothing new leaves the card as it was and does not count', async () => {
    const { outcome, plan } = await refresh([itemRow({ headline: 'stays' })], { pack: pack({ candidates: [] }) })
    expect(outcome).toEqual({ outcome: 'nothing_new' })
    expect(db.rows('daily_plan_items').find((r) => r.headline === 'stays')?.execution_status).toBe('queued')
    expect(refreshRecordOf(plan as never)).toMatchObject({ refresh_count: 1, owner_refreshes: 0 })
    expect(refreshRecordOf(plan as never).last_refresh).toMatchObject({ outcome: 'nothing_new' })
    expect(plan.refreshing_since).toBeNull()
  })

  it('a staff refresh is not counted against the owner', async () => {
    const { plan } = await refresh([], { byStaff: true })
    expect(refreshRecordOf(plan as never)).toMatchObject({ refresh_count: 1, owner_refreshes: 0 })
  })

  it('a refresh that throws records it, keeps the card, and still releases the lock', async () => {
    db = seed([itemRow({ headline: 'stays' })])
    const begun = await beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false })
    const outcome = await runRefresh(fakeClient(db), {
      routine: routine(), plan: begun.plan, lockedAt: begun.lockedAt, now: LATER, actorUserId: OWNER, byStaff: false,
      deps: { assemblePack: async () => { throw new Error('apify down') }, callModel: async () => GOOD_RESPONSE },
    })
    expect(outcome).toMatchObject({ outcome: 'failed' })
    const plan = db.row('daily_plans', PLAN_ID)!
    expect(plan.refreshing_since).toBeNull()
    expect(refreshRecordOf(plan as never)).toMatchObject({ owner_refreshes: 0, last_refresh: { outcome: 'failed' } })
    expect(db.rows('daily_plan_items').find((r) => r.headline === 'stays')?.execution_status).toBe('queued')
  })

  it('the second refresh reads from the first one, not from the morning', async () => {
    const first = await refresh([])
    expect(first.outcome.outcome).toBe('refreshed')
    expect(refreshSince(db.row('daily_plans', PLAN_ID) as never).toISOString()).toBe(LATER.toISOString())
  })
})

describe('approveRefreshedItem — a person says yes', () => {
  const waiting = (over: Partial<DailyPlanItemRow> = {}) =>
    itemRow({ execution_status: 'held', held_reason: HELD_REASONS.refreshAwaitingApproval, auto_approved: false, ...over })

  it('takes the next free posting time today, as a person\'s own approval', async () => {
    db = seed([itemRow({ slot_time: '17:00:00', execution_status: 'made' }), waiting()])
    const result = await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-2', actorUserId: OWNER, now: LATER })
    // 16:00 Dubai: 13:00 has passed and 17:00 is taken, so 21:00.
    expect(result).toMatchObject({ slotAt: '2026-09-07T17:00:00.000Z', waitingFor: 'nothing' })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({
      execution_status: 'queued', held_reason: null, decision: 'keep', decided_by: OWNER, auto_approved: false, slot_time: '21:00',
    })
  })

  it('ENG-1030: approving a refreshed VIDEO story keeps the video held until a person watches it', async () => {
    db = seed([waiting({ format: 'clip_reel', video_approved_at: null })])
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched, decision: 'keep', decided_by: OWNER,
    })
  })

  it('with no posting time left it is still approved, with no slot — made and left for the person', async () => {
    db = seed([waiting()])
    const late = new Date('2026-09-07T18:00:00.000Z')
    const result = await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: late })
    expect(result.slotAt).toBeNull()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued', slot_at: null })
  })

  it('a website still unanswered keeps it held for that question; one refused blocks it', async () => {
    db = seed([waiting({ material: { pending_outlets: [{ host: 'gulfbuzz.com', publisher: 'gulfbuzz.com', url: 'https://gulfbuzz.com/x' }] } })])
    const result = await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    expect(result.waitingFor).toBe('outlet_answer')
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.outletTrustPending, decided_by: OWNER })

    n = 0
    db = seed([waiting({ material: { pending_outlets: [{ host: 'gulfbuzz.com', publisher: 'g', url: 'https://gulfbuzz.com/x' }] } })])
    db.rows('editorial_outlet_trust').push({ client_workspace_id: WS, host: 'gulfbuzz.com', trusted: false })
    await expect(approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER }))
      .rejects.toMatchObject({ code: 'outlet_refused' })
  })

  it('only a story that is waiting, on today\'s live card, with the routine running', async () => {
    db = seed([itemRow()])
    await expect(approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER }))
      .rejects.toBeInstanceOf(ApproveRefusedError)
    n = 0
    db = seed([waiting()], { status: 'cancelled' })
    await expect(approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER }))
      .rejects.toMatchObject({ code: 'cancelled' })
    n = 0
    db = seed([waiting()])
    await expect(approveRefreshedItem(fakeClient(db), { routine: routine({ status: 'paused' }), itemId: 'item-1', actorUserId: OWNER, now: LATER }))
      .rejects.toMatchObject({ code: 'paused' })
  })

  it('a card the completion sweep closed is reopened, so the piece is followed out', async () => {
    db = seed([waiting()], { status: 'completed' })
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    expect(db.row('daily_plans', PLAN_ID)?.status).toBe('executing')
  })
})

describe('helpers', () => {
  it('nextFreeSlot skips passed and taken times', () => {
    const plan = { timezone: 'Asia/Dubai', plan_date: PLAN_DATE }
    const slots = { slot_times: ['13:00:00', '17:00:00', '21:00:00'] }
    expect(nextFreeSlot(slots, plan, [], LATER)?.time).toBe('17:00:00')
    expect(nextFreeSlot(slots, plan, [{ kind: 'pick', execution_status: 'made', slot_time: '17:00:00' }], LATER)?.time).toBe('21:00:00')
    expect(nextFreeSlot(slots, plan, [{ kind: 'pick', execution_status: 'cancelled', slot_time: '17:00:00' }], LATER)?.time).toBe('17:00:00')
    expect(nextFreeSlot(slots, plan, [], new Date('2026-09-07T18:00:00.000Z'))).toBeNull()
  })

  it('isRefreshing is false for no lock and for a stale one', () => {
    expect(isRefreshing({ refreshing_since: null }, LATER)).toBe(false)
    expect(isRefreshing({ refreshing_since: LATER.toISOString() }, LATER)).toBe(true)
    expect(isRefreshing({ refreshing_since: new Date(LATER.getTime() - 7 * 60_000).toISOString() }, LATER)).toBe(false)
  })
})

describe('review round 1 (6 Oct)', () => {
  const waiting = (over: Partial<DailyPlanItemRow> = {}) =>
    itemRow({ execution_status: 'held', held_reason: HELD_REASONS.refreshAwaitingApproval, auto_approved: false, ...over })

  it('the allowance is re-read on the locked row: a refresh that just finished counts', async () => {
    db = seed()
    // Between the first read and the lock, an earlier refresh recorded the owner's second refresh.
    const original = db.from.bind(db)
    let reads = 0
    ;(db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      if (table === 'daily_plans' && ++reads === 2) {
        const row = db.row('daily_plans', PLAN_ID)!
        row.context = { owner_refreshes: OWNER_REFRESHES_PER_DAY }
      }
      return original(table)
    }
    await expect(beginRefresh(fakeClient(db), { routine: routine(), now: LATER, byStaff: false }))
      .rejects.toMatchObject({ code: 'refresh_limit' })
    expect(db.row('daily_plans', PLAN_ID)?.refreshing_since).toBeNull()
  })

  it('approving on an EMPTY card while a website is unanswered still reopens it, so the answer can release it', async () => {
    db = seed([waiting({ material: { pending_outlets: [{ host: 'gulfbuzz.com', publisher: 'g', url: 'https://gulfbuzz.com/x' }] } })], { status: 'empty' })
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    expect(db.row('daily_plans', PLAN_ID)?.status).toBe('executing')
  })

  it('a second approval takes the next free time, not the first one\'s', async () => {
    db = seed([waiting(), waiting()])
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    const first = db.row('daily_plan_items', 'item-1')!
    const second = db.row('daily_plan_items', 'item-2')!
    second.execution_status = 'held'
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-2', actorUserId: OWNER, now: LATER })
    expect(first.slot_time).not.toBe(db.row('daily_plan_items', 'item-2')?.slot_time)
  })
})

describe('review round 2 (6 Oct): two Approves at the same moment', () => {
  it('the later decision moves when both took the same free time', async () => {
    // item-2 was approved first and already sits at 17:00; item-1 (lower id) read 17:00 as free too.
    db = seed([
      itemRow({ execution_status: 'held', held_reason: HELD_REASONS.refreshAwaitingApproval }),
      itemRow({ execution_status: 'queued', decided_by: OWNER, decided_at: '2026-09-07T11:59:00.000Z', slot_time: '17:00:00', slot_at: '2026-09-07T13:00:00.000Z' }),
    ])
    // Hide item-2's slot from item-1's first read, as a concurrent Approve would.
    const original = db.from.bind(db)
    const rival = db.row('daily_plan_items', 'item-2')!
    let itemCalls = 0
    ;(db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      if (table === 'daily_plan_items') {
        itemCalls += 1
        // Calls 1–2 are Approve's own reads (the item, then the card): the rival's time is not
        // there yet. From the clash check on, it is.
        rival.slot_time = itemCalls <= 2 ? null : '17:00:00'
      }
      return original(table)
    }
    await approveRefreshedItem(fakeClient(db), { routine: routine(), itemId: 'item-1', actorUserId: OWNER, now: LATER })
    const one = db.row('daily_plan_items', 'item-1')!
    expect(String(one.slot_time).slice(0, 5)).not.toBe('17:00')
  })
})
