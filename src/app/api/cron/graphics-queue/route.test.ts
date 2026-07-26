/**
 * ENG-179 U2 — the graphics-queue cron's front door.
 *
 * The `!cronSecret` arm is the load-bearing half: without it an UNSET `CRON_SECRET` interpolates to
 * the literal `Bearer undefined`, which any caller can send — so the environment most likely to be
 * misconfigured would be exactly the one where an endpoint that spends money on image renders is
 * unauthenticated.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const drainMock = vi.fn(async () => ({ claimed: 1, rendered: 1, requeued: 0, failed: 0, skipped: 0 }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => ({}) }))
vi.mock('@/lib/content/graphics-queue', () => ({ drainGraphicsQueue: () => drainMock() }))

import { GET } from './route'

const SECRET = 'cron-sekret'

function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  drainMock.mockClear()
  process.env.CRON_SECRET = SECRET
})
afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/graphics-queue', () => {
  it('drains the queue for an authenticated cron call', async () => {
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, rendered: 1 })
    expect(drainMock).toHaveBeenCalledTimes(1)
  })

  it('refuses an unauthenticated request without touching the queue', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('refuses a wrong secret', async () => {
    const res = await GET(req('Bearer not-the-secret'))
    expect(res.status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })

  it('refuses EVERY request when CRON_SECRET is unset — including the literal "Bearer undefined"', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect((await GET(req(`Bearer ${SECRET}`))).status).toBe(401)
    expect(drainMock).not.toHaveBeenCalled()
  })
})
