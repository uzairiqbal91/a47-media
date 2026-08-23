import { describe, expect, it, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mockGetUser = vi.fn()
const tableResults: Record<string, { data: Record<string, unknown>[]; error: null }> = {}

function table(tableName: string) {
  const query = {
    eq: () => query,
    is: () => query,
    not: () => query,
    order: () => query,
    range: async (from: number, to: number) => {
      const result = tableResults[tableName] ?? { data: [], error: null }
      return { ...result, data: result.data.slice(from, to + 1) }
    },
  }
  return { select: () => query }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: mockGetUser },
    from: table,
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: 'https://example.com/audio.wav' } }) }) },
  }),
  createServiceClient: async () => ({ storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) } }),
}))

import { GET } from '../route'

describe('GET /api/media-library', () => {
  beforeEach(() => {
    for (const key of Object.keys(tableResults)) delete tableResults[key]
    mockGetUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } } })
  })

  it('merges direct, Story Studio, Reel, and avatar videos into one dated archive', async () => {
    tableResults.ai_video_generations = {
      error: null,
      data: [
        { id: 'story-video', publisher_id: 'publisher-1', prompt: 'Story shot', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/story.mp4', credit_cost: 1, credits_refunded: false, storage_provider: 'supabase', source: 'story-studio', created_at: '2026-08-18T10:00:00Z', updated_at: '2026-08-18T10:00:00Z' },
        { id: 'reel-video', publisher_id: 'publisher-1', prompt: 'Reel b-roll', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/reel.mp4', credit_cost: 1, credits_refunded: false, storage_provider: 'supabase', source: 'ugc-reel', created_at: '2026-08-19T10:00:00Z', updated_at: '2026-08-19T10:00:00Z' },
      ],
    }
    tableResults.ai_avatar_generations = {
      error: null,
      data: [{ id: 'avatar-video', publisher_id: 'publisher-1', script: 'Avatar script', status: 'completed', video_url: 'https://example.com/avatar.mp4', storage_path: 'avatar.mp4', credits_charged: 1, credits_refunded: false, error_message: null, created_at: '2026-08-20T10:00:00Z', updated_at: '2026-08-20T10:00:00Z', completed_at: '2026-08-20T10:01:00Z' }],
    }

    const response = await GET(new NextRequest('http://localhost/api/media-library?type=videos&offset=0'))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.videos.map((item: { id: string }) => item.id)).toEqual(['avatar-video', 'reel-video', 'story-video'])
    expect(body.videos.map((item: { sourceLabel: string }) => item.sourceLabel)).toEqual(['AI Avatar', 'Reels', 'Story Studio'])
    expect(body.hasMore).toBe(false)
  })

  it('keeps paging videos when a single source has more than one page', async () => {
    tableResults.ai_video_generations = {
      error: null,
      data: Array.from({ length: 51 }, (_, index) => ({
        id: `video-${index}`,
        publisher_id: 'publisher-1',
        prompt: `Clip ${index}`,
        model: 'seedance-2-0',
        options: {},
        status: 'completed',
        video_url: `https://example.com/${index}.mp4`,
        credit_cost: 1,
        credits_refunded: false,
        storage_provider: 'supabase',
        source: 'ai-studio',
        created_at: new Date(Date.UTC(2026, 7, 20, 10, 0, 51 - index)).toISOString(),
        updated_at: new Date(Date.UTC(2026, 7, 20, 10, 0, 51 - index)).toISOString(),
      })),
    }

    const first = await GET(new NextRequest('http://localhost/api/media-library?type=videos&offset=0'))
    const firstBody = await first.json()
    expect(first.status).toBe(200)
    expect(firstBody.videos).toHaveLength(50)
    expect(firstBody.videos[0].id).toBe('video-0')
    expect(firstBody.hasMore).toBe(true)

    const second = await GET(new NextRequest('http://localhost/api/media-library?type=videos&offset=50'))
    const secondBody = await second.json()
    expect(second.status).toBe(200)
    expect(secondBody.videos.map((item: { id: string }) => item.id)).toEqual(['video-50'])
    expect(secondBody.hasMore).toBe(false)
  })

  it('keeps paging voiceovers when only AI Voice has more than one page', async () => {
    tableResults.ai_voice_generations = {
      error: null,
      data: Array.from({ length: 51 }, (_, index) => ({
        id: `voice-${index}`,
        model: 'ilmu-tts-v2',
        voice_id: 'voice_1',
        input_text: `Line ${index}`,
        word_count: 2,
        credits_charged: 1,
        credits_refunded: false,
        status: 'completed',
        storage_path: null,
        duration_sec: 1,
        error_code: null,
        error_message: null,
        created_at: new Date(Date.UTC(2026, 7, 20, 10, 0, 51 - index)).toISOString(),
        completed_at: new Date(Date.UTC(2026, 7, 20, 10, 0, 51 - index)).toISOString(),
      })),
    }

    const response = await GET(new NextRequest('http://localhost/api/media-library?type=voice&offset=0'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.generations).toHaveLength(50)
    expect(body.hasMore).toBe(true)
  })
})
