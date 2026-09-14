import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

const { createServiceClient, pollKlingJobs, drainPendingJobs } = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  pollKlingJobs: vi.fn(),
  drainPendingJobs: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/kling-video-provider', () => ({ pollKlingJobs }))
vi.mock('@/lib/ai/fal-kling-video-provider', () => ({
  falKlingEndpointFromStored: vi.fn(),
  getKlingTransport: () => 'direct',
  pollFalKlingJob: vi.fn(),
}))
vi.mock('@/lib/ai/kling-reconcile', () => ({
  reconcileKlingCompletion: vi.fn(),
  resolutionFromOptions: vi.fn(),
}))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs }))
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion: vi.fn() }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn() }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: vi.fn() }))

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
      b.lt = chain
      b.order = chain
      b.limit = (n: number) => {
        selects.push(`${columns}:${n}`)
        return Promise.resolve({ data: [], error: null })
      }
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, selects }
}

function req() {
  return new NextRequest('http://localhost/api/cron/poll-kling', {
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

describe('GET poll-kling idle skip (ENG-623)', () => {
  it('returns skipped_idle without provider polls when nothing is in flight', async () => {
    const { client, selects } = emptyClient()
    createServiceClient.mockResolvedValue(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      skipped_idle: true,
      polled: 0,
    })
    expect(pollKlingJobs).not.toHaveBeenCalled()
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(selects).toEqual(['id:1'])
  })
})
