import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import vercelConfig from '../../../../../vercel.json'

const sweepMock = vi.fn(async (_client: unknown, _options?: unknown) => ({
  now: '2026-09-06T12:00:00.000Z',
  routines: 2,
  deadline: { due: 1, confirmed: 1, repaired: 0, queued: 3, held: 1, skipped: 0, failed: 0 },
  execution: null,
  settlement: null,
  publish: null,
  publishSettlement: null,
  completion: null,
  errors: [],
  durationMs: 41,
  skipped_idle: false,
}))

vi.mock('@/lib/editorial/sweep', () => ({
  runEditorialSweep: (client: unknown, options: unknown) =>
    (sweepMock as unknown as (a: unknown, b: unknown) => unknown)(client, options),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ marker: 'service-client' }),
}))

import { GET, maxDuration, runtime } from './route'
import { EDITORIAL_SWEEP_BUDGET_MS } from '@/lib/editorial/sweep/sweep-context'

const SECRET = 'cron-secret'

function req(authHeader: string | null) {
  return { headers: { get: (name: string) => (name === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/editorial-sweep', () => {
  it('fails CLOSED when CRON_SECRET is unset', async () => {
    // This route dispatches agent turns that spend credits and posts to live social accounts. An
    // unset secret must be a 401, never an open door.
    delete process.env.CRON_SECRET

    const response = await GET(req(`Bearer ${SECRET}`))

    expect(response.status).toBe(401)
    expect(sweepMock).not.toHaveBeenCalled()
  })

  it('rejects a missing or wrong bearer token', async () => {
    expect((await GET(req(null))).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(sweepMock).not.toHaveBeenCalled()
  })

  it('runs the sweep on the SERVICE client and returns its summary', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(sweepMock).toHaveBeenCalledTimes(1)
    // These tables are `REVOKE ALL … FROM anon, authenticated`; a browser-scoped client 42501s.
    expect(sweepMock.mock.calls[0][0]).toEqual({ marker: 'service-client' })
    expect(body).toMatchObject({ routines: 2, deadline: { confirmed: 1, held: 1 } })
  })

  it('runs on Node, with room under the platform ceiling to answer', () => {
    expect(runtime).toBe('nodejs')
    expect(maxDuration).toBe(300)
    // The sweep stops taking new work 15 s early so the JSON summary still gets written rather than
    // the function being killed with a piece half-dispatched.
    expect(EDITORIAL_SWEEP_BUDGET_MS).toBeLessThan(maxDuration * 1000)
  })

  it('is registered as a once-per-minute Vercel cron', () => {
    // Every routine carries its own zone and its own slot times, so the schedule is "check
    // constantly" and every decision is a comparison against a timestamp already on the row.
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/editorial-sweep',
      schedule: '* * * * *',
    })
  })
})
