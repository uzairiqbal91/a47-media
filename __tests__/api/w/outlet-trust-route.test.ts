/** POST /api/w/[workspaceId]/today/outlet-trust — ENG-1070. Who may answer, and what reaches the store. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(() => new Response(JSON.stringify({ error: 'denied' }), { status: 403 })),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: vi.fn() }))
vi.mock('@/lib/editorial/outlet-trust', () => ({ recordOutletTrust: vi.fn(), OutletNotAskedError: class OutletNotAskedError extends Error {} }))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { recordOutletTrust } from '@/lib/editorial/outlet-trust'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'
import { POST } from '@/app/api/w/[workspaceId]/today/outlet-trust/route'

const WS = 'ws-1'
const getUser = vi.fn()
const params = { params: Promise.resolve({ workspaceId: WS }) }
const request = (body: unknown) =>
  new NextRequest(`http://localhost/api/w/${WS}/today/outlet-trust`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  vi.clearAllMocks()
  __resetRateLimitForTests()
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, workspaceId: WS, actorUserId: 'u1', via: 'owner', client: {} as never, workspace: {} as never } as never)
  vi.mocked(forbidIfExternal).mockResolvedValue(null as never)
  vi.mocked(recordOutletTrust).mockResolvedValue({ released: 1, dropped: 0, updated: 1 })
})

describe('outlet-trust route', () => {
  it('401s without a session', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await POST(request({ host: 'whatson.ae', trusted: true }), params)).status).toBe(401)
  })

  it('refuses an external reviewer before writing anything', async () => {
    vi.mocked(forbidIfExternal).mockResolvedValue(new Response('{}', { status: 403 }) as never)
    expect((await POST(request({ host: 'whatson.ae', trusted: true }), params)).status).toBe(403)
    expect(recordOutletTrust).not.toHaveBeenCalled()
  })

  it('400s on a malformed host or body', async () => {
    for (const body of [{ host: 'www.whatson.ae', trusted: true }, { host: 'not a host', trusted: true }, { host: 'whatson.ae' }, { host: 'whatson.ae', trusted: true, extra: 1 }]) {
      expect((await POST(request(body), params)).status).toBe(400)
    }
    expect(recordOutletTrust).not.toHaveBeenCalled()
  })

  it('records the answer for THIS workspace as the signed-in actor', async () => {
    const res = await POST(request({ host: 'WhatsOn.ae', trusted: false }), params)
    expect(res.status).toBe(200)
    expect(recordOutletTrust).toHaveBeenCalledWith(expect.anything(), { workspaceId: WS, host: 'whatson.ae', trusted: false, actorUserId: 'u1' })
  })

  it('400s for a site no story in this workspace waits on', async () => {
    const { OutletNotAskedError } = await import('@/lib/editorial/outlet-trust')
    vi.mocked(recordOutletTrust).mockRejectedValue(new OutletNotAskedError('x'))
    expect((await POST(request({ host: 'anything.example', trusted: true }), params)).status).toBe(400)
  })

  it('500s when the store fails — never a false success', async () => {
    vi.mocked(recordOutletTrust).mockRejectedValue(new Error('boom'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await POST(request({ host: 'whatson.ae', trusted: true }), params)).status).toBe(500)
  })
})
