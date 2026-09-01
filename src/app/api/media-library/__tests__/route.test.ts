import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockGetUser = vi.fn()
const tableResults: Record<string, { data: Record<string, unknown>[]; error: null }> = {}

function table(tableName: string) {
  const query = {
    select: () => query,
    eq: () => query,
    neq: () => query,
    is: () => query,
    not: () => query,
    or: () => query,
    order: () => query,
    limit: async (count: number) => {
      const result = tableResults[tableName] ?? { data: [], error: null }
      return { ...result, data: result.data.slice(0, count) }
    },
    in: async () => tableResults[tableName] ?? { data: [], error: null },
  }
  return query
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    from: table,
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: 'https://example.com/reel.wav' } }) }) },
  }),
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) } }),
}))

import { GET } from '../route'

describe('GET /api/media-library retired-media archive', () => {
  beforeEach(() => {
    for (const key of Object.keys(tableResults)) delete tableResults[key]
    mockGetUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } } })
  })

  it('keeps Story Studio, Reel, and avatar videos in the normalized archive', async () => {
    tableResults.ai_video_generations = {
      error: null,
      data: [
        { id: '11111111-1111-4111-8111-111111111111', prompt: 'Story shot', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/story.mp4', credits_refunded: false, source: 'story-studio', created_at: '2026-08-18T10:00:00Z' },
        { id: '22222222-2222-4222-8222-222222222222', prompt: 'Reel b-roll', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/reel.mp4', credits_refunded: false, source: 'ugc-reel', created_at: '2026-08-19T10:00:00Z' },
      ],
    }
    tableResults.ai_avatar_generations = {
      error: null,
      data: [{ id: '33333333-3333-4333-8333-333333333333', script: 'Avatar script', status: 'completed', video_url: 'https://example.com/avatar.mp4', credits_refunded: false, created_at: '2026-08-20T10:00:00Z' }],
    }

    const response = await GET(new NextRequest('http://localhost/api/media-library?type=video'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.items.map((item: { id: string }) => item.id)).toEqual([
      '33333333-3333-4333-8333-333333333333',
      '22222222-2222-4222-8222-222222222222',
      '11111111-1111-4111-8111-111111111111',
    ])
    expect(body.items[0]).toMatchObject({ type: 'video', model: 'AI Avatar', prompt: 'Avatar script' })
  })

  it('keeps Story Studio and Reel voiceovers in the normalized archive', async () => {
    tableResults.story_scenes = {
      error: null,
      data: [{ id: '44444444-4444-4444-8444-444444444444', script_text: 'Story narration', narration_audio_url: 'https://example.com/story.wav', narration_status: 'ready', created_at: '2026-08-19T10:00:00Z' }],
    }
    tableResults.ugc_reels = {
      error: null,
      data: [{ id: '55555555-5555-4555-8555-555555555555', script: 'Reel narration', voice_audio_path: 'reel.wav', status: 'ready', created_at: '2026-08-20T10:00:00Z' }],
    }

    const response = await GET(new NextRequest('http://localhost/api/media-library?type=voice'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ model: 'Story Studio narration', mediaUrl: 'https://example.com/story.wav' }),
      expect.objectContaining({ model: 'Reels voiceover', mediaUrl: 'https://example.com/reel.wav' }),
    ]))
  })

  it('returns a cursor when merged retired and active sources exceed the requested page', async () => {
    tableResults.ai_video_generations = {
      error: null,
      data: [
        { id: '66666666-6666-4666-8666-666666666666', prompt: 'One', status: 'completed', created_at: '2026-08-20T10:00:03Z' },
        { id: '77777777-7777-4777-8777-777777777777', prompt: 'Two', status: 'completed', created_at: '2026-08-20T10:00:02Z' },
      ],
    }
    tableResults.ai_avatar_generations = {
      error: null,
      data: [{ id: '88888888-8888-4888-8888-888888888888', script: 'Three', status: 'completed', created_at: '2026-08-20T10:00:01Z' }],
    }

    const body = await (await GET(new NextRequest('http://localhost/api/media-library?type=video&limit=2'))).json()

    expect(body.items).toHaveLength(2)
    expect(body.nextCursor).toEqual(expect.any(String))
  })
})
