import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUser, from, createSignedUrls } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), createSignedUrls: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls }) } }),
}))
import { GET } from './route'

function request(path = ''): NextRequest { return new NextRequest(`http://localhost/api/media-library${path}`) }
function chain(data: unknown[]) {
  const api: any = { select: vi.fn(() => api), eq: vi.fn(() => api), is: vi.fn(() => api), or: vi.fn(() => api), order: vi.fn(() => api), limit: vi.fn(async () => ({ data, error: null })), in: vi.fn(async () => ({ data: [], error: null })) }
  return api
}
beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } }, error: null }); createSignedUrls.mockResolvedValue({ data: [{ path: 'publisher-1/voice.mp3', signedUrl: 'https://signed.example/voice.mp3' }] }) })
describe('GET /api/media-library', () => {
  it('rejects unauthenticated callers', async () => { getUser.mockResolvedValue({ data: { user: null }, error: null }); expect((await GET(request())).status).toBe(401) })
  it('rejects an invalid cursor before querying', async () => { expect((await GET(request('?cursor=bad'))).status).toBe(400); expect(from).not.toHaveBeenCalled() })
  it('uses source-null only on image/video and signs private voice paths', async () => {
    const image = chain([]), video = chain([]), voice = chain([{ id: '11111111-1111-4111-8111-111111111111', input_text: 'Voice', created_at: '2026-08-01T00:00:00Z', status: 'completed', storage_path: 'publisher-1/voice.mp3', duration_sec: 2, credits_refunded: false, model: 'm' }]), metadata = chain([])
    from.mockImplementation((table: string) => ({ ai_image_generations: image, ai_video_generations: video, ai_voice_generations: voice, media_asset_metadata: metadata }[table]))
    const body = await (await GET(request())).json()
    expect(image.is).toHaveBeenCalledWith('source', null); expect(video.is).toHaveBeenCalledWith('source', null); expect(voice.is).not.toHaveBeenCalledWith('source', null)
    expect(createSignedUrls).toHaveBeenCalledWith(['publisher-1/voice.mp3'], 3600); expect(body.items[0].mediaUrl).toBe('https://signed.example/voice.mp3')
  })
})
