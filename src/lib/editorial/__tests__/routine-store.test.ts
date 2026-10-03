import { beforeEach, describe, expect, it } from 'vitest'

import {
  getRoutineForWorkspace,
  listActiveRoutines,
  setRoutineStatus,
  upsertRoutine,
  type UpsertRoutineResult,
} from '../routine-store'
import { MAX_PIECES_PER_DAY, ROUTINE_DEFAULTS } from '../types'
import { FakeSupabase, fakeClient } from './fake-supabase'

/**
 * ENG-531 — the routine row's behaviours that are not obvious from reading the store.
 *
 * `listActiveRoutines` is the one that matters most: an ARCHIVED WORKSPACE must never run, and the
 * inner join in that query is the app-layer half of that guarantee (the archive trigger is the
 * other half, and it fires only on the transition). The fake models `!inner` as a real filtering
 * join for exactly this test — a fake that attached nothing would let the archived-null predicate
 * match every row through an undefined lookup and the test could never fail.
 */

const OWNER = '11111111-1111-4111-8111-111111111111'
const STAFF = '22222222-2222-4222-8222-222222222222'

let db: FakeSupabase

/** Unwrap the success branch, failing loudly rather than silently testing a refusal. */
function created(result: UpsertRoutineResult) {
  if (!result.ok) throw new Error(`expected an upsert, got ${result.reason}`)
  return result.routine
}

beforeEach(() => {
  db = new FakeSupabase({
    client_workspaces: [
      { id: 'ws-live', created_by: OWNER, archived_at: null },
      { id: 'ws-archived', created_by: OWNER, archived_at: '2026-08-01T00:00:00Z' },
      { id: 'ws-fresh', created_by: OWNER, archived_at: null },
    ],
  })
})

