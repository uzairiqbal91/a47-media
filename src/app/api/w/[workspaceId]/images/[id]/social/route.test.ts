/**
 * ENG-2202 — posting a brand's picture from its Ads page: only the brand's owner or staff, never an
 * invited review-only client or an agency workspace, only a picture filed under this brand, and through
 * the Mission Control publisher (prepared before the reply, submitted after it).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'owner-1' } as { id: string } | null,
  actor: {} as Record<string, unknown>,
  creatorIsStaff: { data: false, error: null } as { data: unknown; error: unknown },
  external: null as unknown,
  prepare: vi.fn(),
  state: vi.fn(),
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
vi.mock('@/lib/social/publish-headless', () => ({ submitPublish: mocks.submit }))
vi.mock('@/lib/social/brand-image-post', async (original) => ({
  ...(await original<typeof import('@/lib/social/brand-image-post')>()),
  prepareBrandImagePost: mocks.prepare,
  brandImagePostState: mocks.state,
}))

import { GET, POST } from './route'

const WS = '7d1e7d6a-5f0a-4b8e-9a51-0c5a1b2c3d4e'
const IMAGE = 'c390cf29-fb2d-4f20-b7a3-e7db79dd1de4'
const ctx = { params: Promise.resolve({ workspaceId: WS, id: IMAGE }) }
function actorAs(via: string, workspace: Record<string, unknown> = {}) {
  return {
    ok: true, via,
    workspace: { id: WS, created_by: 'owner-1', is_personal: false, origin: 'chat', ...workspace },
    client: { rpc: async () => mocks.creatorIsStaff },
  }
}
const post = (body: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })
const body = { caption: 'New bottle', platforms: ['instagram'] }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = { id: 'owner-1' }
  mocks.actor = actorAs('owner')
  mocks.creatorIsStaff = { data: false, error: null }
  mocks.external = null
  mocks.prepare.mockResolvedValue({ accepted: [{ ok: true, platform: 'instagram' }], refused: [] })
  mocks.state.mockResolvedValue({ posts: [{ attempt_id: 'p1', platform: 'instagram', status: 'uploading', url: null, error_message: null }], caption: 'New bottle' })
})

describe('brand picture posting route (ENG-2202)', () => {
  it('the owner posts: prepared for this brand and this picture, then submitted after the reply', async () => {
    const res = await POST(post(body), ctx)
    expect(res.status).toBe(202)
    expect(mocks.prepare).toHaveBeenCalledWith({}, { workspaceId: WS, imageId: IMAGE, userId: 'owner-1', caption: 'New bottle', platforms: ['instagram'], tiktokPublic: false })
    expect(mocks.submit).toHaveBeenCalledWith({ ok: true, platform: 'instagram' })
    expect(await res.json()).toMatchObject({ acceptedPlatforms: ['instagram'], posts: [{ platform: 'instagram', status: 'uploading' }] })
  })

  it('staff may post too', async () => {
    mocks.actor = actorAs('staff')
    expect((await POST(post(body), ctx)).status).toBe(202)
  })

  it('nothing accepted (already posted, not connected): the refusal is the answer and nothing is submitted', async () => {
    mocks.prepare.mockResolvedValue({ accepted: [], refused: [{ platform: 'instagram', error: 'This picture is already posted there, or still posting.', status: 409 }] })
    const res = await POST(post(body), ctx)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: 'This picture is already posted there, or still posting.' })
    expect(mocks.submit).not.toHaveBeenCalled()
  })

  it('an agency client workspace, a workspace not made in chat and a personal workspace are refused', async () => {
    mocks.actor = actorAs('staff', { created_by: 'staff-1' })
    mocks.creatorIsStaff = { data: true, error: null }
    expect((await POST(post(body), ctx)).status).toBe(403)
    mocks.creatorIsStaff = { data: false, error: null }
    mocks.actor = actorAs('owner', { origin: 'mission_control' })
    expect((await POST(post(body), ctx)).status).toBe(403)
    mocks.actor = actorAs('owner', { is_personal: true })
    expect((await POST(post(body), ctx)).status).toBe(403)
    expect(mocks.prepare).not.toHaveBeenCalled()
  })

  it('an invited review-only client cannot read or post; no access and signed out are refused', async () => {
    mocks.actor = actorAs('allowlist')
    expect((await GET(new NextRequest('http://localhost/x'), ctx)).status).toBe(403)
    expect((await POST(post(body), ctx)).status).toBe(403)
    mocks.actor = { ok: false, reason: 'not_authorized' }
    expect((await POST(post(body), ctx)).status).toBe(404)
    mocks.user = null
    expect((await POST(post(body), ctx)).status).toBe(401)
    expect(mocks.prepare).not.toHaveBeenCalled()
  })

  it('an external role is refused before anything is prepared', async () => {
    mocks.external = NextResponse.json({ error: 'Review only' }, { status: 403 })
    expect((await POST(post(body), ctx)).status).toBe(403)
    expect(mocks.prepare).not.toHaveBeenCalled()
  })

  it('refuses extra body fields, such as a workspace from the request', async () => {
    expect((await POST(post({ ...body, workspaceId: 'other' }), ctx)).status).toBe(400)
    expect((await POST(post({ caption: 'x', platforms: ['youtube'] }), ctx)).status).toBe(400)
    expect(mocks.prepare).not.toHaveBeenCalled()
  })

  it('GET reads the posts for the owner', async () => {
    const res = await GET(new NextRequest('http://localhost/x'), ctx)
    expect(res.status).toBe(200)
    expect(mocks.state).toHaveBeenCalledWith({}, WS, IMAGE)
  })
})
