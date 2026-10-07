import { FakeSupabase, fakeClient, type FakeRow } from '@/lib/editorial/__tests__/fake-supabase'
import { createSweepContext, type SweepContext } from '../sweep-context'

/**
 * ENG-534 / ENG-537 — a small world for the sweep tests.
 *
 * ── Why a seeded database and not mocks ──
 * Every promise these sweeps make is a COMPARE-AND-SET: "two ticks cannot dispatch the same piece",
 * "a late publish loses", "a repair only touches items the first run never reached". None of those
 * is an assertion about arguments a mock was called with — they are assertions about what happens
 * when two writers race one row. `FakeSupabase` (U1's) applies filters for real and enforces the
 * migration's UNIQUE constraints, so a test here fails when the `.eq()` chain is wrong rather than
 * agreeing with whatever the implementation did.
 *
 * NOT a test file: vitest's `include` is `*.{test,spec}.ts`.
 */

export const WS = '11111111-1111-4111-8111-111111111111'
export const OWNER = '22222222-2222-4222-8222-222222222222'
export const CLIENT = '33333333-3333-4333-8333-333333333333'
export const ROUTINE = '44444444-4444-4444-8444-444444444444'

/** A fixed instant every test measures against. 2026-09-06 12:00 UTC. */
export const NOW = new Date('2026-09-06T12:00:00.000Z')

export function routineRow(overrides: FakeRow = {}): FakeRow {
  return {
    id: ROUTINE,
    client_workspace_id: WS,
    owner_user_id: OWNER,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00:00', '17:00:00', '21:00:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    weekend_max_pieces: 2,
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x', 'reddit'],
    format_preferences: { prefer_clip_reel: true },
    off_limits: {},
    cleared_footage_accounts: [{ platform: 'instagram', handle: 'gulfnews' }],
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: OWNER,
    updated_by: OWNER,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...overrides,
  }
}

export function planRow(overrides: FakeRow = {}): FakeRow {
  return {
    id: 'plan-1',
    routine_id: ROUTINE,
    client_workspace_id: WS,
    plan_date: '2026-09-06',
    timezone: 'Asia/Dubai',
    status: 'proposed',
    attempt: 1,
    thin_day: false,
    thin_day_reason: null,
    confirmation_kind: null,
    confirmed_by: null,
    confirmed_at: null,
    // 11:00 Dubai on 2026-09-06 — an hour before NOW.
    deadline_at: '2026-09-06T07:00:00.000Z',
    proposed_at: '2026-09-06T04:30:00.000Z',
    completed_at: null,
    context: {},
    failure_reason: null,
    created_at: '2026-09-06T04:30:00.000Z',
    updated_at: '2026-09-06T04:30:00.000Z',
    ...overrides,
  }
}

export function itemRow(overrides: FakeRow = {}): FakeRow {
  return {
    id: 'item-1',
    plan_id: 'plan-1',
    client_workspace_id: WS,
    kind: 'pick',
    position: 1,
    headline: 'Dubai port fees rise 12 percent',
    angle: 'What the increase does to a small importer’s monthly costs.',
    bucket: 'gcc_hustle',
    format: 'carousel',
    slide_count: 7,
    slot_time: '13:00:00',
    // 13:00 Dubai — an hour before NOW.
    slot_at: '2026-09-06T09:00:00.000Z',
    sources: [
      { title: 'Port fees rise', url: 'https://www.thenationalnews.com/business/port-fees', publisher: 'The National' },
    ],
    reason: 'Every importer we write for pays these fees.',
    scores: null,
    risk_flag: false,
    risk_note: null,
    material: {},
    rejection_gate: null,
    rejection_reason: null,
    decision: null,
    swapped_with_item_id: null,
    swapped_from_item_id: null,
    decided_by: null,
    decided_at: null,
    auto_approved: false,
    execution_status: 'pending',
    held_reason: null,
    content_output_id: null,
    agent_task_id: null,
    format_delivered: null,
    made_at: null,
    publish_scheduled_at: null,
    published_at: null,
    post_id: null,
    published_url: null,
    failure_reason: null,
    created_at: '2026-09-06T04:30:00.000Z',
    updated_at: '2026-09-06T04:30:00.000Z',
    ...overrides,
  }
}

export interface WorldSeed {
  /** ENG-1032 — `editorial_reels` rows (the morning's prepared videos). */
  reels?: FakeRow[]
  workspaces?: FakeRow[]
  routines?: FakeRow[]
  plans?: FakeRow[]
  items?: FakeRow[]
  agentTasks?: FakeRow[]
  runs?: FakeRow[]
  contentOutputs?: FakeRow[]
  renderVariants?: FakeRow[]
  posts?: FakeRow[]
  /** ENG-892 — the workspace's lessons (`workspace_learning_rules`). */
  lessons?: FakeRow[]
  regulated?: boolean
}

export function buildDb(seed: WorldSeed = {}): FakeSupabase {
  return new FakeSupabase({
    client_workspaces: seed.workspaces ?? [{ id: WS, archived_at: null, created_by: OWNER }],
    editorial_routines: seed.routines ?? [routineRow()],
    daily_plans: seed.plans ?? [],
    daily_plan_items: seed.items ?? [],
    daily_plan_events: [],
    editorial_routine_runs: [],
    notifications: [],
    agent_tasks: seed.agentTasks ?? [],
    runs: seed.runs ?? [],
    content_outputs: seed.contentOutputs ?? [],
    content_render_variants: seed.renderVariants ?? [],
    content_output_posts: seed.posts ?? [],
    workspace_learning_rules: seed.lessons ?? [],
    editorial_reels: seed.reels ?? [],
    compliance_workspace_config: seed.regulated
      ? [{ id: 'cfg-1', client_workspace_id: WS, jurisdiction: 'UAE' }]
      : [],
  })
}

/** A context whose clock never advances, so no slice is ever spent mid-test. */
export async function buildContext(db: FakeSupabase, now: Date = NOW): Promise<SweepContext> {
  return createSweepContext({ service: fakeClient(db), now, clock: () => 0 })
}

/** Every event of a type, oldest first. */
export function eventsOfType(db: FakeSupabase, eventType: string): FakeRow[] {
  return db.rows('daily_plan_events').filter((row) => row.event_type === eventType)
}

export function notifications(db: FakeSupabase): FakeRow[] {
  return db.rows('notifications')
}

export { FakeSupabase, fakeClient }
export type { FakeRow }
