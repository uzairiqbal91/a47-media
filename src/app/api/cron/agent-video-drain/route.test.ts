/**
 * U7 (#382) — route-level tests for the agent-video drain cron: CRON_SECRET auth, the scoped query, the
 * #380 stitch watchdog leg, and per-item render/reconcile.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const reclaimMock = vi.fn(async (..._a: unknown[]) => ({ reverted: 0 }))
const renderMock = vi.fn(async (..._a: unknown[]) => ({ ok: true, submitted: 1 }))
const reconcileMock = vi.fn(async (..._a: unknown[]) => ({ reconciled: 0, rendered: false }))

let serviceClient: { client: unknown; filters: { in: Record<string, unknown>; eq: Record<string, unknown> } }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => serviceClient.client }))
vi.mock('@/lib/agent/video/render-scenes', () => ({
  renderApprovedScenes: (...a: unknown[]) => renderMock(...a),
  reconcileAgentVideoScenes: (...a: unknown[]) => reconcileMock(...a),
}))
vi.mock('@/lib/agent/video/stitch', () => ({ reclaimStalledStitches: (...a: unknown[]) => reclaimMock(...a) }))

import { GET } from './route'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'

const SECRET = 'cron-sekret'

function makeServiceClient(rows: unknown[]) {
  const filters = { in: {} as Record<string, unknown>, eq: {} as Record<string, unknown> }
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.in = (col: string, vals: unknown) => { filters.in[col] = vals; return b }
  b.eq = (col: string, val: unknown) => { filters.eq[col] = val; return b }
  b.like = () => b
  b.not = () => b
  b.order = () => b
  b.limit = async () => ({ data: rows, error: null })
  return { client: b, filters }
}

function row(id: string) {
  return { id, run_id: `run-${id}`, client_workspace_id: 'ws-1', runs: { id: `run-${id}`, publisher_id: 'pub-1', metadata: { agent_video: { aspectRatio: '9:16' } } } }
}

function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  serviceClient = makeServiceClient([row('a')])
})
afterEach(() => { delete process.env.CRON_SECRET })

describe('GET agent-video-drain', () => {
  it('401 with a missing bearer → no reclaim/render/reconcile', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
    expect(reclaimMock).not.toHaveBeenCalled()
    expect(renderMock).not.toHaveBeenCalled()
    expect(reconcileMock).not.toHaveBeenCalled()
  })

  it('401 with a wrong bearer', async () => {
    const res = await GET(req('Bearer nope'))
    expect(res.status).toBe(401)
    expect(reclaimMock).not.toHaveBeenCalled()
  })

  it('valid token: runs the stitch watchdog, the scoped query, and per-item render+reconcile', async () => {
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    // #380 watchdog leg runs first.
    expect(reclaimMock).toHaveBeenCalledTimes(1)
    // Scoped to approved agent-video storyboards in the two live states.
    expect(serviceClient.filters.in['video_status']).toEqual(['storyboarding', 'rendering'])
    expect(serviceClient.filters.eq['review_status']).toBe('approved')
    expect(serviceClient.filters.eq['content->>kind']).toBe(AGENT_VIDEO_STORYBOARD_KIND)
    // Per-item work, attributed to the run publisher.
    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(reconcileMock).toHaveBeenCalledTimes(1)
    expect((renderMock.mock.calls[0][0] as Record<string, unknown>).actorUserId).toBe('pub-1')
  })

  it('skips reclaim/render when the idle probe finds nothing drainable', async () => {
    serviceClient = makeServiceClient([])
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      processed: 0,
      skipped_idle: true,
      stitchReverted: 0,
      items: [],
    })
    expect(reclaimMock).not.toHaveBeenCalled()
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('a per-item render throw is isolated (still 200, reconcile of that item skipped, watchdog still ran)', async () => {
    serviceClient = makeServiceClient([row('a'), row('b')])
    renderMock.mockRejectedValueOnce(new Error('boom')) // item a throws
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(reclaimMock).toHaveBeenCalledTimes(1)
    // Both items attempted render; the throwing one skipped its reconcile, the other completed.
    expect(renderMock).toHaveBeenCalledTimes(2)
    expect(reconcileMock).toHaveBeenCalledTimes(1)
  })
})
