/**
 * ENG-859 — the stuck-picture sweep: fails CLOSED without the bearer, is registered, and runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import vercelConfig from '../../../../../vercel.json'

const mocks = vi.hoisted(() => ({
  sweepStuckArticlePictures: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/content/article-pictures', () => ({ sweepStuckArticlePictures: mocks.sweepStuckArticlePictures }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: mocks.createServiceClient }))

import { GET } from './route'

const SECRET = 'cron-sekret'
const SUMMARY = { coversScanned: 2, coversFailed: 2, bodiesScanned: 1, bodiesFailed: 1 }

function req(auth?: string) {
  return new NextRequest('http://localhost/api/cron/article-pictures-sweep', auth ? { headers: { authorization: auth } } : undefined)
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  mocks.createServiceClient.mockResolvedValue({ service: true })
  mocks.sweepStuckArticlePictures.mockResolvedValue(SUMMARY)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET /api/cron/article-pictures-sweep', () => {
  it('401s without the bearer and touches nothing', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('Bearer wrong'))).status).toBe(401)
    expect(mocks.sweepStuckArticlePictures).not.toHaveBeenCalled()
  })

  it('fails CLOSED when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('Bearer undefined'))).status).toBe(401)
    expect(mocks.sweepStuckArticlePictures).not.toHaveBeenCalled()
  })

  it('sweeps with the service client and reports what it settled', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, ...SUMMARY })
    expect(mocks.sweepStuckArticlePictures).toHaveBeenCalledWith({ service: true })
    log.mockRestore()
  })

  it('reports a failed scan as a 500', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.sweepStuckArticlePictures.mockRejectedValue(new Error('stuck-cover scan failed: boom'))
    expect((await GET(req(`Bearer ${SECRET}`))).status).toBe(500)
    err.mockRestore()
  })

  it('is registered as a Vercel cron', () => {
    expect(vercelConfig.crons).toContainEqual({ path: '/api/cron/article-pictures-sweep', schedule: '*/5 * * * *' })
  })
})
