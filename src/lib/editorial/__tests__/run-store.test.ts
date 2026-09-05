import { beforeEach, describe, expect, it, vi } from 'vitest'

import { finishRoutineRun, startRoutineRun } from '../run-store'
import { FakeSupabase, fakeClient } from './fake-supabase'

/**
 * ENG-532 — the `editorial_routine_runs` ledger.
 *
 * Two behaviours are worth pinning, and both are about the ledger never being able to break the
 * work it describes: the writers swallow their own failures, and closing a run is a compare-and-set
 * so a row left `running` is real evidence that a process died.
 */

const WS = 'ws-1'
const ROUTINE = 'routine-1'

let db: FakeSupabase

beforeEach(() => {
  db = new FakeSupabase()
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('startRoutineRun', () => {
  it('opens a running row with no plan id yet', async () => {
    const run = await startRoutineRun(fakeClient(db), {
      routineId: ROUTINE,
      workspaceId: WS,
      kind: 'morning',
    })

    expect(run?.status).toBe('running')
    // Null at the moment a morning run starts: the day has not been claimed yet.
    expect(run?.plan_id).toBeNull()
    expect(run?.finished_at).toBeNull()
  })

  it('returns null instead of throwing when the insert fails', async () => {
    const broken = {
      from: () => ({
        insert: () => ({
          select: () => ({ single: async () => ({ data: null, error: { message: 'table gone' } }) }),
        }),
      }),
    } as never

    // A run that could not write its own bookkeeping row has still done the work the client cares
    // about; aborting would turn a lost log line into a lost editorial day.
    expect(await startRoutineRun(broken, { routineId: ROUTINE, workspaceId: WS, kind: 'morning' })).toBeNull()
  })
})

describe('finishRoutineRun', () => {
  it('closes a running row and records the cost', async () => {
    const run = await startRoutineRun(fakeClient(db), {
      routineId: ROUTINE,
      workspaceId: WS,
      kind: 'morning',
    })

    const closed = await finishRoutineRun(fakeClient(db), run?.id, {
      status: 'succeeded',
      planId: 'plan-1',
      summary: { picks: 3 },
      cost: { credits: 2, vendor_calls: 3 },
    })

    expect(closed).toBe(true)
    const row = db.row('editorial_routine_runs', String(run?.id))
    expect(row?.status).toBe('succeeded')
    expect(row?.plan_id).toBe('plan-1')
    expect(row?.cost).toMatchObject({ credits: 2 })
    expect(row?.finished_at).not.toBeNull()
  })

  it('a second close loses — the row is no longer running', async () => {
    const run = await startRoutineRun(fakeClient(db), { routineId: ROUTINE, workspaceId: WS, kind: 'morning' })
    await finishRoutineRun(fakeClient(db), run?.id, { status: 'succeeded' })

    // A reaper that later marks abandoned runs failed must not overwrite a run that finished a
    // second after it looked.
    expect(await finishRoutineRun(fakeClient(db), run?.id, { status: 'failed', error: 'reaped' })).toBe(false)
    expect(db.row('editorial_routine_runs', String(run?.id))?.status).toBe('succeeded')
  })

  it('is a no-op for a null run id, so a caller need not branch on its own bookkeeping', async () => {
    expect(await finishRoutineRun(fakeClient(db), null, { status: 'succeeded' })).toBe(false)
    expect(db.rows('editorial_routine_runs')).toHaveLength(0)
  })

  it('truncates a vendor error rather than storing a whole HTML page', async () => {
    const run = await startRoutineRun(fakeClient(db), { routineId: ROUTINE, workspaceId: WS, kind: 'morning' })
    await finishRoutineRun(fakeClient(db), run?.id, { status: 'failed', error: 'x'.repeat(5000) })

    expect(String(db.row('editorial_routine_runs', String(run?.id))?.error)).toHaveLength(2000)
  })

  it('does not write an error or a cost that was not passed', async () => {
    const run = await startRoutineRun(fakeClient(db), { routineId: ROUTINE, workspaceId: WS, kind: 'morning' })
    await finishRoutineRun(fakeClient(db), run?.id, { status: 'succeeded' })

    const row = db.row('editorial_routine_runs', String(run?.id))
    // An error string on a SUCCEEDED run would be unreadable, so an absent field is not written —
    // the columns keep the null the insert left them with rather than being patched to null again.
    expect(row?.error).toBeNull()
    expect(row?.cost).toBeNull()
  })
})
