import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
const { session, service, gate, load, validate, save, claim, submit, state, after } = vi.hoisted(() => ({
  session: { user: { id: 'owner' } as { id: string } | null }, service: {}, gate: vi.fn(), load: vi.fn(), validate: vi.fn(), save: vi.fn(), claim: vi.fn(), submit: vi.fn(), state: vi.fn(), after: vi.fn(),
}))
vi.mock('next/server', async original => ({ ...await original<typeof import('next/server')>(), after }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) } }), createServiceClient: async () => service }))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: gate }))
vi.mock('@/lib/social/creator-video-social', async original => ({ ...await original<typeof import('@/lib/social/creator-video-social')>(), loadCreatorVideoSource: load, validatedCreatorVideoSocialDraft: validate, saveCreatorVideoSocialDraft: save, claimCreatorVideoSocialPosts: claim, submitCreatorVideoSocialPosts: submit, getCreatorVideoSocialState: state }))
import { GET, PATCH, POST } from './route'
const context = { params: Promise.resolve({ id: 'generation' }) }
const request = (method: string, value?: unknown) => new NextRequest('http://localhost/api/ai-videos/generation/social', { method, ...(value === undefined ? {} : { body: typeof value === 'string' ? value : JSON.stringify(value) }) })
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'true'); session.user = { id: 'owner' }
  gate.mockResolvedValue(null); load.mockResolvedValue({ id: 'generation', publisher_id: 'owner' }); validate.mockResolvedValue({ platforms: ['instagram'] }); save.mockResolvedValue({}); claim.mockResolvedValue([{ platform: 'instagram' }]); state.mockResolvedValue({ draft: {}, posts: [], mediaUrl: 'signed' })
})
describe('personal creator social route', () => {
  it('disables all surfaces until rollout is enabled', async () => {
    vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'false')
    for (const handler of [GET, PATCH, POST]) expect((await handler(request(handler === GET ? 'GET' : 'POST', handler === GET ? undefined : { draft: {} }), context)).status).toBe(404)
    expect(load).not.toHaveBeenCalled(); expect(claim).not.toHaveBeenCalled()
  })
  it('requires authentication and reloads persisted source with the session owner', async () => {
    session.user = null
    expect((await POST(request('POST', { draft: {} }), context)).status).toBe(401)
    expect(load).not.toHaveBeenCalled()
    session.user = { id: 'owner' }
    const response = await GET(request('GET'), context)
    expect(response.status).toBe(200); expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(load).toHaveBeenCalledWith(service, 'generation', 'owner')
  })
  it('refuses external/unknown capability before loading or writing a draft', async () => {
    gate.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    expect((await PATCH(request('PATCH', { draft: {} }), context)).status).toBe(403)
    expect(load).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled(); expect(claim).not.toHaveBeenCalled()
  })
  it('rejects malformed, oversized and forged request fields before saving', async () => {
    for (const value of ['{', 'a'.repeat(32001), { draft: {}, publisher_id: 'someone' }]) {
      expect((await POST(request('POST', value), context)).status).toBeGreaterThanOrEqual(400)
    }
    expect(save).not.toHaveBeenCalled(); expect(claim).not.toHaveBeenCalled()
  })
  it('persists validated drafts and queues only claimed destinations, returning accepted rather than live', async () => {
    const response = await POST(request('POST', { draft: { caption: 'Caption' }, platforms: ['instagram'] }), context)
    expect(response.status).toBe(202)
    expect(await response.json()).toMatchObject({ acceptedPlatforms: ['instagram'] })
    expect(validate).toHaveBeenCalledWith(service, { id: 'generation', publisher_id: 'owner' }, { caption: 'Caption' })
    expect(claim).toHaveBeenCalledWith(service, expect.anything(), { platforms: ['instagram'] }, ['instagram'])
    expect(after).toHaveBeenCalledOnce(); await after.mock.calls[0][0]()
    expect(submit).toHaveBeenCalledWith(service, [{ platform: 'instagram' }])
  })
  it('accepts the draft it returned when sent back unchanged in PATCH and POST (ENG-1657)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/social/creator-video-social')>('@/lib/social/creator-video-social')
    const { defaultCreatorVideoSocialDraft } = await import('@/lib/social/creator-video-contract')
    const owned = { generation_id: 'generation', publisher_id: 'owner' }
    let stored: Record<string, unknown> = { ...defaultCreatorVideoSocialDraft('Title'), caption: 'Saved', platforms: ['instagram'], ...owned, updated_at: '2026-10-25T00:00:00Z' }
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: stored, error: null }), then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }) }
    Object.assign(service, { from: () => chain, storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'signed' } }) }) } })
    validate.mockImplementation(actual.validatedCreatorVideoSocialDraft); state.mockImplementation(actual.getCreatorVideoSocialState)
    save.mockImplementation(async (_service: unknown, _source: unknown, draft: Record<string, unknown>) => (stored = { ...draft, ...owned, updated_at: '2026-10-25T01:00:00Z' }))
    const { draft } = await (await GET(request('GET'), context)).json()
    expect(draft).not.toHaveProperty('generation_id')
    const patched = await PATCH(request('PATCH', { draft: { ...draft, caption: 'Edited' } }), context)
    expect(patched.status).toBe(200)
    const saved = (await patched.json()).draft
    expect(saved).toMatchObject({ caption: 'Edited' }); expect(saved).not.toHaveProperty('updated_at')
    const post = await POST(request('POST', { draft: saved, platforms: ['instagram'] }), context)
    expect(post.status).toBe(202); expect(save).toHaveBeenCalledTimes(2)
  })
  it('a duplicate claim queues no additional provider submission', async () => {
    claim.mockResolvedValue([])
    const response = await POST(request('POST', { draft: {} }), context)
    expect(response.status).toBe(202); expect(await response.json()).toMatchObject({ acceptedPlatforms: [] })
    expect(after).not.toHaveBeenCalled()
  })
})
