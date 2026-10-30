import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

const { createServiceClient, drainPendingJobs, submitGoogleFallbackJobs, recoverStuckGoogleJobs, recoverStuckDownloadingJobs, pollHiggsfieldCustomerVideos, advanceHiggsfieldPublisherJobs, hasShowcaseRecreationWork, advanceShowcaseRecreations, settleIndeterminateSubmits } =
  vi.hoisted(() => ({
    createServiceClient: vi.fn(),
    drainPendingJobs: vi.fn(),
    submitGoogleFallbackJobs: vi.fn(),
    recoverStuckGoogleJobs: vi.fn(),
    recoverStuckDownloadingJobs: vi.fn(async () => ({ recovered: 0 })),
    pollHiggsfieldCustomerVideos: vi.fn(async () => ({ checked: 0, completed: 0, failed: 0 })),
    advanceHiggsfieldPublisherJobs: vi.fn(async () => ({ polled: 0, completed: 0, failed: 0 })),
    hasShowcaseRecreationWork: vi.fn(async () => false),
    advanceShowcaseRecreations: vi.fn(async () => ({ published: 0, failed: 0 })),
    settleIndeterminateSubmits: vi.fn(async () => ({ checked: 1, adopted: 1, refunded: 0, alerted: 0 })),
  }))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({
  drainPendingJobs,
  recoverStuckGoogleJobs,
}))
vi.mock('@/lib/ai/submit-google-fallback', () => ({ submitGoogleFallbackJobs }))
vi.mock('@/lib/ai/recover-stuck-downloading', () => ({ recoverStuckDownloadingJobs }))
vi.mock('@/lib/ai/higgsfield-customer-settle', () => ({ pollHiggsfieldCustomerVideos }))
vi.mock('@/lib/ai/power-studio-seedance-higgsfield', () => ({
  advanceHiggsfieldPublisherJobs,
  hasHiggsfieldPublisherWork: vi.fn(async () => false),
}))
vi.mock('@/lib/dashboard/showcase-recreation', () => ({
  hasShowcaseRecreationWork,
  advanceShowcaseRecreations,
}))
vi.mock('@/lib/ai/settle-indeterminate-submits', () => ({ settleIndeterminateSubmits }))

import { GET } from './route'

const SECRET = 'cron-sekret'