describe('upsertRoutine', () => {
  it('takes owner_user_id from the workspace creator on create', async () => {
    // The owner is the publisher/credit account the routine acts as and the user its notifications
    // are addressed to. A staff member running the setup interview must not become that account.
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF))

    expect(routine.owner_user_id).toBe(OWNER)
    expect(routine.created_by).toBe(STAFF)
    expect(routine.updated_by).toBe(STAFF)
  })

  it('creates with the shipped defaults', async () => {
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF))

    expect(routine.timezone).toBe(ROUTINE_DEFAULTS.timezone)
    // WITH seconds. Postgres reads a `time` column back as `HH:MM:SS` whatever was written, and the
    // fake now does the same — the difference `ROUTINE_DEFAULTS` does not carry, and the one that
    // made ENG-560's no-op-save guarantee testable in the first place.
    expect(routine.morning_time).toBe(`${ROUTINE_DEFAULTS.morning_time}:00`)
    expect(routine.deadline_time).toBe(`${ROUTINE_DEFAULTS.deadline_time}:00`)
    expect(routine.max_pieces).toBe(ROUTINE_DEFAULTS.max_pieces)
    expect(routine.silence_cap).toBe(ROUTINE_DEFAULTS.silence_cap)
    expect(routine.off_limits).toEqual(ROUTINE_DEFAULTS.off_limits)
    expect(routine.format_preferences).toEqual(ROUTINE_DEFAULTS.format_preferences)
    expect(routine.status).toBe('active')
  })

  it('PATCHES on a second call — it never resets a column the caller did not mention', async () => {
    // The setup interview, the pause switch and the footage editor all write different subsets of
    // one row. A wholesale write from any of them silently drops what the others set.
    await upsertRoutine(fakeClient(db), 'ws-fresh', { max_pieces: 4, silence_cap: 1 }, STAFF)
    const patched = created(await upsertRoutine(fakeClient(db), 'ws-fresh', { morning_time: '07:00' }, OWNER))

    expect(patched.morning_time).toBe('07:00')
    expect(patched.max_pieces).toBe(4)
    expect(patched.silence_cap).toBe(1)
    expect(patched.updated_by).toBe(OWNER)
    expect(db.rows('editorial_routines')).toHaveLength(1)
  })

  it('ENG-1007 — creates on "post it", and a later save that does not name the setting keeps "don\'t post it"', async () => {
    const fresh = created(await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF))
    expect(fresh.deadline_silence_action).toBe('publish')

    await upsertRoutine(fakeClient(db), 'ws-fresh', { deadline_silence_action: 'hold' }, OWNER)
    const later = created(await upsertRoutine(fakeClient(db), 'ws-fresh', { morning_time: '07:00' }, OWNER))
    expect(later.deadline_silence_action).toBe('hold')
  })

  it('MERGES a jsonb patch — toggling one off-limits class keeps the other three', async () => {
    // The wholesale-jsonb data-loss shape, applied to the four settings a client is most likely to
    // change one at a time. Replacing the object would switch three topic classes back ON and the
    // request would look like it only touched one.
    await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF)
    const patched = created(
      await upsertRoutine(fakeClient(db), 'ws-fresh', { off_limits: { war_conflict: false } }, OWNER),
    )

    expect(patched.off_limits).toEqual({
      war_conflict: false,
      politics_elections: true,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    })
  })

  it('MERGES format_preferences without re-asserting a preference the client turned off', async () => {
    await upsertRoutine(fakeClient(db), 'ws-fresh', { format_preferences: { prefer_clip_reel: false } }, STAFF)
    const patched = created(
      await upsertRoutine(fakeClient(db), 'ws-fresh', { format_preferences: { max_carousel_slides: 5 } }, OWNER),
    )

    // `prefer_clip_reel` carries a zod `.default(true)`. Parsing the patch through the FULL schema
    // would inject it and silently undo the client's choice; the patch schema has no defaults.
    expect(patched.format_preferences).toEqual({ prefer_clip_reel: false, max_carousel_slides: 5 })
  })

  it('REFUSES an archived routine rather than patching it back to life', async () => {
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF))
    await setRoutineStatus(fakeClient(db), routine.id, 'archived', { actorUserId: STAFF, reason: 'client left' })

    const result = await upsertRoutine(fakeClient(db), 'ws-live', { max_pieces: 4 }, STAFF)

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('unreachable')
    expect(result.reason).toBe('routine_archived')
    expect(db.row('editorial_routines', routine.id)?.max_pieces).toBe(ROUTINE_DEFAULTS.max_pieces)
  })

  it('refuses an unknown key, an out-of-range value, and a status or owner it must not set', async () => {
    await expect(upsertRoutine(fakeClient(db), 'ws-fresh', { maxPieces: 4 } as never, STAFF)).rejects.toThrow()
    await expect(upsertRoutine(fakeClient(db), 'ws-fresh', { max_pieces: MAX_PIECES_PER_DAY + 1 } as never, STAFF)).rejects.toThrow()
    // `status` moves only through setRoutineStatus (which records who and why); `owner_user_id` is
    // set once at create. Both are absent from the schema, so `.strict()` rejects them.
    await expect(upsertRoutine(fakeClient(db), 'ws-fresh', { status: 'archived' } as never, STAFF)).rejects.toThrow()
    await expect(upsertRoutine(fakeClient(db), 'ws-fresh', { owner_user_id: STAFF } as never, STAFF)).rejects.toThrow()
  })

  it('refuses an unusable timezone at the WRITE boundary', async () => {
    // Storing the typo is what makes the UTC fallback permanent. Refusing it here is the only place
    // the client can still be told.
    await expect(
      upsertRoutine(fakeClient(db), 'ws-fresh', { timezone: 'Mars/Olympus_Mons' }, STAFF),
    ).rejects.toThrow()
    expect(created(await upsertRoutine(fakeClient(db), 'ws-fresh', { timezone: 'Asia/Dubai' }, STAFF)).timezone)
      .toBe('Asia/Dubai')
  })

  it('refuses a deadline that is not after the morning time', async () => {
    // Mirrors the DB CHECK, so the API answers 400 with a field name rather than 500 on a 23514.
    await expect(
      upsertRoutine(fakeClient(db), 'ws-fresh', { morning_time: '11:00', deadline_time: '08:30' }, STAFF),
    ).rejects.toThrow()
    await expect(
      upsertRoutine(fakeClient(db), 'ws-fresh', { morning_time: '08:30', deadline_time: '08:30' }, STAFF),
    ).rejects.toThrow()
  })

  it('refuses a workspace that does not exist', async () => {
    await expect(upsertRoutine(fakeClient(db), 'ws-nope', {}, STAFF)).rejects.toThrow(/not found/)
  })
})

describe('the change history the settings screen reads (ENG-560)', () => {
  /** The rows the store appended, oldest first. */
  function history() {
    return ((db as unknown as { tables: Record<string, Record<string, unknown>[]> }).tables
      .editorial_routine_events ?? [])
  }

  it('records ONE creation event with no field, not one row per default', async () => {
    await upsertRoutine(fakeClient(db), 'ws-fresh', {}, OWNER)

    expect(history()).toHaveLength(1)
    expect(history()[0]).toMatchObject({
      event_type: 'routine_created',
      field: null,
      actor_kind: 'human',
      actor_user_id: OWNER,
    })
  })

  it('records the settings a later save actually moved, and nothing else', async () => {
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, OWNER))
    await upsertRoutine(fakeClient(db), 'ws-live', { deadline_time: '12:00' }, STAFF)

    const changes = history().filter((row) => row.event_type === 'setting_changed')
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({
      routine_id: routine.id,
      field: 'deadline_time',
      after: '12:00',
      actor_user_id: STAFF,
    })
  })

  it('RE-SAVING THE SAME ANSWERS RECORDS NOTHING — opening the settings is not a change', async () => {
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, OWNER))
    const before = history().length

    // Exactly what the setup screen submits when a client presses save without editing anything.
    await upsertRoutine(
      fakeClient(db),
      'ws-live',
      {
        timezone: routine.timezone,
        morning_time: routine.morning_time.slice(0, 5),
        deadline_time: routine.deadline_time.slice(0, 5),
        max_pieces: routine.max_pieces,
        silence_cap: routine.silence_cap,
        weekend_max_pieces: routine.weekend_max_pieces,
        publish_enabled: routine.publish_enabled,
      },
      OWNER,
    )

    expect(history().length).toBe(before)
  })

  it('names the ONE off-limits topic that was switched, not the whole column', async () => {
    await upsertRoutine(fakeClient(db), 'ws-live', {}, OWNER)
    await upsertRoutine(fakeClient(db), 'ws-live', { off_limits: { war_conflict: false } }, STAFF)

    const changes = history().filter((row) => row.event_type === 'setting_changed')
    expect(changes.map((row) => row.field)).toEqual(['off_limits.war_conflict'])
    expect(changes[0]).toMatchObject({ before: true, after: false })
  })

  it('an archived routine is refused and leaves no history behind', async () => {
    const routine = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, OWNER))
    await setRoutineStatus(fakeClient(db), routine.id, 'archived', { actorUserId: STAFF })
    const before = history().length

    const refused = await upsertRoutine(fakeClient(db), 'ws-live', { max_pieces: 1 }, STAFF)

    expect(refused.ok).toBe(false)
    expect(history().length).toBe(before)
  })
})

