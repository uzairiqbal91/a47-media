import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

import type { EditorialRoutineRow } from '@/types/database'

import { FakeSupabase, fakeClient } from './fake-supabase'
import { diffRoutineSettings, recordRoutineChanges } from '../routine-history'

/**
 * ENG-560 — the routine's change history.
 *
 * The property that matters most is the NEGATIVE one: the setup screen submits every answer on
 * every save, so a history that recorded "the patch contained this key" rather than "this value
 * changed" would stamp twenty rows every time a client opened their settings and pressed save. A
 * history nobody can read is not better than no history.
 */

const ROUTINE_ID = '11111111-1111-4111-8111-111111111111'
const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222'
const ACTOR_ID = '33333333-3333-4333-8333-333333333333'

function routineRow(patch: Partial<EditorialRoutineRow> = {}): EditorialRoutineRow {
  return {
    id: ROUTINE_ID,
    client_workspace_id: WORKSPACE_ID,
    owner_user_id: ACTOR_ID,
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
    off_limits: {
      war_conflict: true,
      politics_elections: true,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    },
    cleared_footage_accounts: [],
    paused_at: null,
    paused_by: null,
    pause_reason: null,
    created_by: ACTOR_ID,
    updated_by: ACTOR_ID,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
    last_morning_run_date: null,
    last_weekly_review_week: null,
    ...patch,
  } as EditorialRoutineRow
}

