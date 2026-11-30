/**
 * ENG-2480 — the weekly TikTok sound check cron: fails CLOSED without the bearer, and is registered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  runAdSoundCheck: vi.fn(),
  isApifyConfigured: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/ads/ad-sound-check', () => ({ runAdSoundCheck: mocks.runAdSoundCheck }))
vi.mock('@/lib/ingest/apify', () => ({ isApifyConfigured: mocks.isApifyConfigured }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { GET, maxDuration } from './route'

const SECRET = 'cron-sekret'
const SUMMARY = { sounds: 165, due: 165, checked: 160, noResult: 5, failed: 0, unknown: 0, deferred: 0, costUsd: 0.85, spentThisMonthUsd: 0.85, paused: null }

function req(auth?: string) {
  return new NextRequest('http://localhost/api/cron/ad-sound-check', auth ? { headers: { authorization: auth } } : undefined)
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  mocks.isApifyConfigured.mockReturnValue(true)
  mocks.createServiceClient.mockResolvedValue({ service: true })
  mocks.runAdSoundCheck.mockResolvedValue(SUMMARY)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/ad-sound-check', () => {
  it('401s without the bearer, and fails closed when CRON_SECRET is unset', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect(mocks.runAdSoundCheck).not.toHaveBeenCalled()
  })

  it('skips without an Apify token', async () => {
    mocks.isApifyConfigured.mockReturnValue(false)
    expect(await (await GET(req(`Bearer ${SECRET}`))).json()).toEqual({ ok: true, skipped: 'apify_not_configured' })
    expect(mocks.runAdSoundCheck).not.toHaveBeenCalled()
  })

  it('runs the check inside its time budget', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(await res.json()).toEqual({ ok: true, ...SUMMARY })
    const budget = mocks.runAdSoundCheck.mock.calls[0][1].budgetMs as number
    expect(budget).toBeGreaterThan(0)
    expect(budget).toBeLessThan(maxDuration * 1000)
  })

  it('is scheduled once a day', () => {
    const cron = (vercelConfig as { crons: Array<{ path: string; schedule: string }> }).crons.find((c) => c.path === '/api/cron/ad-sound-check')
    expect(cron?.schedule).toBe('15 3 * * *')
  })
})