describe('listActiveRoutines', () => {
  beforeEach(async () => {
    await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF)
    await upsertRoutine(fakeClient(db), 'ws-archived', {}, STAFF)
    await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF)
  })

  it('drops a routine whose WORKSPACE is archived, whatever the routine says', async () => {
    const active = await listActiveRoutines(fakeClient(db))
    expect(active.map((r) => r.client_workspace_id).sort()).toEqual(['ws-fresh', 'ws-live'])
  })

  it('drops a paused routine', async () => {
    const paused = await getRoutineForWorkspace(fakeClient(db), 'ws-fresh')
    await setRoutineStatus(fakeClient(db), paused!.id, 'paused', { actorUserId: OWNER, reason: 'away' })

    const active = await listActiveRoutines(fakeClient(db))
    expect(active.map((r) => r.client_workspace_id)).toEqual(['ws-live'])
  })

  it('returns plain routine rows, with no join object attached', async () => {
    const [routine] = await listActiveRoutines(fakeClient(db))
    expect(routine).not.toHaveProperty('client_workspaces')
    expect(routine.id).toBeTruthy()
  })
})

describe('setRoutineStatus', () => {
  it('stamps who paused it, when, and why', async () => {
    const created_ = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF))
    const paused = await setRoutineStatus(fakeClient(db), created_.id, 'paused', {
      actorUserId: OWNER,
      reason: 'travelling this week',
    })

    expect(paused?.status).toBe('paused')
    expect(paused?.paused_by).toBe(OWNER)
    expect(paused?.pause_reason).toBe('travelling this week')
    expect(paused?.paused_at).toBeTruthy()
  })

  it('CLEARS the pause fields on resume', async () => {
    // They answer "why is this stopped RIGHT NOW". A stale reason under a running routine reads on
    // the Today page as a live one.
    const created_ = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF))
    await setRoutineStatus(fakeClient(db), created_.id, 'paused', { actorUserId: OWNER, reason: 'away' })
    const resumed = await setRoutineStatus(fakeClient(db), created_.id, 'active', { actorUserId: OWNER })

    expect(resumed?.status).toBe('active')
    expect(resumed?.paused_at).toBeNull()
    expect(resumed?.paused_by).toBeNull()
    expect(resumed?.pause_reason).toBeNull()
  })

  it('stamps the pause fields for an archive too — archiving is a stop', async () => {
    const created_ = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF))
    const archived = await setRoutineStatus(fakeClient(db), created_.id, 'archived', {
      actorUserId: STAFF,
      reason: 'client left',
    })

    expect(archived?.status).toBe('archived')
    expect(archived?.paused_at).toBeTruthy()
    expect(archived?.pause_reason).toBe('client left')
  })

  it('ARCHIVED IS TERMINAL: no transition out of it, by any verb', async () => {
    // Resuming is a decision to start publishing to a live account again, and nothing here can know
    // whether the settings on an archived routine are the ones anyone still wants.
    const created_ = created(await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF))
    await setRoutineStatus(fakeClient(db), created_.id, 'archived', { actorUserId: STAFF })

    expect(await setRoutineStatus(fakeClient(db), created_.id, 'active', { actorUserId: STAFF })).toBeNull()
    expect(await setRoutineStatus(fakeClient(db), created_.id, 'paused', { actorUserId: STAFF })).toBeNull()
    expect(db.row('editorial_routines', created_.id)?.status).toBe('archived')
  })

  it('returns null when no row matched', async () => {
    // A caller must not report success for a routine that was deleted between its read and this write.
    expect(await setRoutineStatus(fakeClient(db), 'routine-nope', 'paused', {})).toBeNull()
  })
})
