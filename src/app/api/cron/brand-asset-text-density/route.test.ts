/**
 * ENG-709 — the text-density backlog cron's front door.
 *
 * The `!cronSecret` arm is the load-bearing half: without it an UNSET `CRON_SECRET` interpolates to
 * the literal `Bearer undefined`, which any caller can send — and this endpoint spends money on
 * vision calls. And one tick at a time: a tick can outlast the minute between ticks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const drainMock = vi.fn(async () => ({ picked: 16, scored: 15, switchedOff: 3, rolesDropped: 1 }))
const lockState: { acquired: boolean; reason: 'held' | 'rpc_error' } = { acquired: true, reason: 'held' }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('@/lib/ingest/score-brand-asset', () => ({
  scoreUnscoredBrandAssets: () => drainMock(),
}))
vi.mock('@/lib/api/advisory-lock', () => ({
  hashLockKey: (input: string) => input.length,
  withAdvisoryLock: async (_client: unknown, _key: number, work: () => Promise<unknown>) =>
    lockState.acquired ? { acquired: true, result: await work() } : { acquired: false, reason: lockState.reason },
}))

import { GET } from './route'

const SECRET = 'cron-sekret'

function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  drainMock.mockClear()
  drainMock.mockResolvedValue({ picked: 16, scored: 15, switchedOff: 3, rolesDropped: 1 })
  lockState.acquired = true
  lockState.reason = 'held'
  process.env.CRON_SECRET = SECRET
})
afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/brand-asset-text-density', () => {
  it('scores one capped batch for an authenticated cron call and reports what it did', async () => {
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      success: true, skipped_idle: false, picked: 16, scored: 15, switchedOff: 3, rolesDropped: 1,
    })
    expect(drainMock).toHaveBeenCalledTimes(1)
  })

  it('says it was idle when nothing is left to score', async () => {
    drainMock.mockResolvedValue({ picked: 0, scored: 0, switchedOff: 0, rolesDropped: 0 })
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, skipped_idle: true, picked: 0 })
  })

  it('does nothing while the previous tick still holds the lease — no double spend', async () => {
    lockState.acquired = false
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ success: true, skipped_busy: true })
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('reports a pass that could not select its rows as a failure, not as "idle"', async () => {
    drainMock.mockResolvedValue({ picked: 0, scored: 0, switchedOff: 0, rolesDropped: 0, droppedFromSelectionIn: [], error: 'column "text_density_checked_at" does not exist' })
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toMatchObject({ success: false, error: 'backlog_scoring_failed' })
  })

  it('reports a lease RPC failure as a failure, not as "busy"', async () => {
    lockState.acquired = false
    lockState.reason = 'rpc_error'
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    await expect(res.json()).resolves.toEqual({ success: false, error: 'lease_rpc_failed' })
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('refuses an unauthenticated request without scoring anything', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('refuses a wrong secret', async () => {
    const res = await GET(req('Bearer not-the-secret'))
    expect(res.status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('refuses everything when CRON_SECRET is unset — fail closed', async () => {
    delete process.env.CRON_SECRET
    const res = await GET(req('Bearer undefined'))
    expect(res.status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })
})
