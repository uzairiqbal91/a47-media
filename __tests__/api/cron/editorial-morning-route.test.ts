/**
 * GET /api/cron/editorial-morning — ENG-532.
 *
 * The route is a fail-closed Bearer check and a JSON summary; every decision with a clock in it
 * lives in `morning-sweep.ts` and is tested there. What this file protects is the guard, because
 * this endpoint spends credits on live searches for every active routine and an unset `CRON_SECRET`
 * on a preview deployment would otherwise leave it wide open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))
// PARTIAL mock: the route's own contract is asserted against the sweep's REAL budget constant, so
// a `SWEEP_BUDGET_MS` raised above `maxDuration` turns this red rather than silently shipping a
// sweep the platform kills mid-routine.
vi.mock('@/lib/editorial/morning-sweep', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editorial/morning-sweep')>()),
  runMorningSweep: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/service'
import { runMorningSweep } from '@/lib/editorial/morning-sweep'
import { SWEEP_BUDGET_MS } from '@/lib/editorial/morning-sweep'
import { GET, maxDuration, runtime } from '@/app/api/cron/editorial-morning/route'

const SECRET = 'cron-secret-value'

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/editorial-morning', {
    headers: authorization ? { authorization } : {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  vi.mocked(createServiceClient).mockResolvedValue({} as never)
  vi.mocked(runMorningSweep).mockResolvedValue({
    considered: 2,
    proposed: 1,
    empty: 1,
    already_planned: 0,
    failed: 0,
    skipped_paused: 0,
    deferred: 0,
    reaped: 3,
    skipped_idle: false,
  })
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('the cron guard', () => {
  it('401s without the bearer token', async () => {
    expect((await GET(request())).status).toBe(401)
    expect(runMorningSweep).not.toHaveBeenCalled()
  })

  it('401s with the wrong token', async () => {
    expect((await GET(request('Bearer nope'))).status).toBe(401)
    expect(runMorningSweep).not.toHaveBeenCalled()
  })

  it('FAILS CLOSED when CRON_SECRET is unset', async () => {
    // A preview deployment with no secret configured must not be an open door onto an endpoint that
    // spends credits for every active routine.
    delete process.env.CRON_SECRET
    expect((await GET(request('Bearer '))).status).toBe(401)
    expect((await GET(request(`Bearer ${SECRET}`))).status).toBe(401)
    expect(runMorningSweep).not.toHaveBeenCalled()
  })

  it('runs the sweep and returns its counts', async () => {
    const response = await GET(request(`Bearer ${SECRET}`))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ considered: 2, proposed: 1, empty: 1, reaped: 3 })
    expect(runMorningSweep).toHaveBeenCalledTimes(1)
  })
})

describe('the route configuration', () => {
  it('runs on Node, with a duration the sweep budget fits inside', () => {
    // The sweep leaves itself room to return a summary rather than being killed with a routine
    // half-planned, so the budget must be strictly under the platform ceiling.
    expect(runtime).toBe('nodejs')
    expect(maxDuration).toBe(300)
    expect(SWEEP_BUDGET_MS).toBeLessThan(maxDuration * 1000)
  })

  it('is registered in vercel.json, every minute', async () => {
    const vercelConfig = JSON.parse(
      require('node:fs').readFileSync('vercel.json', 'utf8'),
    ) as { crons: { path: string; schedule: string }[] }

    // Vercel crons are UTC and cannot be scheduled per client, so the schedule is "check
    // constantly" and `isMorningWindow` does the deciding.
    expect(vercelConfig.crons).toContainEqual({
      path: '/api/cron/editorial-morning',
      schedule: '* * * * *',
    })
  })
})
