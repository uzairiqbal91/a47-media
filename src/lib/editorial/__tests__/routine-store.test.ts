import { beforeEach, describe, expect, it } from 'vitest'

import {
  getRoutineForWorkspace,
  listActiveRoutines,
  setRoutineStatus,
  upsertRoutine,
} from '../routine-store'
import { ROUTINE_DEFAULTS } from '../types'
import { FakeSupabase, fakeClient } from './fake-supabase'

/**
 * ENG-531 — the routine row's two behaviours that are not obvious from reading the store.
 *
 * `listActiveRoutines` is the one that matters most: an ARCHIVED WORKSPACE must never run, and
 * there is no database trigger pausing routines on archive, so the inner join in that query is the
 * whole of that guarantee rather than a backstop to one. The fake models `!inner` as a real
 * filtering join for exactly this test — a fake that attached nothing would let the archived-null
 * predicate match every row through an undefined lookup and the test could never fail.
 */

const OWNER = '11111111-1111-4111-8111-111111111111'
const STAFF = '22222222-2222-4222-8222-222222222222'

let db: FakeSupabase

beforeEach(() => {
  db = new FakeSupabase({
    client_workspaces: [
      { id: 'ws-live', created_by: OWNER, archived_at: null },
      { id: 'ws-archived', created_by: OWNER, archived_at: '2026-08-01T00:00:00Z' },
      { id: 'ws-fresh', created_by: OWNER, archived_at: null },
      { id: 'ws-ownerless', created_by: null, archived_at: null },
    ],
  })
})

describe('upsertRoutine', () => {
  it('takes owner_user_id from the workspace creator on create', async () => {
    // The owner is the publisher/credit account the routine acts as and the user its notifications
    // are addressed to. A staff member running the setup interview must not become that account.
    const routine = await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF)

    expect(routine.owner_user_id).toBe(OWNER)
    expect(routine.created_by).toBe(STAFF)
    expect(routine.updated_by).toBe(STAFF)
  })

  it('falls back to the actor when the workspace has no creator', async () => {
    // `owner_user_id` is NOT NULL and a routine with no owner would notify nobody.
    const routine = await upsertRoutine(fakeClient(db), 'ws-ownerless', {}, STAFF)
    expect(routine.owner_user_id).toBe(STAFF)
  })

  it('creates with the shipped defaults', async () => {
    const routine = await upsertRoutine(fakeClient(db), 'ws-fresh', {}, STAFF)

    expect(routine.timezone).toBe(ROUTINE_DEFAULTS.timezone)
    expect(routine.morning_time).toBe(ROUTINE_DEFAULTS.morning_time)
    expect(routine.deadline_time).toBe(ROUTINE_DEFAULTS.deadline_time)
    expect(routine.max_pieces).toBe(ROUTINE_DEFAULTS.max_pieces)
    expect(routine.silence_cap).toBe(ROUTINE_DEFAULTS.silence_cap)
    expect(routine.off_limits).toEqual(ROUTINE_DEFAULTS.off_limits)
    expect(routine.status).toBe('active')
  })

  it('PATCHES on a second call — it never resets a column the caller did not mention', async () => {
    // The setup interview, the pause switch and the footage editor all write different subsets of
    // one row. A wholesale write from any of them silently drops what the others set.
    await upsertRoutine(fakeClient(db), 'ws-fresh', { max_pieces: 4, silence_cap: 1 }, STAFF)
    const patched = await upsertRoutine(fakeClient(db), 'ws-fresh', { morning_time: '07:00' }, OWNER)

    expect(patched.morning_time).toBe('07:00')
    expect(patched.max_pieces).toBe(4)
    expect(patched.silence_cap).toBe(1)
    expect(patched.updated_by).toBe(OWNER)
    expect(db.rows('editorial_routines')).toHaveLength(1)
  })

  it('refuses an unknown key rather than ignoring it', async () => {
    await expect(
      upsertRoutine(fakeClient(db), 'ws-fresh', { maxPieces: 4 } as never, STAFF),
    ).rejects.toThrow()
  })

  it('refuses a workspace that does not exist', async () => {
    await expect(upsertRoutine(fakeClient(db), 'ws-nope', {}, STAFF)).rejects.toThrow(/not found/)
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
    // Callers must not be able to depend on a join shape that every other query in this file does
    // not produce.
    const [routine] = await listActiveRoutines(fakeClient(db))
    expect(routine).not.toHaveProperty('client_workspaces')
    expect(routine.id).toBeTruthy()
  })
})

describe('setRoutineStatus', () => {
  it('stamps who paused it, when, and why', async () => {
    const created = await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF)
    const paused = await setRoutineStatus(fakeClient(db), created.id, 'paused', {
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
    const created = await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF)
    await setRoutineStatus(fakeClient(db), created.id, 'paused', { actorUserId: OWNER, reason: 'away' })
    const resumed = await setRoutineStatus(fakeClient(db), created.id, 'active', { actorUserId: OWNER })

    expect(resumed?.status).toBe('active')
    expect(resumed?.paused_at).toBeNull()
    expect(resumed?.paused_by).toBeNull()
    expect(resumed?.pause_reason).toBeNull()
  })

  it('stamps the pause fields for an archive too — archiving is a stop', async () => {
    const created = await upsertRoutine(fakeClient(db), 'ws-live', {}, STAFF)
    const archived = await setRoutineStatus(fakeClient(db), created.id, 'archived', {
      actorUserId: STAFF,
      reason: 'client left',
    })

    expect(archived?.status).toBe('archived')
    expect(archived?.paused_at).toBeTruthy()
    expect(archived?.pause_reason).toBe('client left')
  })

  it('returns null when no row matched', async () => {
    // A caller must not report success for a routine that was deleted between its read and this write.
    expect(await setRoutineStatus(fakeClient(db), 'routine-nope', 'paused', {})).toBeNull()
  })
})
