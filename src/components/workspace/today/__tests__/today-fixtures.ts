import type {
  DailyPlanItemRow,
  DailyPlanRow,
  EditorialRoutineRow,
} from '@/types/database'
import type { TodayView } from '@/lib/editorial/today-view'

/**
 * ENG-533 (ENG-529 U3) — the card's test fixtures, built from the REAL row types.
 *
 * Typed as `DailyPlanItemRow` rather than as a hand-written subset on purpose. A fixture shaped
 * the way the reader guesses checks nothing: a component reading `item.risk_note` against a fixture
 * that never carried the key would pass whatever the component did with it. Making the compiler
 * demand every column means a fixture cannot quietly drift from what PostgREST returns.
 */

export const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
export const ROUTINE_ID = '22222222-2222-2222-2222-222222222222'
export const PLAN_ID = '33333333-3333-3333-3333-333333333333'
export const USER_ID = '44444444-4444-4444-4444-444444444444'

export function routine(patch: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: ROUTINE_ID,
    client_workspace_id: WORKSPACE_ID,
    owner_user_id: USER_ID,
    status: 'active',
    timezone: 'Asia/Dubai',
    morning_time: '08:30:00',
    deadline_time: '11:00:00',
    slot_times: ['13:00:00', '17:00:00', '21:00:00'],
    max_pieces: 3,
    silence_cap: 3,
    deadline_silence_action: 'publish',
    publish_enabled: true,
    platforms: ['instagram'],
    scan_platforms: ['x', 'reddit'],
    format_preferences: { prefer_clip_reel: true },
    off_limits: {},
    cleared_footage_accounts: [],
    weekend_max_pieces: 2,
    audience_label: null,
    audience_region: null,
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: USER_ID,
    updated_by: null,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...patch,
  }
}

export function plan(patch: Partial<DailyPlanRow> = {}): DailyPlanRow {
  return {
    id: PLAN_ID,
    routine_id: ROUTINE_ID,
    client_workspace_id: WORKSPACE_ID,
    plan_date: '2026-09-05',
    timezone: 'Asia/Dubai',
    status: 'proposed',
    attempt: 1,
    thin_day: false,
    thin_day_reason: null,
    confirmation_kind: null,
    confirmed_by: null,
    confirmed_at: null,
    deadline_at: '2026-09-05T07:00:00.000Z',
    proposed_at: '2026-09-05T04:35:00.000Z',
    completed_at: null,
    context: {},
    failure_reason: null,
    created_at: '2026-09-05T04:30:00.000Z',
    updated_at: '2026-09-05T04:35:00.000Z',
    ...patch,
  }
}

export function item(patch: Partial<DailyPlanItemRow> & { id: string }): DailyPlanItemRow {
  return {
    plan_id: PLAN_ID,
    client_workspace_id: WORKSPACE_ID,
    kind: 'pick',
    position: 1,
    headline: 'A headline',
    angle: null,
    bucket: 'daily_brief',
    format: 'carousel',
    slide_count: 7,
    slot_time: '13:00:00',
    slot_at: '2026-09-05T09:00:00.000Z',
    sources: [],
    reason: 'It is the story our readers will ask us about.',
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
    video_approved_at: null,
    video_approved_by: null,
    approval_taken_back_at: null,
    approval_taken_back_by: null,
    created_at: '2026-09-05T04:35:00.000Z',
    updated_at: '2026-09-05T04:35:00.000Z',
    ...patch,
  }
}

export function view(patch: Partial<TodayView> = {}): TodayView {
  const items = patch.today?.items ?? [
    item({
      id: 'pick-1',
      position: 1,
      headline: 'UAE banks told to publish fee tables in full',
      reason: 'Every client of ours has a fee page that this rule changes.',
      sources: [
        { title: 'Banks told to publish fees', url: 'https://example.com/a', publisher: 'The National' },
      ],
    }),
    item({
      id: 'pick-2',
      position: 2,
      headline: 'A second story about a named family',
      reason: 'It is the most-read business story this morning.',
      risk_flag: true,
      risk_note: 'names a private family',
      slot_time: '17:00:00',
      format: 'clip_reel',
      slide_count: null,
    }),
    item({
      id: 'backup-1',
      kind: 'backup',
      position: 1,
      headline: 'A researched backup',
      reason: 'Solid, but it is not moving today.',
      // ENG-554 — a backup carries sources exactly as a pick does (`morning-validate.ts` calls
      // `sourcesForCandidate` for every kind). Empty here would let the swap-links test pass
      // against a card that renders nothing.
      sources: [
        { title: 'The backup story', url: 'https://example.com/backup', publisher: 'Gulf News' },
      ],
      slot_time: null,
      slot_at: null,
    }),
    item({
      id: 'rejected-1',
      kind: 'rejected',
      position: 1,
      headline: 'A story only one outlet carries',
      reason: 'n/a',
      // G2 source-strength, not G1. The reason below describes SOURCING, and pairing it with G1
      // (news-not-opinion) is how this fixture agreed with a label map that had the whole
      // vocabulary shifted by a gate — a fixture spelled the way the reader guesses checks nothing.
      rejection_gate: 'G2',
      rejection_reason: 'Only one outlet has it and it names no source.',
      sources: [
        { title: 'The passed-over story', url: 'https://example.com/rejected', publisher: 'Khaleej Times' },
      ],
      slot_time: null,
      slot_at: null,
      format: null,
      slide_count: null,
    }),
    item({
      id: 'parked-1',
      kind: 'parked',
      position: 1,
      headline: 'A story held for Thursday',
      reason: 'Better on the day the rule starts.',
      sources: [
        { title: 'The parked story', url: 'https://example.com/parked', publisher: 'Zawya' },
      ],
      slot_time: null,
      slot_at: null,
      format: null,
      slide_count: null,
    }),
  ]

  return {
    routine: routine(),
    planDate: '2026-09-05',
    historical: false,
    fromFallback: false,
    today: { plan: plan(), items, events: [] },
    preview: { willPublish: 1, willHold: 1, heldItemIds: ['pick-2'] },
    confirmedByName: null,
    instagramConnected: true,
    feedHealth: { enabled: 3, failing: 0, unreadable: false, firstError: null },
    history: [],
    ...patch,
  }
}
