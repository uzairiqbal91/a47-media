/**
 * poll-dashscope — ENG-1533: a DashScope task is settled by DashScope's answer, never by a timer.
 *
 * A 30s Wan 3.0 render can run past the 30-minute stale cutoff. While DashScope still reports it
 * PENDING/RUNNING it keeps its charge; a finished one is delivered; only a row DashScope never gave a
 * task id is failed and refunded on time. A task still unsettled after a day goes to ops, once.
 *
 * The real `GET` handler runs against a small in-memory table that applies the handler's filters,
 * including the stale cutoff `.or(...)`, so the time rules are exercised rather than mocked away.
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
vi.mock('@/lib/ai/video-generation-idle', () => ({
  hasProviderProcessingPolls: vi.fn(() => Promise.resolve(true)),
  hasUsageSettlementWork: vi.fn(() => Promise.resolve(false)),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: vi.fn(() => Promise.resolve({ outcome: 'inserted', alertId: 'alert-1', context: {}, status: 'open', occurrenceCount: 1 })),
}))

import { GET } from '@/app/api/cron/poll-dashscope/route'
import { createServiceClient } from '@/lib/supabase/server'
import { pollWanJob } from '@/lib/ai/dashscope-video-provider'
import { handleVideoCompletion } from '@/lib/storage/handle-video-completion'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

const CRON_SECRET = 'test-secret'
const MINUTE = 60 * 1000

type Row = Record<string, unknown> & { id: string }

function ago(ms: number): string {
  return new Date(Date.now() - ms).toISOString()
}

function wanRow(over: Partial<Row> & { id: string }): Row {
  return {
    publisher_id: 'user-1',
    media_request_id: null,
    prompt: 'A city at night',
    model: 'wan3.0-t2v',
    provider: 'dashscope',
    options: {},
    fallback_stage: 0,
    external_task_id: `task-${over.id}`,
    status: 'processing',
    credit_cost: 1458,
    created_at: ago(35 * MINUTE),
    processing_started_at: ago(35 * MINUTE),
    gen_retry_count: 0,
    usage_reconciliation_status: null,
    ...over,
  }
}

function field(row: Row, column: string): unknown {
  const json = column.match(/^(\w+)->>(\w+)$/)
  if (json) {
    const value = row[json[1]]
    return value && typeof value === 'object' ? (value as Record<string, unknown>)[json[2]] ?? null : null
  }
  return row[column] ?? null
}

/** The stale cutoff the handler uses: `processing_started_at.lt.X,and(processing_started_at.is.null,created_at.lt.X)`. */
function matchesAttemptCutoff(row: Row, expression: string): boolean {
  const cutoff = expression.match(/processing_started_at\.lt\.([^,]+),/)?.[1]
  if (!cutoff) throw new Error(`unexpected .or() filter: ${expression}`)
  const started = row.processing_started_at as string | null
  return started ? started < cutoff : (row.created_at as string) < cutoff
}

function makeClient(table: Row[], hooks?: { beforeUpdate?: (patch: Record<string, unknown>) => void }): SupabaseClient {
  return {
    from() {
      const filters: Array<(row: Row) => boolean> = []
      let patch: Record<string, unknown> | null = null
      let limit = Infinity
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const matching = () => table.filter(row => filters.every(test => test(row))).slice(0, limit)
      const run = () => {
        const rows = matching()
        if (patch) for (const row of rows) Object.assign(row, patch)
        return rows
      }
      b.select = () => b
      b.update = (next: Record<string, unknown>) => {
        hooks?.beforeUpdate?.(next)
        patch = next
        return b
      }
      b.eq = (col: string, val: unknown) => { filters.push(row => field(row, col) === val); return b }
      b.in = (col: string, vals: unknown[]) => { filters.push(row => vals.includes(field(row, col))); return b }
      b.is = (col: string, val: null) => { filters.push(row => field(row, col) === val); return b }
      b.not = (col: string, _op: 'is', val: null) => { filters.push(row => field(row, col) !== val); return b }
      b.or = (expression: string) => { filters.push(row => matchesAttemptCutoff(row, expression)); return b }
      b.order = () => b
      b.limit = (n: number) => { limit = n; return b }
      b.maybeSingle = () => Promise.resolve({ data: run()[0] ?? null, error: null })
      b.then = (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: run(), error: null })
      return b
    },
  } as unknown as SupabaseClient
}

async function runCron(table: Row[]) {
  vi.mocked(createServiceClient).mockResolvedValue(makeClient(table))
  const res = await GET(new NextRequest('http://localhost/api/cron/poll-dashscope', {
    headers: { authorization: `Bearer ${CRON_SECRET}` },
  }))
  return res.json()
}

const refundedIds = () => vi.mocked(refundVideoCredits).mock.calls.map(call => call[1])

describe('poll-dashscope stale sweep (ENG-1533)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = CRON_SECRET
  })

  it('keeps the charge on a 35-minute render DashScope still reports as running', async () => {
    const row = wanRow({ id: 'rendering' })
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'processing' } as Awaited<ReturnType<typeof pollWanJob>>)

    await runCron([row])

    expect(row.status).toBe('processing')
    expect(refundedIds()).toEqual([])
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('delivers a 35-minute render that has finished instead of refunding it', async () => {
    const row = wanRow({ id: 'finished' })
    vi.mocked(pollWanJob).mockResolvedValue({
      status: 'completed', videoUrl: 'https://dashscope.test/out.mp4',
    } as Awaited<ReturnType<typeof pollWanJob>>)
    vi.mocked(handleVideoCompletion).mockResolvedValue({ success: true } as Awaited<ReturnType<typeof handleVideoCompletion>>)

    await runCron([row])

    expect(handleVideoCompletion).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'finished' }), 'https://dashscope.test/out.mp4', 'poll')
    expect(refundedIds()).toEqual([])
  })

  it('still fails and refunds a stale row DashScope never gave a task id', async () => {
    const row = wanRow({ id: 'never-sent', external_task_id: null })

    await runCron([row])

    expect(row.status).toBe('failed')
    expect(row.error_message).toBe('Generation timed out')
    expect(refundedIds()).toEqual(['never-sent'])
  })

  it('does not refund a stale row that gained a task id before the timeout write', async () => {
    const row = wanRow({ id: 'late-task', external_task_id: null })
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([row], {
      beforeUpdate: (patch) => {
        if (patch.error_message === 'Generation timed out') row.external_task_id = 'task-late'
      },
    }))
    const res = await GET(new NextRequest('http://localhost/api/cron/poll-dashscope', {
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    }))
    await res.json()

    expect(row.status).toBe('processing')
    expect(row.external_task_id).toBe('task-late')
    expect(refundedIds()).toEqual([])
  })

  it('escalates a task still unsettled after a day to ops once, without refunding it', async () => {
    const row = wanRow({ id: 'overdue', created_at: ago(25 * 60 * MINUTE), processing_started_at: ago(25 * 60 * MINUTE) })
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'unknown' } as Awaited<ReturnType<typeof pollWanJob>>)

    const body = await runCron([row])
    await runCron([row])

    expect(body.overdueAlerted).toBe(1)
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      kind: 'dashscope_task_overdue',
      dedupeKey: 'overdue',
    }))
    expect((row.options as Record<string, unknown>).dashscopeOverdueAlertedAt).toEqual(expect.any(String))
    expect(row.status).toBe('processing')
    expect(refundedIds()).toEqual([])
  })
})
