/**
 * ENG-2116 — posting a brand's ad: only the brand's owner or staff, never an invited review-only client,
 * and only an ad filed under this brand.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'owner-1' } as { id: string } | null,
  actor: {} as Record<string, unknown>,
  creatorIsStaff: { data: false, error: null } as { data: unknown; error: unknown },
  external: null as unknown,
  load: vi.fn(),
  claim: vi.fn(),
  submit: vi.fn(),
}))

vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: (cb: () => unknown) => { void cb() } }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }),
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => mocks.actor),
  workspaceActorErrorResponse: () => NextResponse.json({ error: 'Not found' }, { status: 404 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: vi.fn(async () => mocks.external) }))
vi.mock('@/lib/social/creator-video-contract', async (original) => ({ ...(await original<typeof import('@/lib/social/creator-video-contract')>()), isCreatorSocialPostingEnabled: () => true }))
vi.mock('@/lib/social/creator-video-social', async (original) => {
  const real = await original<typeof import('@/lib/social/creator-video-social')>()
  return {
    ...real,
    loadBrandAdSource: mocks.load,
    validatedCreatorVideoSocialDraft: vi.fn(async (_s: unknown, _src: unknown, draft: unknown) => draft),
    saveCreatorVideoSocialDraft: vi.fn(async () => ({})),
    claimCreatorVideoSocialPosts: mocks.claim,
    submitCreatorVideoSocialPosts: mocks.submit,
    getCreatorVideoSocialState: vi.fn(async () => ({ posts: [] })),
  }
})

import { GET, POST } from './route'

const WS = '7d1e7d6a-5f0a-4b8e-9a51-0c5a1b2c3d4e'
const AD = 'c390cf29-fb2d-4f20-b7a3-e7db79dd1de4'
const ctx = { params: Promise.resolve({ workspaceId: WS, id: AD }) }
function actorAs(via: string, workspace: Record<string, unknown> = {}) {
  return {
    ok: true, via,
    workspace: { id: WS, created_by: 'owner-1', is_personal: false, origin: 'chat', ...workspace },
    client: { rpc: async () => mocks.creatorIsStaff },
  }
}
const post = (body: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = { id: 'owner-1' }
  mocks.actor = actorAs('owner')
  mocks.creatorIsStaff = { data: false, error: null }
  mocks.external = null
  mocks.load.mockResolvedValue({ id: AD, client_workspace_id: WS })
  mocks.claim.mockResolvedValue([{ platform: 'instagram' }])
})

describe('brand ad posting route (ENG-2116)', () => {
  it('the owner posts: the ad is loaded for this brand, claimed and submitted', async () => {
    const res = await POST(post({ draft: { caption: 'Hi' }, platforms: ['instagram'] }), ctx)
    expect(res.status).toBe(202)
    expect(mocks.load).toHaveBeenCalledWith({}, AD, WS)
    expect(mocks.claim).toHaveBeenCalledWith({}, expect.anything(), expect.anything(), ['instagram'], 'owner-1')
    expect(mocks.submit).toHaveBeenCalled()
  })

  it('staff may post too', async () => {
    mocks.actor = actorAs('staff')
    expect((await POST(post({ draft: {}, platforms: ['instagram'] }), ctx)).status).toBe(202)
  })

  it('an agency client workspace (made by staff) is refused: its posts go through approval', async () => {
    mocks.actor = actorAs('staff', { created_by: 'staff-1' })
    mocks.creatorIsStaff = { data: true, error: null }
    expect((await POST(post({ draft: {}, platforms: ['instagram'] }), ctx)).status).toBe(403)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('ENG-2109: a workspace not made in chat is refused', async () => {
    mocks.actor = actorAs('owner', { origin: 'mission_control' })
    expect((await POST(post({ draft: {}, platforms: ['instagram'] }), ctx)).status).toBe(403)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('fails closed when it cannot tell who made the workspace, and refuses a personal workspace', async () => {
    mocks.creatorIsStaff = { data: null, error: { message: 'down' } }
    expect((await POST(post({ draft: {}, platforms: ['instagram'] }), ctx)).status).toBe(503)
    mocks.creatorIsStaff = { data: false, error: null }
    mocks.actor = actorAs('owner', { is_personal: true })
    expect((await POST(post({ draft: {}, platforms: ['instagram'] }), ctx)).status).toBe(403)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('an invited review-only client cannot read or post', async () => {
    mocks.actor = actorAs('allowlist')
    expect((await GET(new NextRequest('http://localhost/x'), ctx)).status).toBe(403)
    expect((await POST(post({ draft: {} }), ctx)).status).toBe(403)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('someone with no access gets the access refusal; signed out gets 401', async () => {
    mocks.actor = { ok: false, reason: 'not_authorized' }
    expect((await POST(post({ draft: {} }), ctx)).status).toBe(404)
    mocks.user = null
    expect((await POST(post({ draft: {} }), ctx)).status).toBe(401)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it('an external role (or one that cannot be read) is refused before anything is claimed', async () => {
    mocks.external = NextResponse.json({ error: 'Review only' }, { status: 403 })
    expect((await POST(post({ draft: {} }), ctx)).status).toBe(403)
    expect(mocks.load).not.toHaveBeenCalled()
  })

  it('refuses extra body fields', async () => {
    expect((await POST(post({ draft: {}, workspaceId: 'other' }), ctx)).status).toBe(400)
    expect(mocks.claim).not.toHaveBeenCalled()
  })
})