function emptyClient() {
  const selects: string[] = []
  const client = {
    from: () => {
      let columns = ''
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const chain = () => b
      b.select = (cols: string) => {
        columns = cols
        return b
      }
      b.eq = chain
      b.in = chain
      b.not = chain
      b.is = chain
      b.or = chain
      b.gte = chain
      b.lt = chain
      b.limit = (n: number) => {
        selects.push(`${columns}:${n}`)
        return Promise.resolve({ data: [], error: null })
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, selects }
}

function req() {
  return new NextRequest('http://localhost/api/cron/ai-video-queue', {
    headers: { authorization: `Bearer ${SECRET}` },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET ai-video-queue idle skip (ENG-624)', () => {
  it('returns skipped_idle without drain/fallback/recover when the queue is empty', async () => {
    const { client, selects } = emptyClient()
    createServiceClient.mockResolvedValue(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      skipped_idle: true,
      submitted: 0,
      googleRecovered: 0,
    })
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(submitGoogleFallbackJobs).not.toHaveBeenCalled()
    expect(recoverStuckGoogleJobs).not.toHaveBeenCalled()
    expect(pollHiggsfieldCustomerVideos).not.toHaveBeenCalled()
    expect(advanceShowcaseRecreations).not.toHaveBeenCalled()
    expect(settleIndeterminateSubmits).not.toHaveBeenCalled()
    expect(recoverStuckDownloadingJobs).not.toHaveBeenCalled()
    expect(selects.every((s) => s.startsWith('id:1'))).toBe(true)
  })

  it('runs showcase recreation when a post is generating and the video queue is idle', async () => {
    const { client } = emptyClient()
    createServiceClient.mockResolvedValue(client)
    hasShowcaseRecreationWork.mockResolvedValueOnce(true)

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      skipped_idle: false,
      showcasePublished: 0,
      showcaseFailed: 0,
    })
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(advanceShowcaseRecreations).toHaveBeenCalledTimes(1)
  })

  it('settles a submit that got no answer even when nothing else is queued (ENG-1335)', async () => {
    const client = {
      from: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        let flaggedProbe = false
        const chain = () => b
        b.select = chain
        b.eq = chain
        b.in = chain
        b.not = chain
        b.is = chain
        b.or = (filter: string) => { flaggedProbe = filter.includes('submitIndeterminate'); return b }
        b.gte = chain
        b.lt = chain
        b.limit = () => Promise.resolve({ data: flaggedProbe ? [{ id: 'gen-1' }] : [], error: null })
        return b
      },
    }
    createServiceClient.mockResolvedValue(client)

    const res = await GET(req())
    await expect(res.json()).resolves.toMatchObject({ skipped_idle: false, indeterminateAdopted: 1 })
    expect(settleIndeterminateSubmits).toHaveBeenCalledTimes(1)
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })

  it('still settles submits when the showcase step throws (ENG-1520)', async () => {
    const client = {
      from: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        let flaggedProbe = false
        const chain = () => b
        b.select = chain
        b.eq = chain
        b.in = chain
        b.not = chain
        b.is = chain
        b.or = (filter: string) => { flaggedProbe = filter.includes('submitIndeterminate'); return b }
        b.gte = chain
        b.lt = chain
        b.limit = () => Promise.resolve({ data: flaggedProbe ? [{ id: 'gen-1' }] : [], error: null })
        return b
      },
    }
    createServiceClient.mockResolvedValue(client)
    hasShowcaseRecreationWork.mockResolvedValueOnce(true)
    advanceShowcaseRecreations.mockRejectedValueOnce(new Error('Unable to read showcase recreation'))

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, showcasePublished: 0, indeterminateAdopted: 1 })
    expect(advanceShowcaseRecreations).toHaveBeenCalledTimes(1)
    expect(settleIndeterminateSubmits).toHaveBeenCalledTimes(1)
  })

  it('hands back a stuck downloading row even when nothing else is queued (ENG-1781)', async () => {
    const client = {
      from: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        let downloadingProbe = false
        const chain = () => b
        b.select = chain
        b.eq = (col: string, value: unknown) => { if (col === 'status' && value === 'downloading') downloadingProbe = true; return b }
        b.in = chain
        b.not = chain
        b.is = chain
        b.or = chain
        b.gte = chain
        b.lt = chain
        b.limit = () => Promise.resolve({ data: downloadingProbe ? [{ id: 'gen-1' }] : [], error: null })
        return b
      },
    }
    createServiceClient.mockResolvedValue(client)
    recoverStuckDownloadingJobs.mockResolvedValueOnce({ recovered: 1 })

    const res = await GET(req())
    await expect(res.json()).resolves.toMatchObject({ skipped_idle: false, downloadingRecovered: 1 })
    expect(recoverStuckDownloadingJobs).toHaveBeenCalledTimes(1)
    expect(drainPendingJobs).not.toHaveBeenCalled()
  })

  it('runs the drain when a pending row exists', async () => {
    const client = {
      from: () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        const chain = () => b
        b.select = chain
        b.eq = chain
        b.in = chain
        b.not = chain
        b.is = chain
        b.or = chain
        b.gte = chain
        b.lt = chain
        b.limit = () => Promise.resolve({ data: [{ id: 'gen-1' }], error: null })
        return b
      },
    }
    createServiceClient.mockResolvedValue(client)
    drainPendingJobs.mockResolvedValue({ submitted: 1, failed: 0, skipped: 0 })
    submitGoogleFallbackJobs.mockResolvedValue({ rendered: 0, failed: 0 })
    recoverStuckGoogleJobs.mockResolvedValue({ recovered: 0 })

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, skipped_idle: false, submitted: 1 })
    expect(drainPendingJobs).toHaveBeenCalledTimes(1)
    expect(pollHiggsfieldCustomerVideos).toHaveBeenCalledTimes(1)
  })
})
