import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  adoptProviderCallback: vi.fn(async () => true),
  readFalQueuePhase: vi.fn(async () => 'running'),
  verifyFalWebhook: vi.fn(async () => true),
  refundVideoCredits: vi.fn(async () => true),
  state: { row: null as Record<string, unknown> | null, lookups: [] as Array<Record<string, unknown>> },
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => ({
    from: () => {
      const filters: Record<string, unknown> = {}
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (column: string, value: unknown) => {
        filters[column] = value
        return chain
      }
      chain.maybeSingle = async () => {
        mocks.state.lookups.push({ ...filters })
        return { data: 'id' in filters ? mocks.state.row : null, error: null }
      }
      return chain
    },
  }),
}))
vi.mock('@/lib/ai/fal-kling-video-provider', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/ai/fal-kling-video-provider')>(),
  verifyFalWebhook: mocks.verifyFalWebhook,
  readFalQueuePhase: mocks.readFalQueuePhase,
}))
vi.mock('@/lib/ai/settle-indeterminate-submits', () => ({ adoptProviderCallback: mocks.adoptProviderCallback }))
vi.mock('@/lib/credits/refund-video-credits', () => ({ refundVideoCredits: mocks.refundVideoCredits }))
vi.mock('@/lib/storage/handle-video-completion', () => ({ handleVideoCompletion: vi.fn() }))
vi.mock('@/lib/ai/kling-reconcile', () => ({ reconcileKlingCompletion: vi.fn(), resolutionFromOptions: vi.fn() }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({ drainPendingJobs: vi.fn(async () => undefined) }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow: vi.fn(async () => undefined) }))

import { falCallbackUrlForRow } from '@/lib/ai/fal-kling-video-provider'
import { POST } from './route'

const ROW = '123e4567-e89b-12d3-a456-426614174000'
const REQUEST = '01a180f0-cab1-78a1-a1e1-7c5808cc8217'
const ENDPOINT = 'fal-ai/kling-video/v3/standard/image-to-video'
const BASE = 'https://app.example/api/webhook/fal-kling-video'

function callback(url: string, requestHeader = REQUEST) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'x-fal-webhook-request-id': requestHeader },
    body: JSON.stringify({ request_id: REQUEST, status: 'OK', payload: { video: { url: 'https://v3.fal.media/out.mp4' } } }),
  })
}

const flaggedRow = (over: Record<string, unknown> = {}) => ({
  status: 'processing',
  external_task_id: null,
  options: { transport: 'fal', falEndpointId: ENDPOINT, submitIndeterminate: { provider: 'fal', at: '2026-10-28T08:00:00.000Z', accountIndex: null, reason: 'timeout' } },
  ...over,
})

describe('FAL webhook claims a row whose submit got no answer (ENG-1386)', () => {
  beforeEach(() => {
    process.env.FAL_KEY = 'fal-test-key'
    mocks.adoptProviderCallback.mockClear()
    mocks.readFalQueuePhase.mockReset().mockResolvedValue('running')
    mocks.verifyFalWebhook.mockReset().mockResolvedValue(true)
    mocks.refundVideoCredits.mockClear()
    mocks.state.row = flaggedRow()
    mocks.state.lookups = []
  })

  it('claims the request once FAL confirms it with our key, then looks the row up by it', async () => {
    const res = await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    expect(res.status).toBe(200)
    expect(mocks.readFalQueuePhase).toHaveBeenCalledWith(REQUEST, ENDPOINT)
    expect(mocks.adoptProviderCallback).toHaveBeenCalledWith(expect.anything(), ROW, 'fal', REQUEST)
    expect(mocks.state.lookups.at(-1)).toMatchObject({ external_task_id: REQUEST, provider: 'fal' })
  })

  it('claims a Seedance face overflow the same way, polled under its own endpoint (ENG-1779)', async () => {
    const seedance = 'bytedance/seedance-2.5/reference-to-video'
    mocks.state.row = flaggedRow({ options: { ...flaggedRow().options, falEndpointId: seedance } })
    const res = await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    expect(res.status).toBe(200)
    expect(mocks.readFalQueuePhase).toHaveBeenCalledWith(REQUEST, seedance)
    expect(mocks.adoptProviderCallback).toHaveBeenCalledWith(expect.anything(), ROW, 'fal', REQUEST)
  })

  it('refuses a missing or forged token, or a token for another row', async () => {
    const other = new URL(falCallbackUrlForRow(BASE, '00000000-0000-4000-8000-000000000000')!)
    const urls = [
      `${BASE}?row=${ROW}`,
      `${BASE}?row=${ROW}&token=${'0'.repeat(64)}`,
      `${BASE}?row=${ROW}&token=${other.searchParams.get('token')}`,
    ]
    for (const url of urls) await POST(callback(url))
    expect(mocks.readFalQueuePhase).not.toHaveBeenCalled()
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
  })

  it('refuses an unsigned callback before reading the row', async () => {
    mocks.verifyFalWebhook.mockResolvedValue(false)
    const res = await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    expect(res.status).toBe(401)
    expect(mocks.state.lookups).toEqual([])
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
  })

  it('ignores a callback whose signed request id is not the body one', async () => {
    await POST(callback(falCallbackUrlForRow(BASE, ROW)!, 'some-other-request'))
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
  })

  it('does not claim a request FAL does not know, and refunds nothing', async () => {
    mocks.readFalQueuePhase.mockResolvedValue('missing')
    const res = await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    expect(res.status).toBe(200)
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
    expect(mocks.refundVideoCredits).not.toHaveBeenCalled()
  })

  it('asks FAL to call again when its status endpoint cannot answer', async () => {
    mocks.readFalQueuePhase.mockRejectedValue(new Error('timeout'))
    const res = await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    expect(res.status).toBe(503)
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
  })

  it('leaves an unflagged row, one that already has a request id, or a settled row alone', async () => {
    for (const row of [flaggedRow({ options: { transport: 'fal', falEndpointId: ENDPOINT } }), flaggedRow({ external_task_id: 'req-0' }), flaggedRow({ status: 'failed' })]) {
      mocks.state.row = row
      await POST(callback(falCallbackUrlForRow(BASE, ROW)!))
    }
    expect(mocks.readFalQueuePhase).not.toHaveBeenCalled()
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
  })

  it('handles an ordinary callback with no row exactly as before', async () => {
    await POST(callback(BASE))
    expect(mocks.adoptProviderCallback).not.toHaveBeenCalled()
    expect(mocks.state.lookups).toEqual([{ external_task_id: REQUEST, provider: 'fal', status: 'processing' }])
  })
})