describe('diffRoutineSettings records what CHANGED, not what was submitted', () => {
  it('a save that re-sends every setting unchanged produces nothing', () => {
    const existing = routineRow()
    const update = {
      updated_by: ACTOR_ID,
      timezone: 'Asia/Dubai',
      morning_time: '08:30:00',
      deadline_time: '11:00:00',
      slot_times: ['13:00:00', '17:00:00', '21:00:00'],
      max_pieces: 3,
      platforms: ['instagram'],
      off_limits: { ...(existing.off_limits as Record<string, unknown>) },
    }

    expect(diffRoutineSettings(existing, update)).toEqual([])
  })

  it('TREATS 08:30:00 AND 08:30 AS THE SAME TIME — the no-op guarantee lives here', () => {
    // Review finding, verified against production: `morning_time`/`deadline_time` are `time` and
    // `slot_times` is `time[]`, so Postgres reads them back WITH seconds (`10:00:00`,
    // `{13:00:00,17:00:00,21:00:00}`) while the setup screen submits `HH:MM` — `displayTime` strips
    // them because an `<input type="time">` cannot parse them.
    //
    // Without normalisation every save recorded three "changed" rows, and `valueLabel` sliced both
    // sides for display, so the history read "was 08:30, now 08:30". Forever.
    const existing = routineRow({
      morning_time: '08:30:00',
      deadline_time: '11:00:00',
      slot_times: ['13:00:00', '17:00:00', '21:00:00'],
    })

    const changes = diffRoutineSettings(existing, {
      updated_by: ACTOR_ID,
      morning_time: '08:30',
      deadline_time: '11:00',
      slot_times: ['13:00', '17:00', '21:00'],
    })

    expect(changes).toEqual([])
  })

  it('still sees a REAL time change through the normalisation', () => {
    const existing = routineRow({ deadline_time: '11:00:00' })
    const changes = diffRoutineSettings(existing, { deadline_time: '12:00' })

    expect(changes).toEqual([
      { field: 'deadline_time', before: '11:00:00', after: '12:00' },
    ])
  })

  it('sees a reordered slot list, which is a real change', () => {
    const existing = routineRow({ slot_times: ['13:00:00', '17:00:00'] })
    const changes = diffRoutineSettings(existing, { slot_times: ['17:00', '13:00'] })

    expect(changes.map((c) => c.field)).toEqual(['slot_times'])
  })

  it('names the one setting that moved, with both values', () => {
    const changes = diffRoutineSettings(routineRow(), {
      updated_by: ACTOR_ID,
      deadline_time: '12:00:00',
      max_pieces: 3,
    })

    expect(changes).toEqual([
      { field: 'deadline_time', before: '11:00:00', after: '12:00:00' },
    ])
  })

  it('never records updated_by — every save stamps it, including a no-op one', () => {
    const changes = diffRoutineSettings(routineRow(), {
      updated_by: 'someone-else',
      max_pieces: 4,
    })

    expect(changes.map((c) => c.field)).toEqual(['max_pieces'])
  })

  it('diffs a merged jsonb column PER KEY, leaving untouched siblings out', () => {
    const changes = diffRoutineSettings(routineRow(), {
      off_limits: {
        war_conflict: false,
        politics_elections: true,
        religion_beyond_practical: true,
        private_individuals_crime: true,
      },
    })

    expect(changes).toEqual([
      { field: 'off_limits.war_conflict', before: true, after: false },
    ])
  })

  it('treats a key REMOVED from a merged column as a change, not as absence', () => {
    const changes = diffRoutineSettings(routineRow(), {
      format_preferences: {},
    })

    expect(changes).toEqual([
      { field: 'format_preferences.prefer_clip_reel', before: true, after: null },
    ])
  })

  it('is order-SENSITIVE for arrays: reordering slots changes which piece goes out when', () => {
    const changes = diffRoutineSettings(routineRow(), {
      slot_times: ['17:00:00', '13:00:00', '21:00:00'],
    })

    expect(changes.map((c) => c.field)).toEqual(['slot_times'])
  })

  it('is order-INSENSITIVE for object keys, which jsonb does not preserve anyway', () => {
    // Deliberately NOT a merged column: `format_preferences` and `off_limits` are compared per key,
    // so key order could never matter there and a test using one would pass with the canonical
    // sorting deleted. `cleared_footage_accounts` is compared WHOLE, so this is the only shape that
    // actually exercises it — Postgres returns jsonb object keys in its own order, and without the
    // sort every save of an untouched footage list would read as an edit.
    const existing = routineRow({
      cleared_footage_accounts: [{ handle: '@a47news', permission_note: 'DM 4 Sept' }] as never,
    })
    const changes = diffRoutineSettings(existing, {
      cleared_footage_accounts: [{ permission_note: 'DM 4 Sept', handle: '@a47news' }],
    })

    expect(changes).toEqual([])
  })

  it('array ORDER still counts inside that whole-column comparison', () => {
    const existing = routineRow({
      cleared_footage_accounts: [{ handle: '@a' }, { handle: '@b' }] as never,
    })
    const changes = diffRoutineSettings(existing, {
      cleared_footage_accounts: [{ handle: '@b' }, { handle: '@a' }],
    })

    expect(changes.map((c) => c.field)).toEqual(['cleared_footage_accounts'])
  })

  it('records the footage list wholesale — it is replaced wholesale, so a per-key diff would lie', () => {
    const changes = diffRoutineSettings(routineRow(), {
      cleared_footage_accounts: [{ handle: '@a47news', permission_note: 'DM 4 Sept' }],
    })

    expect(changes).toHaveLength(1)
    expect(changes[0].field).toBe('cleared_footage_accounts')
    expect(changes[0].before).toEqual([])
  })
})

