/**
 * U9 — route-level auth/mapping tests for POST accept-partial (the race rules live in the lib
 * chokepoint and are tested there; this proves the auth gate + result mapping).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'human-1' }
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  // ENG-912 external gates (forbidIfExternal / assertCanGenerate) ask for a service client. A bare
  // stub has no `rpc`, so getMcCapabilities reports kind 'none': a regular creator, not external.
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const acceptMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, droppedIndexes: [1], completedCount: 2 }))
vi.mock('@/lib/agent/video/accept-partial', () => ({
  acceptPartialAndStitch: (...a: unknown[]) => acceptMock(...a),
}))

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const CO = 'co-1'
const ctx = { params: Promise.resolve({ workspaceId: WS, id: CO }) }

function req(body?: unknown) {
  return { json: async () => (body === undefined ? Promise.reject(new Error('no body')) : body) } as never
}

function authorize() {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: {} as never, actorUserId: 'human-1', workspaceId: WS } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-1' }
  acceptMock.mockResolvedValue({ ok: true, droppedIndexes: [1], completedCount: 2 })
})

describe('POST accept-partial', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    const res = await POST(req({}), ctx)
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403 when the actor is not authorized (and requireOnboarded is demanded)', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await POST(req({}), ctx)
    expect(res.status).toBe(403)
    expect(acceptMock).not.toHaveBeenCalled()
    // The onboarding gate is part of the auth call, not an afterthought.
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toMatchObject({ requireOnboarded: true })
  })

  it('defaults to accept_partial, attributes the ROUTE actor, and maps ok → 200', async () => {
    authorize()
    const res = await POST(req({}), ctx)
    expect(res.status).toBe(200)
    const arg = acceptMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.mode).toBe('accept_partial')
    expect(arg.actor).toEqual({ userId: 'human-1', via: 'route' })
    const body = await (res as Response).json()
    expect(body).toMatchObject({ success: true, droppedScenes: 1, stitchedScenes: 2 })
  })

  it('passes retry_stitch through', async () => {
    authorize()
    await POST(req({ action: 'retry_stitch' }), ctx)
    expect((acceptMock.mock.calls[0][0] as Record<string, unknown>).mode).toBe('retry_stitch')
  })

  it('review F5: an UNKNOWN action is 400 — never the destructive default', async () => {
    authorize()
    const res = await POST(req({ action: 'accept_partail' }), ctx) // typo'd action
    expect(res.status).toBe(400)
    expect((await (res as Response).json()).error).toMatch(/accept_partial.*retry_stitch/)
    expect(acceptMock).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'Video not found in this workspace'],
    [409, 'a render is in progress for this video — try again shortly'],
    [502, 'stitch worker unavailable'],
  ] as const)('maps a lib %s straight through', async (status, reason) => {
    authorize()
    acceptMock.mockResolvedValue({ ok: false, status, reason })
    const res = await POST(req({}), ctx)
    expect(res.status).toBe(status)
    expect((await (res as Response).json()).error).toBe(reason)
  })

  it('reports the idempotent already-stitching case as success', async () => {
    authorize()
    acceptMock.mockResolvedValue({ ok: true, alreadyStitching: true, droppedIndexes: [], completedCount: 0 })
    const res = await POST(req({}), ctx)
    expect(res.status).toBe(200)
    expect((await (res as Response).json()).alreadyStitching).toBe(true)
  })
})
