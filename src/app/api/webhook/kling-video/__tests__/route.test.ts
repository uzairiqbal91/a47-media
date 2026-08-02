/**
 * Kling webhook receiver tests (ENG-205 U7).
 *
 * Pins: both documented callback shapes complete a row identically (the one-character
 * 'succeeded'/'succeed' difference must never drop a completion), unrecognised payloads are
 * surfaced as errors rather than silently acked, the async over-limit failure re-queues with
 * the charge held, non-retryable failures refund in full, and the CAS keeps webhook/poll
 * races single-winner.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const { refundVideoCredits, handleVideoCompletion, drainPendingJobs, syncGenerationFeedRow, mockDb } = vi.hoisted(() => ({
  refundVideoCredits: vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true),
  handleVideoCompletion: vi.fn(async () => ({ success: true as const, videoUrl: 'u', source: 'cdn' as const })),
  drainPendingJobs: vi.fn(async () => ({ submitted: 0, failed: 0, skipped: 0 })),
  syncGenerationFeedRow: vi.fn(async () => undefined),
  mockDb: {
    row: null as Record<string, unknown> | null,
    casLoses: false,
    updates: [] as Array<{ payload: Record<string, unknown>; eqs: Record<string, unknown> }>,
  },
}))

vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits }))
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow }))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(async () => {
    function builder() {
      const state = { verb: 'select', payload: null as Record<string, unknown> | null, eqs: {} as Record<string, unknown> }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = () => b
      b.update = (p: Record<string, unknown>) => { state.verb = 'update'; state.payload = p; return b }
      b.eq = (c: string, v: unknown) => { state.eqs[c] = v; return b }
      b.maybeSingle = async () => {
        if (state.verb === 'select') return { data: mockDb.row, error: null }
        mockDb.updates.push({ payload: state.payload!, eqs: { ...state.eqs } })
        if (mockDb.casLoses) return { data: null, error: null }
        return { data: { id: state.eqs.id }, error: null }
      }
      b.then = (onF: (v: unknown) => unknown) => b.maybeSingle().then(onF)
      return b
    }
    return { from: () => builder() }
  }),
}))

import { POST } from '@/app/api/webhook/kling-video/route'
import { KLING_OVER_LIMIT_MESSAGE } from '@/lib/ai/kling-video-provider'

const SECRET = 'kling-hook-secret'

function makeRequest(body: unknown, token: string | null = SECRET): NextRequest {
  const url = `https://ours.test/api/webhook/kling-video${token !== null ? `?token=${token}` : ''}`
  return new NextRequest(url, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

const processingRow = () => ({
  id: 'row-1',
  publisher_id: 'user-1',
  status: 'processing',
  credit_cost: 5,
  client_workspace_id: null,
})

const newShapeSuccess = {
  id: 'task-1',
  status: 'succeeded',
  outputs: [{ type: 'video', url: 'https://v15-kling-fdl.klingai.com/out.mp4', duration: '5.041' }],
  billing: [{ charge_type: 'unit', amount: '3', package_type: 'video' }],
}

const legacyShapeSuccess = {
  task_id: 'task-1',
  task_status: 'succeed', // legacy enum — one character from the new shape's 'succeeded'
  task_result: { videos: [{ id: 'v1', url: 'https://v15-kling-fdl.klingai.com/out.mp4', duration: '5' }] },
}

beforeEach(() => {
  vi.stubEnv('KLING_WEBHOOK_SECRET', SECRET)
  mockDb.row = processingRow()
  mockDb.casLoses = false
  mockDb.updates = []
  refundVideoCredits.mockClear()
  handleVideoCompletion.mockClear()
  drainPendingJobs.mockClear()
  syncGenerationFeedRow.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('auth', () => {
  it('rejects a wrong or absent token', async () => {
    expect((await POST(makeRequest(newShapeSuccess, 'wrong'))).status).toBe(401)
    expect((await POST(makeRequest(newShapeSuccess, null))).status).toBe(401)
    expect(mockDb.updates).toHaveLength(0)
  })
})

describe('payload shapes (KTD4)', () => {
  it('completes a row from the NEW shape', async () => {
    const res = await POST(makeRequest(newShapeSuccess))
    expect(res.status).toBe(200)
    expect(mockDb.updates[0].payload).toMatchObject({ status: 'downloading' })
    expect(handleVideoCompletion).toHaveBeenCalledWith(
      expect.anything(), expect.objectContaining({ id: 'row-1' }),
      'https://v15-kling-fdl.klingai.com/out.mp4', 'webhook'
    )
    expect(drainPendingJobs).toHaveBeenCalled()
  })

  it('completes a row from the LEGACY shape identically', async () => {
    const res = await POST(makeRequest(legacyShapeSuccess))
    expect(res.status).toBe(200)
    expect(mockDb.updates[0].payload).toMatchObject({ status: 'downloading' })
    expect(handleVideoCompletion).toHaveBeenCalledWith(
      expect.anything(), expect.anything(),
      'https://v15-kling-fdl.klingai.com/out.mp4', 'webhook'
    )
  })

  it('answers an unrecognised payload with 400, never a silent ack', async () => {
    const res = await POST(makeRequest({ some: 'third-shape', payload: true }))
    expect(res.status).toBe(400)
    expect(mockDb.updates).toHaveLength(0)
    expect(handleVideoCompletion).not.toHaveBeenCalled()
  })

  it('acks non-terminal statuses without DB work', async () => {
    for (const body of [{ id: 't', status: 'submitted' }, { id: 't', status: 'processing' }]) {
      const res = await POST(makeRequest(body))
      expect(res.status).toBe(200)
    }
    expect(mockDb.updates).toHaveLength(0)
  })
})

describe('failure handling', () => {
  it('re-queues the async over-limit failure with the charge held — no refund (KTD2)', async () => {
    const res = await POST(makeRequest({ id: 'task-1', status: 'failed', message: KLING_OVER_LIMIT_MESSAGE }))
    expect(res.status).toBe(200)
    expect(mockDb.updates[0].payload).toMatchObject({ status: 'pending', external_task_id: null })
    expect(refundVideoCredits).not.toHaveBeenCalled()
    expect(drainPendingJobs).toHaveBeenCalled() // a slot just freed
  })

  it('fails and refunds in full on a moderation failure, whatever billing[] says (R13/KTD8)', async () => {
    const res = await POST(makeRequest({
      id: 'task-1',
      status: 'failed',
      message: 'triggered the content security policy',
      billing: [{ charge_type: 'unit', amount: '3' }], // Kling charged us — user still refunded
    }))
    expect(res.status).toBe(200)
    expect(mockDb.updates[0].payload).toMatchObject({ status: 'failed' })
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
    expect(refundVideoCredits.mock.calls[0][3]).toBe(5)
  })

  it('handles the legacy failure shape too', async () => {
    const res = await POST(makeRequest({ task_id: 'task-1', task_status: 'failed', task_status_msg: 'generation error' }))
    expect(res.status).toBe(200)
    expect(refundVideoCredits).toHaveBeenCalledTimes(1)
  })
})

describe('idempotency', () => {
  it('acks without completing when another handler already claimed the row', async () => {
    mockDb.casLoses = true
    const res = await POST(makeRequest(newShapeSuccess))
    expect(res.status).toBe(200)
    expect(handleVideoCompletion).not.toHaveBeenCalled()
  })

  it('acks and ignores a callback for an unknown or already-terminal task', async () => {
    mockDb.row = null
    const res = await POST(makeRequest(newShapeSuccess))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: true })
    expect(mockDb.updates).toHaveLength(0)
  })
})
