import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

const { createServiceClient, pollSeedanceJob, drainPendingJobs } = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  pollSeedanceJob: vi.fn(),
  drainPendingJobs: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/ai-video-providers', () => ({ pollSeedanceJob }))
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getKeyForAccount: () => 'k' }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs }))
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion: vi.fn() }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn() }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: vi.fn() }))
vi.mock('@/lib/ai/seedance-reconcile', () => ({ reconcileSeedanceCompletion: vi.fn() }))
vi.mock('@/lib/ai/seedance-2-5-reconcile', () => ({ reconcileSeedance25Completion: vi.fn() }))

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
  return new NextRequest('http://localhost/api/cron/poll-byteplus', {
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

describe('GET poll-byteplus idle skip (ENG-623)', () => {
  it('returns skipped_idle without provider polls when nothing is in flight', async () => {
    const { client, selects } = emptyClient()
    createServiceClient.mockResolvedValue(client)

    const res = await GET(req())
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      success: true,
      skipped_idle: true,
      polled: 0,
      reconciled: 0,
    })
    expect(pollSeedanceJob).not.toHaveBeenCalled()
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(selects.every((s) => s.startsWith('id:1'))).toBe(true)
  })
})
