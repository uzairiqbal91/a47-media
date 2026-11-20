/**
 * ENG-2055 — the check_ad hold cleanup cron: fails CLOSED without the bearer, and is registered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  settleExpiredCheckAdHolds: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/mcp/check-ad-hold-cleanup', () => ({
  CHECK_AD_CATCH_UP_SINCE: '2026-11-13T00:00:00.000Z',
  settleExpiredCheckAdHolds: mocks.settleExpiredCheckAdHolds,
}))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { GET } from './route'

const SECRET = 'cron-sekret'
const SUMMARY = {
  scanned: 4, notCharged: 2, alreadyClosed: 1, refunded: 1, failed: 0, deferred: 0, unreadable: 0,
  alertsResolved: 1, finishedChecks: 1, truncated: false, nextAfter: null,
}

function req(auth?: string, query = '') {
  return new NextRequest(`http://localhost/api/cron/check-ad-holds${query}`, auth ? { headers: { authorization: auth } } : undefined)
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  mocks.createServiceClient.mockResolvedValue({ service: true })
  mocks.settleExpiredCheckAdHolds.mockResolvedValue(SUMMARY)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/check-ad-holds', () => {
  it('401s without the bearer and touches nothing', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(mocks.settleExpiredCheckAdHolds).not.toHaveBeenCalled()
  })

  it('fails CLOSED when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect(mocks.settleExpiredCheckAdHolds).not.toHaveBeenCalled()
  })

  it('runs the cleanup with the service client and returns its summary', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ...SUMMARY })
    expect(mocks.settleExpiredCheckAdHolds).toHaveBeenCalledWith({ service: true }, { since: undefined, after: null })
    expect(String(log.mock.calls[0][0])).toMatch(/^\[check-ad-holds\] scanned 4, finished checks 1, refunded 1/)
    log.mockRestore()
  })

  it('runs the one-off catch-up back to the customer launch, one page at a time', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const after = '2026-11-14T08:00:00.000Z'
    const res = await GET(req(`Bearer ${SECRET}`, `?catchUp=launch&after=${after}`))
    expect(res.status).toBe(200)
    expect(mocks.settleExpiredCheckAdHolds).toHaveBeenCalledWith(
      { service: true },
      { since: new Date('2026-11-13T00:00:00.000Z'), after },
    )
    expect(String(log.mock.calls[0][0])).toMatch(/^\[check-ad-holds\] catch-up: scanned 4/)
    log.mockRestore()
  })

  it('refuses an unknown catch-up or a bad page cursor before reading anything', async () => {
    expect((await GET(req(`Bearer ${SECRET}`, '?catchUp=all'))).status).toBe(400)
    expect((await GET(req(`Bearer ${SECRET}`, '?after=yesterday'))).status).toBe(400)
    expect(mocks.settleExpiredCheckAdHolds).not.toHaveBeenCalled()
  })

  it('reports a failed quote read as a 500', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.settleExpiredCheckAdHolds.mockRejectedValue(new Error('check_ad quote read failed: boom'))
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ ok: false, error: 'check_ad quote read failed: boom' })
    err.mockRestore()
  })

  it('is scheduled every 15 minutes in vercel.json', () => {
    expect(vercelConfig.crons).toContainEqual({ path: '/api/cron/check-ad-holds', schedule: '4,19,34,49 * * * *' })
  })
})
