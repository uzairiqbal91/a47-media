/**
 * ENG-843 — the Apify cost reconcile cron: fails CLOSED without the bearer, and is registered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  reconcileApifyCosts: vi.fn(),
  isApifyConfigured: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/ingest/apify-cost-reconcile', () => ({ reconcileApifyCosts: mocks.reconcileApifyCosts }))
vi.mock('@/lib/ingest/apify', () => ({ isApifyConfigured: mocks.isApifyConfigured }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { GET, maxDuration } from './route'

const SECRET = 'cron-sekret'
const SUMMARY = {
  checked: 3, corrected: 1, raised: 1, lowered: 0, deltaUsd: 0.0023, matched: 2, notTerminal: 0,
  settling: 0, notFound: 0, noCost: 0, raced: 0, errors: 0, deferred: 0,
}

function req(auth?: string) {
  return new NextRequest('http://localhost/api/cron/apify-cost-reconcile', auth ? { headers: { authorization: auth } } : undefined)
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  mocks.isApifyConfigured.mockReturnValue(true)
  mocks.createServiceClient.mockResolvedValue({ service: true })
  mocks.reconcileApifyCosts.mockResolvedValue(SUMMARY)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/apify-cost-reconcile', () => {
  it('401s without the bearer and touches nothing', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(mocks.reconcileApifyCosts).not.toHaveBeenCalled()
  })

  it('fails CLOSED when CRON_SECRET is unset — "Bearer undefined" does not get in', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect(mocks.reconcileApifyCosts).not.toHaveBeenCalled()
  })

  it('skips without an Apify token', async () => {
    mocks.isApifyConfigured.mockReturnValue(false)
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(await res.json()).toEqual({ ok: true, skipped: 'apify_not_configured' })
    expect(mocks.reconcileApifyCosts).not.toHaveBeenCalled()
  })

  it('runs the reconcile inside its time budget and logs one summary line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ...SUMMARY })
    expect(mocks.reconcileApifyCosts).toHaveBeenCalledWith({ service: true }, { budgetMs: expect.any(Number) })
    const budget = mocks.reconcileApifyCosts.mock.calls[0][1].budgetMs as number
    expect(budget).toBeGreaterThan(0)
    expect(budget).toBeLessThan(maxDuration * 1000)
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0][0])).toMatch(/^\[apify-cost-reconcile\] checked 3, corrected 1 \(raised 1, lowered 0, net \+\$0\.002300\)/)
    log.mockRestore()
  })

  it('reports a failed ledger read as a 500', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.reconcileApifyCosts.mockRejectedValue(new Error('ledger read failed: boom'))
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    err.mockRestore()
  })

  it('is registered in vercel.json every 10 minutes', () => {
    expect(vercelConfig.crons).toContainEqual({ path: '/api/cron/apify-cost-reconcile', schedule: '*/10 * * * *' })
  })
})
