import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

const { createServiceClient, pollWanJob, drainPendingJobs } = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  pollWanJob: vi.fn(),
  drainPendingJobs: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/dashscope-video-provider', () => ({
  pollWanJob,
  getDashScopeUserMessage: (code?: string) => `msg:${code ?? 'none'}`,
}))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs }))
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion: vi.fn() }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn() }))
vi.mock('@/lib/ai/wan3-reconcile', () => ({ reconcileWan3Completion: vi.fn() }))
vi.mock('@/lib/ai/moderation-fallback', () => ({ attemptModerationFallback: vi.fn() }))
vi.mock('@/lib/ai/reconcile-generation-failure', () => ({
  reconcileGenerationFailure: vi.fn(),
  isTransientGenCode: () => false,
  MAX_GEN_RETRIES: 2,
}))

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
      b.or = chain
      b.order = chain
      b.update = chain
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
  return new NextRequest('http://localhost/api/cron/poll-dashscope', {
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

describe('GET poll-dashscope idle skip (ENG-623)', () => {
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
    expect(pollWanJob).not.toHaveBeenCalled()
    expect(drainPendingJobs).not.toHaveBeenCalled()
    expect(selects.every((s) => s.startsWith('id:1'))).toBe(true)
  })
})
