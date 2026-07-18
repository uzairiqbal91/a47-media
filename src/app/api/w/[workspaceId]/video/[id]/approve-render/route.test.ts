/**
 * U7 (#382) — route-level auth/gate/actor tests for POST approve-render (incl. the #381 retry gate).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'human-approver' }
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const renderApprovedScenesMock = vi.fn(async (..._a: unknown[]) => ({ ok: true, submitted: 1, remaining: 0 }))
vi.mock('@/lib/agent/video/render-scenes', () => ({ renderApprovedScenes: (...a: unknown[]) => renderApprovedScenesMock(...a) }))

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'

const WS = 'ws-1'
const CO = 'co-1'
const PUBLISHER = 'run-owner'

function makeClient(co: Record<string, unknown> | null) {
  const updates: Array<Record<string, unknown>> = []
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.maybeSingle = async () => ({ data: co, error: null })
  b.update = (vals: Record<string, unknown>) => { updates.push(vals); return b }
  b.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res)
  return { client: b as never, updates }
}

function co(overrides: Record<string, unknown> = {}, sections: unknown[] = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p' }]) {
  return {
    id: CO,
    content: { kind: AGENT_VIDEO_STORYBOARD_KIND },
    review_status: 'pending_review',
    video_status: 'storyboarding',
    run_id: 'run-1',
    runs: { id: 'run-1', publisher_id: PUBLISHER, storyboard: { sections }, metadata: { agent_video: { aspectRatio: '9:16' } } },
    ...overrides,
  }
}

function authorize(client: never) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: 'human-approver', workspaceId: WS } as never)
}

const req = () => ({}) as never
const ctx = { params: Promise.resolve({ workspaceId: WS, id: CO }) }

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-approver' }
})

describe('POST approve-render', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    const res = await POST(req(), ctx)
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403 when the actor is not authorized for the workspace', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(403)
    expect(renderApprovedScenesMock).not.toHaveBeenCalled()
  })

  it('404 when the item is not in this workspace', async () => {
    const { client } = makeClient(null)
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(404)
  })

  it('400 for a non-storyboard kind', async () => {
    const { client } = makeClient(co({ content: { kind: 'text_post' } }))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(400)
  })

  it('409 when already rendering', async () => {
    const { client } = makeClient(co({ video_status: 'rendering', review_status: 'approved' }))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(409)
    expect(renderApprovedScenesMock).not.toHaveBeenCalled()
  })

  it('409 for a CLEAN rendered item (no failed scene → nothing to retry)', async () => {
    const sections = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p', render_status: 'completed' }]
    const { client } = makeClient(co({ video_status: 'rendered', review_status: 'approved' }, sections))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(409)
  })

  it('happy path: approves and renders with actorUserId = run.publisher_id, retryFailed=false', async () => {
    const { client, updates } = makeClient(co())
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    // The RENDER is attributed to the run owner, not the approver.
    expect(renderApprovedScenesMock).toHaveBeenCalledTimes(1)
    const arg = renderApprovedScenesMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.actorUserId).toBe(PUBLISHER)
    expect(arg.retryFailed).toBe(false)
    // Fresh approval stamps reviewer + review_status.
    expect(updates[0]).toMatchObject({ review_status: 'approved', reviewed_by: 'human-approver', video_status: 'rendering' })
  })

  it('#381 retry: a rendered item with a failed scene re-renders with retryFailed=true and writes NOTHING pre-lock', async () => {
    const sections = [
      { title: 'S1', duration: 5, narration: 'a', image_prompt: 'p', render_status: 'completed' },
      { title: 'S2', duration: 5, narration: 'b', image_prompt: 'q', render_status: 'failed' },
    ]
    const { client, updates } = makeClient(co({ video_status: 'rendered', review_status: 'approved' }, sections))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    const arg = renderApprovedScenesMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.retryFailed).toBe(true)
    // The route writes NOTHING on a retry: the approval audit is preserved by omission, and
    // renderApprovedScenes flips video_status under its own lock only after the requeue persisted —
    // so a retry that never executes leaves the item at `rendered` + failed scenes, still retryable.
    expect(updates).toHaveLength(0)
  })

  it('409 for a PUBLISHED rendered item with a failed scene (no silent re-render, no wedge)', async () => {
    const sections = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p', render_status: 'failed' }]
    const { client, updates } = makeClient(co({ video_status: 'rendered', review_status: 'published' }, sections))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(409)
    expect(renderApprovedScenesMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0) // status untouched — never wedged at 'rendering'
  })

  it('409 when a retry loses the advisory lock (render.ok=false) — never a false 200', async () => {
    const sections = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p', render_status: 'failed' }]
    const { client, updates } = makeClient(co({ video_status: 'rendered', review_status: 'approved' }, sections))
    authorize(client)
    renderApprovedScenesMock.mockResolvedValueOnce({ ok: false, reason: 'another render is in progress for this video' } as never)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(409)
    expect(updates).toHaveLength(0) // nothing mutated — the retry stays available
  })
})