describe('recordRoutineChanges', () => {
  let db: FakeSupabase

  beforeEach(() => {
    db = new FakeSupabase({})
  })

  function rows() {
    return (db as unknown as { tables: Record<string, unknown[]> }).tables
      .editorial_routine_events as Record<string, unknown>[] | undefined
  }

  it('writes one row per changed setting', async () => {
    const written = await recordRoutineChanges(fakeClient(db), {
      routineId: ROUTINE_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'setting_changed',
      actorKind: 'human',
      actorUserId: ACTOR_ID,
      changes: [
        { field: 'deadline_time', before: '11:00:00', after: '12:00:00' },
        { field: 'max_pieces', before: 3, after: 4 },
      ],
    })

    expect(written).toBe(true)
    expect(rows()).toHaveLength(2)
    expect(rows()?.map((r) => r.field)).toEqual(['deadline_time', 'max_pieces'])
  })

  it('stamps the HUMAN actor, never the service identity that made the write', async () => {
    await recordRoutineChanges(fakeClient(db), {
      routineId: ROUTINE_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'setting_changed',
      actorKind: 'human',
      actorUserId: ACTOR_ID,
      changes: [{ field: 'max_pieces', before: 3, after: 4 }],
    })

    expect(rows()?.[0]).toMatchObject({ actor_kind: 'human', actor_user_id: ACTOR_ID })
  })

  it('an empty diff writes NOTHING — opening the settings is not a change', async () => {
    const written = await recordRoutineChanges(fakeClient(db), {
      routineId: ROUTINE_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'setting_changed',
      actorKind: 'human',
      actorUserId: ACTOR_ID,
      changes: [],
    })

    expect(written).toBe(false)
    expect(rows() ?? []).toHaveLength(0)
  })

  it('a whole-row event with no changes still writes one row, with a null field', async () => {
    const written = await recordRoutineChanges(fakeClient(db), {
      routineId: ROUTINE_ID,
      workspaceId: WORKSPACE_ID,
      eventType: 'routine_created',
      actorKind: 'human',
      actorUserId: ACTOR_ID,
    })

    expect(written).toBe(true)
    expect(rows()).toHaveLength(1)
    expect(rows()?.[0]).toMatchObject({ event_type: 'routine_created', field: null })
  })
})

describe('a failed history write never fails the save it describes', () => {
  // Installed per test and RESTORED. It used to sit in the describe body, so it was installed when
  // vitest collected the file — silencing `console.error` for every earlier test in it, and leaving
  // any call they made on the spy when the first assertion below ran. That assertion could pass
  // with the logging removed from `recordRoutineChanges` entirely.
  let consoleError: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => consoleError.mockRestore())

  it('returns false and logs when the insert errors', async () => {
    const exploding = {
      from: () => ({ insert: async () => ({ error: { message: 'relation does not exist' } }) }),
    } as never

    await expect(
      recordRoutineChanges(exploding, {
        routineId: ROUTINE_ID,
        workspaceId: WORKSPACE_ID,
        eventType: 'setting_changed',
        actorKind: 'human',
        actorUserId: ACTOR_ID,
        changes: [{ field: 'max_pieces', before: 3, after: 4 }],
      }),
    ).resolves.toBe(false)

    expect(consoleError).toHaveBeenCalled()
  })

  it('returns false and logs when the client throws outright', async () => {
    const exploding = {
      from: () => {
        throw new Error('connection reset')
      },
    } as never

    await expect(
      recordRoutineChanges(exploding, {
        routineId: ROUTINE_ID,
        workspaceId: WORKSPACE_ID,
        eventType: 'routine_created',
        actorKind: 'human',
        actorUserId: ACTOR_ID,
      }),
    ).resolves.toBe(false)

    expect(consoleError).toHaveBeenCalled()
  })
})

describe('ENG-1034 — the repost switch in the trail', () => {
  const legacy = { platform: 'instagram', handle: '@a', read_for_ideas: true, clips_allowed: false }
  it('the first save after the switch existed (it only appeared, ON) writes no row', () => {
    const existing = routineRow({ cleared_footage_accounts: [legacy] as never })
    const update = { cleared_footage_accounts: [{ ...legacy, repost_videos: true, repost_videos_changed_by: null }] }
    expect(diffRoutineSettings(existing, update)).toEqual([])
  })
  it('a real flip is a row', () => {
    const existing = routineRow({ cleared_footage_accounts: [legacy] as never })
    const update = { cleared_footage_accounts: [{ ...legacy, repost_videos: false, repost_videos_changed_by: ACTOR_ID }] }
    expect(diffRoutineSettings(existing, update)).toHaveLength(1)
  })
})
