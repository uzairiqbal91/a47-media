/**
 * poll-dashscope — #398 poll-time moderation escalation (R3 / KTD3).
 *
 * A video that submits fine but fails at POLL time must, while still `processing` and BEFORE any
 * refund, escalate to the Gemini Omni backup only when Omni could plausibly clear it: a stage ≥ 1 row
 * that hit a true-terminal, non-moderation code. Hard moderation/copyright codes refund immediately
 * (Omni is stricter); transient codes with retries left take the cheap same-model retry; stage-0 rows
 * are unchanged.
 *
 * We drive the real `GET` handler with mocked collaborators and assert which of
 * `attemptModerationFallback` vs `reconcileGenerationFailure` fires per failure shape.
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
import { attemptModerationFallback } from '@/lib/ai/moderation-fallback'
import { reconcileGenerationFailure } from '@/lib/ai/reconcile-generation-failure'

const CRON_SECRET = 'test-secret'

interface Row {
  id: string
  publisher_id: string
  media_request_id: string | null
  fallback_stage: number
  gen_retry_count: number
  external_task_id: string
}

function baseRow(over: Partial<Row>): Row {
  return {
    id: 'gen-x',
    publisher_id: 'user-1',
    media_request_id: 'request-1',
    fallback_stage: 0,
    gen_retry_count: 0,
    external_task_id: 'task-x',
    ...over,
  }
}

/** Service-client mock: the active-task SELECT (ends in `.limit()`) resolves to `activeRows`; every
 *  other awaited query (stale-cleanup SELECT, CAS updates) resolves empty. */
function makeClient(activeRows: Row[]): SupabaseClient {
  return {
    from() {
      let sawLimit = false
      let columns: string[] = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const chain = () => b
      b.select = (selected: string) => { columns = selected.split(',').map(column => column.trim()); return b }
      b.eq = (col: string, val: unknown) => {
        if (col === 'status') b._statusEq = val
        return b
      }
      b.in = (col: string, val: unknown) => {
        if (col === 'status') b._statusIn = val
        return b
      }
      b.not = chain
      b.is = chain
      b.or = chain
      b.order = chain
      b.update = chain
      b.limit = () => {
        sawLimit = true
        return b
      }
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
      b.then = (resolve: (v: unknown) => unknown) => {
        const isSettlement = b._statusEq === 'completed'
        return resolve({
          data: sawLimit && !isSettlement
            ? activeRows.map(row => Object.fromEntries(columns.map(column => [column, row[column as keyof Row]])))
            : [],
          error: null,
        })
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
  vi.mocked(reconcileGenerationFailure).mockResolvedValue('failed')
  vi.mocked(attemptModerationFallback).mockResolvedValue(true)
})

describe('poll-dashscope escalation (#398)', () => {
  it('stage 1 + non-transient non-moderation code → escalates to Omni, no reconcile/refund', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([baseRow({ fallback_stage: 1 })]) as never)
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'SomeTerminalError' } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(attemptModerationFallback).toHaveBeenCalledTimes(1)
    expect(attemptModerationFallback).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      publisher_id: 'user-1', media_request_id: 'request-1',
    }), expect.any(String))
    expect(reconcileGenerationFailure).not.toHaveBeenCalled()
    expect(body.stillRunning).toBe(1)
    expect(body.failed).toBe(0)
  })

  it('stage 1 + DataInspectionFailed → no Omni, immediate reconcile (fail+refund)', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([baseRow({ fallback_stage: 1 })]) as never)
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'DataInspectionFailed' } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(reconcileGenerationFailure).toHaveBeenCalledTimes(1)
    expect(body.failed).toBe(1)
  })

  it('stage 1 + IPInfringementSuspect → no Omni, immediate reconcile', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([baseRow({ fallback_stage: 1 })]) as never)
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'IPInfringementSuspect' } as never)

    await GET(req())

    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(reconcileGenerationFailure).toHaveBeenCalledTimes(1)
  })

  it('stage 1 + transient code with retries left → same-model retry, no escalation', async () => {
    vi.mocked(reconcileGenerationFailure).mockResolvedValue('retried')
    vi.mocked(createServiceClient).mockResolvedValue(
      makeClient([baseRow({ fallback_stage: 1, gen_retry_count: 0 })]) as never,
    )
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'InvalidParameter' } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(reconcileGenerationFailure).toHaveBeenCalledTimes(1)
    expect(body.stillRunning).toBe(1)
  })

  it('stage 1 + transient code but retries exhausted → escalates (true terminal)', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      makeClient([baseRow({ fallback_stage: 1, gen_retry_count: 2 })]) as never,
    )
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'InvalidParameter' } as never)

    await GET(req())

    expect(attemptModerationFallback).toHaveBeenCalledTimes(1)
    expect(reconcileGenerationFailure).not.toHaveBeenCalled()
  })

  it('stage 0 failure → never escalates, existing reconcile unchanged', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([baseRow({ fallback_stage: 0 })]) as never)
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'SomeTerminalError' } as never)

    await GET(req())

    expect(attemptModerationFallback).not.toHaveBeenCalled()
    expect(reconcileGenerationFailure).toHaveBeenCalledTimes(1)
  })

  it('escalation that fails to take (chain exhausted) falls through to reconcile', async () => {
    vi.mocked(attemptModerationFallback).mockResolvedValue(false)
    vi.mocked(createServiceClient).mockResolvedValue(makeClient([baseRow({ fallback_stage: 2 })]) as never)
    vi.mocked(pollWanJob).mockResolvedValue({ status: 'failed', errorCode: 'SomeTerminalError' } as never)

    const res = await GET(req())
    const body = await res.json()

    expect(attemptModerationFallback).toHaveBeenCalledTimes(1)
    expect(reconcileGenerationFailure).toHaveBeenCalledTimes(1)
    expect(body.failed).toBe(1)
  })
})
