import { beforeEach, describe, expect, it, vi } from 'vitest'
const { state, load, crop, remove, upsert } = vi.hoisted(() => ({
  state: { enabled: true, user: 'owner' as string | null, external: false, draftError: null as { code: string } | null },
  load: vi.fn(), crop: vi.fn(), remove: vi.fn(), upsert: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null } }) } }),
  createServiceClient: async () => ({ from: () => ({ upsert }), storage: { from: () => ({ remove }) } }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => state.external ? new Response(null, { status: 403 }) : null }))
vi.mock('@/lib/social/creator-video-contract', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/social/creator-video-contract')>(), isCreatorSocialPostingEnabled: () => state.enabled }))
vi.mock('@/lib/social/creator-video-social', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/social/creator-video-social')>(), loadCreatorVideoSource: load }))
vi.mock('@/lib/social/creator-video-crop', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/social/creator-video-crop')>(), cropCreatorVideo: crop }))
import { CreatorSocialError } from '@/lib/social/creator-video-social'
import { POST } from './route'
const request = () => POST(new Request('http://localhost/api/ai-videos/video-1/social/crop', { method: 'POST' }), { params: Promise.resolve({ id: 'video-1' }) })
beforeEach(() => {
  state.enabled = true; state.user = 'owner'; state.external = false; state.draftError = null
  load.mockReset().mockResolvedValue({ id: 'video-1', publisher_id: 'owner' })
  crop.mockReset().mockResolvedValue({ vertical_path: 'owner/video-1-social-vertical.mp4', mediaUrl: 'signed-private-video' })
  remove.mockReset().mockResolvedValue({ error: null })
  upsert.mockReset().mockImplementation(async () => ({ error: state.draftError }))
})
describe('creator vertical crop route', () => {
  it('enforces feature, session, capability and persisted owner gates before cropping', async () => {
    state.enabled = false; expect((await request()).status).toBe(404)
    state.enabled = true; state.user = null; expect((await request()).status).toBe(401)
    state.user = 'owner'; state.external = true; expect((await request()).status).toBe(403)
    expect(load).not.toHaveBeenCalled(); expect(crop).not.toHaveBeenCalled()
    state.external = false; load.mockRejectedValue(new CreatorSocialError('Not found', 404))
    expect((await request()).status).toBe(404)
    expect(load).toHaveBeenCalledWith(expect.anything(), 'video-1', 'owner')
    expect(crop).not.toHaveBeenCalled()
  })
  it('removes a newly orphaned derivative if the generation was deleted during encoding', async () => {
    state.draftError = { code: '23503' }
    expect((await request()).status).toBe(404)
    expect(remove).toHaveBeenCalledWith(['owner/video-1-social-vertical.mp4'])
  })
  it('preserves a derivative on a temporary draft database error so retry can reuse it', async () => {
    state.draftError = { code: '08006' }
    expect((await request()).status).toBe(503)
    expect(remove).not.toHaveBeenCalled()
  })
})
