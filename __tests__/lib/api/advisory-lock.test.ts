/**
 * Tests for `withAdvisoryLock` + `hashLockKey` (B4 / rel-003 + post-PR-222
 * rewrite for rel-v-001 / adv-01).
 *
 * Coverage:
 *   - Lease acquired → work fn runs → release fires → returns result
 *   - Lease NOT acquired → work fn never runs → returns acquired:false
 *   - Work fn throws → release STILL fires (the critical guardrail; a
 *     leaked lease blocks future generates for the same scope until the
 *     TTL window expires)
 *   - Hash is deterministic and within int53 positive range
 *   - Hash differs for distinct inputs (sanity collision check)
 *   - RPC error on try_acquire_api_lease treated as not-acquired
 *   - Lease scope is the stringified hash (PostgREST routing-safe)
 *   - TTL is passed to the acquire RPC so stale takeover is configurable
 *     at the table level
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'

interface MockClient {
  rpc: (
    name: string,
    args: unknown,
  ) => Promise<{ data: unknown; error: unknown }>
}

function makeMockClient(opts: {
  acquired: boolean | null
  tryError?: { message: string } | null
  releaseError?: { message: string } | null
}): { client: MockClient; calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  const client: MockClient = {
    rpc: async (name, args) => {
      calls.push([name, args])
      if (name === 'try_acquire_api_lease') {
        return { data: opts.acquired, error: opts.tryError ?? null }
      }
      if (name === 'release_api_lease') {
        return { data: true, error: opts.releaseError ?? null }
      }
      return { data: null, error: { message: `unexpected rpc: ${name}` } }
    },
  }
  return { client, calls }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('hashLockKey', () => {
  it('is deterministic', () => {
    expect(hashLockKey('workspace_xyz:editorial_guideline:generate')).toBe(
      hashLockKey('workspace_xyz:editorial_guideline:generate'),
    )
  })

  it('produces a positive int53', () => {
    const key = hashLockKey('foo')
    expect(Number.isInteger(key)).toBe(true)
    expect(key).toBeGreaterThan(0)
    expect(key).toBeLessThan(Number.MAX_SAFE_INTEGER)
  })

  it('produces different keys for different inputs', () => {
    const a = hashLockKey('ws1:editorial_guideline:generate')
    const b = hashLockKey('ws2:editorial_guideline:generate')
    const c = hashLockKey('ws1:master_lens:generate')
    expect(a).not.toBe(b)
    expect(a).not.toBe(c)
  })
})

describe('withAdvisoryLock', () => {
  it('runs the work fn and releases when the lease is acquired', async () => {
    const { client, calls } = makeMockClient({ acquired: true })
    const work = vi.fn().mockResolvedValue('result-value')
    const result = await withAdvisoryLock(client as never, 12345, work)
    expect(result).toEqual({ acquired: true, result: 'result-value' })
    expect(work).toHaveBeenCalledTimes(1)
    expect(calls[0][0]).toBe('try_acquire_api_lease')
    // Scope is the stringified hash so PostgREST routing is irrelevant —
    // every backend sees the same shared `api_lease_locks` row.
    expect(calls[0][1]).toEqual({ p_scope: '12345', p_ttl_seconds: 360 })
    expect(calls[1]).toEqual(['release_api_lease', { p_scope: '12345' }])
  })

  it('does NOT run the work fn when the lease is held', async () => {
    const { client, calls } = makeMockClient({ acquired: false })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 999, work)
    expect(result).toEqual({ acquired: false, reason: 'held' })
    expect(work).not.toHaveBeenCalled()
    // No release call when we never acquired.
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('try_acquire_api_lease')
  })

  it('releases even when the work fn throws (CRITICAL: lease leak protection)', async () => {
    // rel-003 / rel-v-001 guardrail: a leaked lease would block future
    // generates for the same scope until the TTL expires. The finally
    // block in withAdvisoryLock MUST run on throw — even though the lease
    // would auto-recover via TTL, a clean release returns the slot
    // immediately.
    const { client, calls } = makeMockClient({ acquired: true })
    const work = vi.fn().mockRejectedValue(new Error('boom'))
    await expect(
      withAdvisoryLock(client as never, 42, work),
    ).rejects.toThrow('boom')
    expect(work).toHaveBeenCalledTimes(1)
    expect(calls.some(c => c[0] === 'release_api_lease')).toBe(true)
  })

  it('treats a try_acquire_api_lease RPC error as not-acquired', async () => {
    const { client } = makeMockClient({
      acquired: null,
      tryError: { message: 'pg connection lost' },
    })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 1, work)
    expect(result).toEqual({ acquired: false, reason: 'rpc_error' })
    expect(work).not.toHaveBeenCalled()
  })

  it('treats acquired: null (or other non-true) as not-acquired', async () => {
    const { client } = makeMockClient({ acquired: null })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 1, work)
    expect(result.acquired).toBe(false)
    expect(work).not.toHaveBeenCalled()
  })

  it("swallows release errors so they don't mask the work fn result", async () => {
    const { client } = makeMockClient({
      acquired: true,
      releaseError: { message: 'session gone' },
    })
    const result = await withAdvisoryLock(
      client as never,
      1,
      async () => 'ok-value',
    )
    expect(result).toEqual({ acquired: true, result: 'ok-value' })
  })
})
