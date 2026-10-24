/**
 * poll-dashscope — WAN 3.0 usage settlement on the primary completion path.
 *
 * DashScope has no webhook. When this cron wins the processing→downloading CAS, the open-tab
 * GET bails and later GETs return the terminal row without polling. Settlement must run here
 * after a successful handleVideoCompletion, and must not run when completion failed (the
 * failure refund still needs an intact credit_cost).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/ai/dashscope-video-provider', () => ({
  pollWanJob: vi.fn(),
  getDashScopeUserMessage: (code?: string) => `msg:${code ?? 'none'}`,
}))
vi.mock('@/lib/ai/moderation-fallback', () => ({ attemptModerationFallback: vi.fn() }))
vi.mock('@/lib/ai/reconcile-generation-failure', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/reconcile-generation-failure')>(
    '@/lib/ai/reconcile-generation-failure',
  )
  return { ...actual, reconcileGenerationFailure: vi.fn() }
})
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion: vi.fn() }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn() }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/ai/wan3-reconcile', () => ({ reconcileWan3Completion: vi.fn() }))

import { GET } from '@/app/api/cron/poll-dashscope/route'
import { createServiceClient } from '@/lib/supabase/server'
import { pollWanJob } from '@/lib/ai/dashscope-video-provider'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { reconcileWan3Completion } from '@/lib/ai/wan3-reconcile'

const CRON_SECRET = 'test-secret'

const WAN3_ROW = {
  id: 'wan3-1',
  publisher_id: 'user-1',
  prompt: 'a reference-to-video clip',
  model: 'wan3.0-r2v',
  provider: 'dashscope',
  options: { resolution: '720P' },
  fallback_stage: 0,
  external_task_id: 'task-wan3',
  status: 'processing',
  credit_cost: 18,
  created_at: '2026-09-10T00:00:00.000Z',
  gen_retry_count: 0,
  usage_reconciliation_status: 'pending',
}

function makeClient(options: {
  activeRows?: typeof WAN3_ROW[]
  settlementRows?: typeof WAN3_ROW[]
  claimed?: boolean
}): SupabaseClient {
  return {
    from() {
      const state = {
        statusEq: undefined as unknown,
        sawLimit: false,
        isUpdate: false,
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const chain = () => b
      b.select = chain
      b.eq = (col: string, val: unknown) => {
        if (col === 'status') state.statusEq = val
        return b
      }
      b.in = chain
      b.not = chain
      b.is = chain
      b.or = chain
      b.order = chain
      b.update = () => {
        state.isUpdate = true
        return b
      }
      b.limit = () => {
        state.sawLimit = true
        return b
      }
      b.maybeSingle = () => Promise.resolve({
        data: state.isUpdate && options.claimed !== false ? { id: WAN3_ROW.id } : null,
        error: null,
      })
      b.then = (resolve: (v: unknown) => unknown) => {
        if (state.isUpdate) return resolve({ data: null, error: null })
        if (state.sawLimit && state.statusEq === 'completed') {
          return resolve({ data: options.settlementRows ?? [], error: null })
        }
        if (state.sawLimit) return resolve({ data: options.activeRows ?? [], error: null })
        return resolve({ data: [], error: null })
      }
      return b
    },
  } as unknown as SupabaseClient
}

function req(): NextRequest {
  return new NextRequest('https://x/api/cron/poll-dashscope', {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = CRON_SECRET
  vi.mocked(reconcileWan3Completion).mockResolvedValue('applied')
  vi.mocked(handleVideoCompletion).mockResolvedValue({ success: true, retryable: false, videoUrl: 'https://cdn.example/v.mp4' } as never)
})

describe('poll-dashscope WAN 3.0 settlement', () => {
  it('reconciles after a successful completion with DashScope usage durations', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient({ activeRows: [WAN3_ROW] }) as never)
    vi.mocked(pollWanJob).mockResolvedValue({
      status: 'completed',
      videoUrl: 'https://cdn.example/v.mp4',
      inputVideoDuration: 1,
      outputVideoDuration: 5,
    } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(handleVideoCompletion).toHaveBeenCalledTimes(1)
    expect(reconcileWan3Completion).toHaveBeenCalledTimes(1)
    expect(reconcileWan3Completion).toHaveBeenCalledWith(
      expect.anything(),
      WAN3_ROW,
      1,
      5,
    )
    expect(body.completed).toBe(1)
  })

  it('does not reconcile when the CAS loses to another completer', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      makeClient({ activeRows: [WAN3_ROW], claimed: false }) as never,
    )
    vi.mocked(pollWanJob).mockResolvedValue({
      status: 'completed',
      videoUrl: 'https://cdn.example/v.mp4',
      inputVideoDuration: 1,
      outputVideoDuration: 5,
    } as never)

    await GET(req())

    expect(handleVideoCompletion).not.toHaveBeenCalled()
    expect(reconcileWan3Completion).not.toHaveBeenCalled()
  })

  it('does not reconcile when completion is retryable', async () => {
    vi.mocked(handleVideoCompletion).mockResolvedValue({ success: false, retryable: true } as never)
    vi.mocked(createServiceClient).mockResolvedValue(makeClient({ activeRows: [WAN3_ROW] }) as never)
    vi.mocked(pollWanJob).mockResolvedValue({
      status: 'completed',
      videoUrl: 'https://cdn.example/v.mp4',
      inputVideoDuration: 1,
      outputVideoDuration: 5,
    } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(reconcileWan3Completion).not.toHaveBeenCalled()
    expect(body.stillRunning).toBe(1)
    expect(body.completed).toBe(0)
  })

  it('recovers settlement for a completed row whose first pass dropped usage', async () => {
    const completedRow = { ...WAN3_ROW, status: 'completed' as const }
    vi.mocked(createServiceClient).mockResolvedValue(
      makeClient({ activeRows: [], settlementRows: [completedRow] }) as never,
    )
    vi.mocked(pollWanJob).mockResolvedValue({
      status: 'completed',
      inputVideoDuration: 1,
      outputVideoDuration: 5,
    } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(handleVideoCompletion).not.toHaveBeenCalled()
    expect(reconcileWan3Completion).toHaveBeenCalledTimes(1)
    expect(reconcileWan3Completion).toHaveBeenCalledWith(
      expect.anything(),
      completedRow,
      1,
      5,
    )
    expect(body.reconciled).toBe(1)
    expect(body.completed).toBe(0)
  })
})
