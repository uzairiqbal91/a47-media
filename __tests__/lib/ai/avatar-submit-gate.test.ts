/**
 * U8 (#274): the serialized avatar slot-claim gate.
 *
 * Tests `claimAvatarSlot` — the testable seam that closes the read-then-act TOCTOU on the
 * per-user hourly + global concurrency caps. The cheap pre-flight checks in
 * submitAvatarGeneration can let N racers past a below-limit count; this gate re-checks AND
 * inserts the pending claim atomically under one advisory lease, so each racer's claim is
 * visible to the next. We mock only the lease (pass-through vs contention) + the DB client.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: () => 1,
  // default: pass-through — actually run the gate body against the stub client
  withAdvisoryLock: vi.fn(async (_c: unknown, _k: unknown, work: () => Promise<unknown>) => ({
    acquired: true,
    result: await work(),
  })),
}))

import { claimAvatarSlot } from '@/lib/ai/avatar-submit'
import { withAdvisoryLock } from '@/lib/api/advisory-lock'
import { MAX_HEYGEN_CONCURRENT, MAX_USER_HOURLY_AVATARS } from '@/lib/ai/ai-avatar-models'

/* eslint-disable @typescript-eslint/no-explicit-any */
function makeClient(opts: { hourly?: number; active?: number; insert?: { data: any; error: any } }) {
  const hourly = opts.hourly ?? 0
  const active = opts.active ?? 0
  const insert = opts.insert ?? { data: { id: 'gen1' }, error: null }
  const inserts: any[] = []
  const from = () => {
    const state = { usedIn: false }
    const builder: any = {
      select: () => builder,
      eq: () => builder,
      gte: () => builder,
      in: () => { state.usedIn = true; return builder }, // only the concurrency query uses .in()
      insert: (row: any) => { inserts.push(row); return builder },
      single: async () => insert,
      // count queries await the builder directly; .in() ⇒ active count, else ⇒ hourly count
      then: (resolve: (v: any) => void) => resolve({ count: state.usedIn ? active : hourly, error: null }),
    }
    return builder
  }
  return { client: { from } as any, inserts }
}

const ROW = { publisher_id: 'u1', status: 'pending', credits_charged: 4 }
const callArgs = { userId: 'u1', oneHourAgo: '2026-06-24T00:00:00Z', row: ROW }

beforeEach(() => {
  vi.mocked(withAdvisoryLock).mockImplementation(
    async (_c: any, _k: any, work: any) => ({ acquired: true, result: await work() }),
  )
})

describe('claimAvatarSlot — serialized TOCTOU gate (#274)', () => {
  it('inserts the pending claim and returns ok when both caps are under limit', async () => {
    const { client, inserts } = makeClient({ hourly: 0, active: 0 })
    const res = await claimAvatarSlot(client, callArgs)
    expect(res).toEqual({ kind: 'ok', rowId: 'gen1' })
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ status: 'pending' })
  })

  it('blocks at the hourly cap WITHOUT inserting (no slot consumed)', async () => {
    const { client, inserts } = makeClient({ hourly: MAX_USER_HOURLY_AVATARS, active: 0 })
    const res = await claimAvatarSlot(client, callArgs)
    expect(res).toEqual({ kind: 'hourly' })
    expect(inserts).toHaveLength(0)
  })

  it('blocks at the concurrency cap WITHOUT inserting (the overrun pre-flight could miss)', async () => {
    const { client, inserts } = makeClient({ hourly: 0, active: MAX_HEYGEN_CONCURRENT })
    const res = await claimAvatarSlot(client, callArgs)
    expect(res).toEqual({ kind: 'concurrency' })
    expect(inserts).toHaveLength(0)
  })

  it('counts pending rows toward the ceiling (a just-claimed racer is visible)', async () => {
    // active already == limit purely because of an in-flight 'pending' claim from a racer
    const { client } = makeClient({ active: MAX_HEYGEN_CONCURRENT })
    expect((await claimAvatarSlot(client, callArgs)).kind).toBe('concurrency')
  })

  it('returns busy (retryable 429) when the advisory lease cannot be acquired — no insert', async () => {
    vi.mocked(withAdvisoryLock).mockResolvedValueOnce({ acquired: false })
    const { client, inserts } = makeClient({})
    const res = await claimAvatarSlot(client, callArgs)
    expect(res).toEqual({ kind: 'busy' })
    expect(inserts).toHaveLength(0)
  })

  it('surfaces insert_failed when the claim insert errors', async () => {
    const { client } = makeClient({ insert: { data: null, error: { message: 'boom' } } })
    const res = await claimAvatarSlot(client, callArgs)
    expect(res).toEqual({ kind: 'insert_failed', message: 'boom' })
  })
})
