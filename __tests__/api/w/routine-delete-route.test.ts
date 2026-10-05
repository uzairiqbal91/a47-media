/**
 * DELETE /api/w/[workspaceId]/routine — ENG-1059.
 *
 * Deleting the morning editorial wipes every past card, so the guards are the feature: a signed-in
 * creator or staff member, never an external reviewer, the workspace name typed back exactly, and a
 * refusal while a piece is being made or posted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: vi.fn() }))
vi.mock('@/lib/editorial/routine-setup', () => ({
  loadRoutineSetupContext: vi.fn(),
  saveRoutineSetup: vi.fn(),
}))
vi.mock('@/lib/editorial/routine-store', () => ({ deleteRoutineForWorkspace: vi.fn() }))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { deleteRoutineForWorkspace } from '@/lib/editorial/routine-store'
import { DELETE } from '@/app/api/w/[workspaceId]/routine/route'

const WS = 'ws-1'
const USER = 'user-1'
const NAME = 'andre-trungphan (test)'
const getUser = vi.fn()
const params = { params: Promise.resolve({ workspaceId: WS }) }

function request(body: unknown) {
  return new NextRequest(`http://localhost/api/w/${WS}/routine`, {
    method: 'DELETE',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
    client: {} as never,
    workspace: { id: WS, name: NAME } as never,
  } as never)
  vi.mocked(forbidIfExternal).mockResolvedValue(null as never)
  vi.mocked(deleteRoutineForWorkspace).mockResolvedValue('deleted')
})

describe('DELETE routine — who may', () => {
  it('401s without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await DELETE(request({ confirm_name: NAME }), params)).status).toBe(401)
    expect(deleteRoutineForWorkspace).not.toHaveBeenCalled()
  })

  it('403s when the actor is refused', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await DELETE(request({ confirm_name: NAME }), params)).status).toBe(403)
    expect(deleteRoutineForWorkspace).not.toHaveBeenCalled()
  })

  it('refuses an external reviewer before touching anything', async () => {
    vi.mocked(forbidIfExternal).mockResolvedValue(
      new Response(JSON.stringify({ error: 'external' }), { status: 403 }) as never,
    )
    expect((await DELETE(request({ confirm_name: NAME }), params)).status).toBe(403)
    expect(deleteRoutineForWorkspace).not.toHaveBeenCalled()
  })

  it('is not gated on go-live — deleting starts nothing', async () => {
    await DELETE(request({ confirm_name: NAME }), params)
    expect(vi.mocked(resolveWorkspaceActor).mock.calls[0][3]).toBeUndefined()
  })
})

describe('DELETE routine — the typed name', () => {
  it('400s with no body', async () => {
    const req = new NextRequest(`http://localhost/api/w/${WS}/routine`, { method: 'DELETE' })
    expect((await DELETE(req, params)).status).toBe(400)
    expect(deleteRoutineForWorkspace).not.toHaveBeenCalled()
  })

  it('400s when the name does not match, and deletes nothing', async () => {
    const res = await DELETE(request({ confirm_name: 'andre-trungphan' }), params)
    expect(res.status).toBe(400)
    expect(deleteRoutineForWorkspace).not.toHaveBeenCalled()
  })

  it('400s on an unknown field rather than ignoring it', async () => {
    expect((await DELETE(request({ confirm_name: NAME, force: true }), params)).status).toBe(400)
  })

  it('accepts the exact name, ignoring surrounding spaces', async () => {
    const res = await DELETE(request({ confirm_name: `  ${NAME} ` }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ deleted: true })
    expect(deleteRoutineForWorkspace).toHaveBeenCalledWith(expect.anything(), WS)
  })
})

describe('DELETE routine — what the database says', () => {
  it('404s when there is no routine', async () => {
    vi.mocked(deleteRoutineForWorkspace).mockResolvedValue('not_found')
    expect((await DELETE(request({ confirm_name: NAME }), params)).status).toBe(404)
  })

  it('409s while a piece is being made or posted', async () => {
    vi.mocked(deleteRoutineForWorkspace).mockResolvedValue('piece_in_flight')
    const res = await DELETE(request({ confirm_name: NAME }), params)
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('piece_in_flight')
  })

  it('500s when the delete throws — never a false success', async () => {
    vi.mocked(deleteRoutineForWorkspace).mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await DELETE(request({ confirm_name: NAME }), params)).status).toBe(500)
  })
})
