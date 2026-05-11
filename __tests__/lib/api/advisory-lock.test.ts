/**
 * Tests for `withAdvisoryLock` + `hashLockKey` (B4 / rel-003).
 *
 * Coverage:
 *   - Lock acquired → work fn runs → unlock fires → returns result
 *   - Lock NOT acquired → work fn never runs → returns acquired:false
 *   - Work fn throws → unlock STILL fires (the critical guardrail; a
 *     leaked lock blocks every future generate for the same key)
 *   - Hash is deterministic and within int53 positive range
 *   - Hash differs for distinct inputs (sanity collision check)
 *   - RPC error on try_advisory_lock treated as not-acquired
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
  unlockError?: { message: string } | null
}): { client: MockClient; calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  const client: MockClient = {
    rpc: async (name, args) => {
      calls.push([name, args])
      if (name === 'try_advisory_lock') {
        return { data: opts.acquired, error: opts.tryError ?? null }
      }
      if (name === 'advisory_unlock') {
        return { data: true, error: opts.unlockError ?? null }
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
  it('runs the work fn and unlocks when the lock is acquired', async () => {
    const { client, calls } = makeMockClient({ acquired: true })
    const work = vi.fn().mockResolvedValue('result-value')
    const result = await withAdvisoryLock(
      client as never,
      12345,
      work,
    )
    expect(result).toEqual({ acquired: true, result: 'result-value' })
    expect(work).toHaveBeenCalledTimes(1)
    expect(calls[0]).toEqual(['try_advisory_lock', { key: 12345 }])
    expect(calls[1]).toEqual(['advisory_unlock', { key: 12345 }])
  })

  it('does NOT run the work fn when the lock is held', async () => {
    const { client, calls } = makeMockClient({ acquired: false })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 999, work)
    expect(result).toEqual({ acquired: false })
    expect(work).not.toHaveBeenCalled()
    // No unlock call when we never acquired.
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('try_advisory_lock')
  })

  it('unlocks even when the work fn throws (CRITICAL: lock leak protection)', async () => {
    // rel-003 guardrail: a leaked lock blocks every future generate for
    // the same (workspace, op) tuple until session disconnect. The finally
    // block in withAdvisoryLock MUST run on throw.
    const { client, calls } = makeMockClient({ acquired: true })
    const work = vi.fn().mockRejectedValue(new Error('boom'))
    await expect(
      withAdvisoryLock(client as never, 42, work),
    ).rejects.toThrow('boom')
    expect(work).toHaveBeenCalledTimes(1)
    expect(calls.some(c => c[0] === 'advisory_unlock')).toBe(true)
  })

  it('treats a try_advisory_lock RPC error as not-acquired', async () => {
    const { client } = makeMockClient({
      acquired: null,
      tryError: { message: 'pg connection lost' },
    })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 1, work)
    expect(result).toEqual({ acquired: false })
    expect(work).not.toHaveBeenCalled()
  })

  it('treats acquired: null (or other non-true) as not-acquired', async () => {
    const { client } = makeMockClient({ acquired: null })
    const work = vi.fn()
    const result = await withAdvisoryLock(client as never, 1, work)
    expect(result.acquired).toBe(false)
    expect(work).not.toHaveBeenCalled()
  })

  it('swallows unlock errors so they don\'t mask the work fn result', async () => {
    const { client } = makeMockClient({
      acquired: true,
      unlockError: { message: 'session gone' },
    })
    const result = await withAdvisoryLock(
      client as never,
      1,
      async () => 'ok-value',
    )
    expect(result).toEqual({ acquired: true, result: 'ok-value' })
  })
})
