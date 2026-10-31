/**
 * poll-byteplus — ENG-1781 #3: a failed completion write hands the row back instead of stranding it.
 *
 * The poller claims a finished job processing → downloading, then the real `handleVideoCompletion`
 * writes the CDN link. When that write hits a database error (retryable), or the loop throws after
 * the claim, the row goes back to `processing` so the next tick retries it. Before this fix it
 * stayed `downloading` forever, held a BytePlus slot, and was counted as completed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/ai/ai-video-providers', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/ai-video-providers')>('@/lib/ai/ai-video-providers')
  return { ...actual, pollSeedanceJob: vi.fn() }
})
vi.mock('@/lib/ai/byteplus-accounts', () => ({ getKeyForAccount: vi.fn(() => 'key') }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: vi.fn() }))
vi.mock('@/lib/costs/video-cost', () => ({ recordVideoGenerationCost: vi.fn() }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/ai/reconcile-generation-failure', () => ({ requeueSeedanceEditRefusal: vi.fn(() => Promise.resolve(false)) }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/ai/seedance-reconcile', () => ({ reconcileSeedanceCompletion: vi.fn() }))
vi.mock('@/lib/ai/seedance-2-5-reconcile', () => ({ reconcileSeedance25Completion: vi.fn() }))
vi.mock('@/lib/ai/video-generation-idle', () => ({
  hasProviderProcessingPolls: vi.fn(() => Promise.resolve(true)),
  hasUsageSettlementWork: vi.fn(() => Promise.resolve(false)),
}))

import { GET } from '@/app/api/cron/poll-byteplus/route'
import { createServiceClient } from '@/lib/supabase/server'
import { pollSeedanceJob } from '@/lib/ai/ai-video-providers'
import { reconcileSeedanceCompletion } from '@/lib/ai/seedance-reconcile'

const CRON_SECRET = 'test-secret'
const VIDEO_URL = 'https://ark-content-generation-ap-southeast-1.bytepluses.com/clip.mp4'

type Row = Record<string, unknown> & { id: string }

function seedanceRow(): Row {
  return {
    id: 'vid-1',
    publisher_id: 'user-1',
    model: 'seedance-2-0',
    provider: 'byteplus',
    status: 'processing',
    external_task_id: 'task-1',
    account_index: 0,
    credit_cost: 500,
    client_workspace_id: null,
    options: {},
    updated_at: new Date(Date.now() - 60_000).toISOString(),
  }
}

/**
 * In-memory table. `failCompletedWrite` makes the downloading → completed write return a DB error;
 * `throwCompletedWrite` makes it throw, like a dropped connection.
 */
function makeClient(table: Row[], opts: { failCompletedWrite?: boolean; throwCompletedWrite?: boolean } = {}): SupabaseClient {
  return {
    from() {
      const filters: Array<(r: Row) => boolean> = []
      let patch: Record<string, unknown> | null = null
      let limit = Infinity
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const run = () => {
        if (patch?.status === 'completed' && opts.throwCompletedWrite) throw new Error('socket hang up')
        if (patch?.status === 'completed' && opts.failCompletedWrite) {
          return { data: null, error: { message: 'connection reset' } }
        }
        const rows = table.filter(r => filters.every(test => test(r))).slice(0, limit)
        if (patch) for (const r of rows) Object.assign(r, patch)
        return { data: rows, error: null }
      }
      b.select = () => b
      b.update = (next: Record<string, unknown>) => { patch = next; return b }
      b.eq = (col: string, val: unknown) => { filters.push(r => r[col] === val); return b }
      b.in = (col: string, vals: unknown[]) => { filters.push(r => vals.includes(r[col])); return b }
      b.not = (col: string, _op: 'is', val: null) => { filters.push(r => (r[col] ?? null) !== val); return b }
      b.lt = (col: string, val: string) => { filters.push(r => (r[col] as string) < val); return b }
      b.order = () => b
      b.limit = (n: number) => { limit = n; return b }
      b.maybeSingle = () => {
        const { data, error } = run()
        return Promise.resolve({ data: data?.[0] ?? null, error })
      }
      b.then = (resolve: (value: unknown) => unknown) => resolve(run())
      return b
    },
  } as unknown as SupabaseClient
}

async function tick() {
  const response = await GET(new NextRequest('http://localhost/api/cron/poll-byteplus', {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  }))
  return response.json()
}

describe('poll-byteplus downloading claim', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = CRON_SECRET
    vi.mocked(pollSeedanceJob).mockResolvedValue({ status: 'succeeded', videoUrl: VIDEO_URL } as never)
  })

  it('hands the row back to processing when the completion write hits a database error', async () => {
    const table = [seedanceRow()]
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(table, { failCompletedWrite: true }))

    const body = await tick()

    expect(table[0].status).toBe('processing')
    expect(body).toMatchObject({ completed: 0, pending: 1 })
    expect(reconcileSeedanceCompletion).not.toHaveBeenCalled()
  })

  it('hands the row back when the completion write throws', async () => {
    const table = [seedanceRow()]
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(table, { throwCompletedWrite: true }))

    const body = await tick()

    expect(table[0].status).toBe('processing')
    expect(body).toMatchObject({ completed: 0, pending: 1 })
  })

  it('leaves a completed row completed when a later step throws', async () => {
    const table = [seedanceRow()]
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(table))
    vi.mocked(reconcileSeedanceCompletion).mockImplementationOnce(() => {
      throw new Error('reconcile blew up')
    })

    await tick()

    expect(table[0].status).toBe('completed')
  })

  it('completes normally and counts it once', async () => {
    const table = [seedanceRow()]
    vi.mocked(createServiceClient).mockResolvedValue(makeClient(table))

    const body = await tick()

    expect(table[0]).toMatchObject({ status: 'completed', video_url: VIDEO_URL })
    expect(body).toMatchObject({ completed: 1, pending: 0 })
  })
})
