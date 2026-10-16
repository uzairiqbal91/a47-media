import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUser, from, createSignedUrls } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), createSignedUrls: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls }) } }),
}))
vi.mock('@/lib/storage/studio-signed-playback', () => ({ withStudioImagePlayback: async (_service: unknown, _user: unknown, rows: unknown[]) => rows }))
import { GET } from './route'

const IMAGE = '11111111-1111-4111-8111-111111111111'
const VOICE = '22222222-2222-4222-8222-222222222222'
function chain(data: unknown[]) {
  const api: any = { select: vi.fn(() => api), eq: vi.fn(() => api), is: vi.fn(() => api), in: vi.fn(async () => ({ data, error: null })) }
  return api
}
const request = (keys: string) => new NextRequest(`http://localhost/api/media-library/status?keys=${encodeURIComponent(keys)}`)

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } } })
  createSignedUrls.mockResolvedValue({ data: [{ path: 'publisher-1/voice.mp3', signedUrl: 'https://signed.example/voice.mp3' }] })
})

describe('GET /api/media-library/status', () => {
  it('returns the owner’s image and voiceover status, with a signed voice link', async () => {
    const images = chain([{ id: IMAGE, publisher_id: 'publisher-1', prompt: 'Cup', created_at: '2026-10-14T10:00:00Z', status: 'completed', image_url: 'https://cdn.example/cup.png' }])
    const voices = chain([{ id: VOICE, input_text: 'Hello', created_at: '2026-10-14T10:00:00Z', status: 'completed', storage_path: 'publisher-1/voice.mp3', duration_sec: 3, credits_refunded: false }])
    from.mockImplementation((table: string) => table === 'ai_image_generations' ? images : voices)

    const response = await GET(request(`image:${IMAGE},voice:${VOICE}`))
    expect(response.status).toBe(200)
    expect((await response.json()).items).toEqual([
      { key: `image:${IMAGE}`, status: 'completed', mediaUrl: 'https://cdn.example/cup.png', durationSeconds: null, refunded: false },
      { key: `voice:${VOICE}`, status: 'completed', mediaUrl: 'https://signed.example/voice.mp3', durationSeconds: 3, refunded: false },
    ])
    expect(images.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(voices.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
  })

  it('refuses bad keys and signed-out callers', async () => {
    expect((await GET(request('video:abc'))).status).toBe(400)
    expect((await GET(request(`image:${IMAGE}:extra`))).status).toBe(400)
    expect((await GET(request(''))).status).toBe(400)
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await GET(request(`image:${IMAGE}`))).status).toBe(401)
    expect(from).not.toHaveBeenCalled()
  })
})
