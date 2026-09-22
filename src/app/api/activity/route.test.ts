import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { getUser, from } = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) } }),
}))
import { GET } from './route'

function query(data: unknown[], count: number | null = null) {
  const api: any = { select: vi.fn(() => api), eq: vi.fn(() => api), is: vi.fn(() => api), order: vi.fn(() => api), limit: vi.fn(async () => ({ data, error: null })), then: (resolve: (result: unknown) => unknown) => resolve({ data, error: null, count }) }
  return api
}

beforeEach(() => { vi.clearAllMocks(); getUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } } }) })

describe('GET /api/activity', () => {
  it('requires authentication', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    expect((await GET(new NextRequest('http://localhost/api/activity'))).status).toBe(401)
  })

  it('merges only the authenticated publisher records and caps the feed at thirty', async () => {
    const notifications = query([{ id: 'notice-1', created_at: '2026-08-30T09:00:00.000Z', title: 'Welcome', message: 'Hello', type: 'system', is_read: false }], 1)
    const images = query(Array.from({ length: 31 }, (_, index) => ({ id: `image-${index}`, created_at: `2026-08-30T08:${String(index).padStart(2, '0')}:00.000Z`, status: 'completed', image_url: null })))
    const videos = query([]), voices = query([]), credits = query([])
    from.mockImplementation((table: string) => ({ notifications, ai_image_generations: images, ai_video_generations: videos, ai_voice_generations: voices, credit_transactions: credits }[table]))
    const response = await GET(new NextRequest('http://localhost/api/activity'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.items).toHaveLength(30)
    expect(body.unreadCount).toBe(1)
    for (const source of [notifications, images, videos, voices, credits]) expect(source.eq).toHaveBeenCalledWith('publisher_id', 'publisher-1')
    expect(images.is).toHaveBeenCalledWith('source', null)
    expect(videos.is).toHaveBeenCalledWith('source', null)
  })
})
