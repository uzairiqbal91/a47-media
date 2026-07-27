/**
 * ENG-179 R7/R11 — the retry surface.
 *
 * Two properties. It is authorized on the ROW's server-owned workspace (never a request field), the
 * same predicate the detail route beside it uses; and it does NOT render — a retry is no shorter
 * than a first attempt, so rendering here would walk straight back into the 300s ceiling this whole
 * change exists to escape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let authedUser: { id: string } | null = { id: 'u1' }
let row: Record<string, unknown> | null = null
const requeueMock = vi.fn(async () => ({ requeued: true }))
const resolveActorMock = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authedUser } }) } }),
  createServiceClient: async () => ({
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: row, error: row ? null : { message: 'not found' } }) }) }),
    }),
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...a: unknown[]) => resolveActorMock(...(a as [])),
  workspaceActorErrorResponse: () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/content/graphics-queue', () => ({ requeueGraphicRun: () => requeueMock() }))

import { POST } from './route'

const params = Promise.resolve({ id: 'co-1' })

beforeEach(() => {
  vi.clearAllMocks()
  authedUser = { id: 'u1' }
  resolveActorMock.mockResolvedValue({ ok: true })
  requeueMock.mockResolvedValue({ requeued: true })
  row = {
    id: 'co-1',
    run_id: 'run-1',
    client_workspace_id: 'ws-1',
    infographic_image: { status: 'failed', caption: 'A caption' },
    runs: { publisher_id: 'u1' },
  }
})

describe('POST /api/content-feed/[id]/retry-graphic', () => {
  it('re-enqueues the run for an authorized operator', async () => {
    const res = await POST({} as never, { params })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ requeued: true })
    expect(requeueMock).toHaveBeenCalledTimes(1)
  })

  it('401s an unauthenticated caller without touching the queue', async () => {
    authedUser = null
    const res = await POST({} as never, { params })
    expect(res.status).toBe(401)
    expect(requeueMock).not.toHaveBeenCalled()
  })

  it("403s when the actor is not authorized for the ROW's workspace", async () => {
    resolveActorMock.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await POST({} as never, { params })
    expect(res.status).toBe(403)
    expect(requeueMock).not.toHaveBeenCalled()
  })

  it('gates on the ROW\'s workspace id, never one supplied by the caller', async () => {
    await POST({} as never, { params })
    expect(resolveActorMock).toHaveBeenCalledWith('ws-1', 'u1')
  })

  it('refuses a non-graphic piece rather than flipping an unrelated run onto the queue', async () => {
    row = { id: 'co-1', run_id: 'run-1', client_workspace_id: 'ws-1', infographic_image: null, runs: { publisher_id: 'u1' } }
    const res = await POST({} as never, { params })
    expect(res.status).toBe(400)
    expect(requeueMock).not.toHaveBeenCalled()
  })

  it('a second click is a calm no-op, not an error', async () => {
    requeueMock.mockResolvedValue({ requeued: false })
    const res = await POST({} as never, { params })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ requeued: false })
  })

  it('404s a missing row', async () => {
    row = null
    const res = await POST({} as never, { params })
    expect(res.status).toBe(404)
  })

  /**
   * The OTHER authorization arm — a personal-workspace row with no `client_workspace_id`, which falls
   * back to the run's owner. Every case above pins `ws-1`, so this branch shipped unexecuted: both
   * its allow and its refuse could have been inverted and the suite stayed green.
   */
  describe('a row with no client workspace falls back to run ownership', () => {
    beforeEach(() => {
      row = {
        id: 'co-1',
        run_id: 'run-1',
        client_workspace_id: null,
        infographic_image: { status: 'failed' },
        runs: { publisher_id: 'owner-1' },
      }
    })

    it('403s a signed-in stranger, and never reaches the queue', async () => {
      authedUser = { id: 'not-the-owner' }
      const res = await POST({} as never, { params })
      expect(res.status).toBe(403)
      expect(requeueMock).not.toHaveBeenCalled()
      // The workspace predicate is not consulted at all — there is no workspace to resolve.
      expect(resolveActorMock).not.toHaveBeenCalled()
    })

    it('allows the run owner', async () => {
      authedUser = { id: 'owner-1' }
      const res = await POST({} as never, { params })
      expect(res.status).toBe(200)
      expect(requeueMock).toHaveBeenCalledTimes(1)
    })

    it('403s when the run row is unreadable, rather than defaulting open', async () => {
      // An absent join must not compare `undefined !== user.id` in the permissive direction.
      row = { id: 'co-1', run_id: 'run-1', client_workspace_id: null, infographic_image: { status: 'failed' }, runs: null }
      authedUser = { id: 'owner-1' }
      const res = await POST({} as never, { params })
      expect(res.status).toBe(403)
      expect(requeueMock).not.toHaveBeenCalled()
    })
  })
})
