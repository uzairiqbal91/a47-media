import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/publishers/[publisherId]/media-library/route'
import {
  VALID_TOKEN,
  PUBLISHER_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VOICE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function signedStorage() {
  return {
    from: vi.fn(() => ({
      createSignedUrls: vi.fn(async (paths: string[]) => ({
        data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}`, error: null })),
        error: null,
      })),
    })),
  }
}

function setLibrary(rows: {
  images?: unknown[]
  videos?: unknown[]
  voices?: unknown[]
  imageError?: unknown
}) {
  const tables: Record<string, ReturnType<typeof makeChain>> = {
    ai_image_generations: makeChain({
      data: rows.images ?? [],
      error: rows.imageError ?? null,
    } as Resolved),
    ai_video_generations: makeChain({ data: rows.videos ?? [], error: null }),
    ai_voice_generations: makeChain({ data: rows.voices ?? [], error: null }),
  }
  const from = vi.fn((table: string) => {
    const chain = tables[table]
    if (!chain) throw new Error(`unexpected table ${table}`)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from,
    storage: signedStorage(),
  }) as never)
  return { from, tables }
}

const PARAMS = (publisherId: string) => ({ params: Promise.resolve({ publisherId }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
  process.env.STUDIO_SIGNED_PLAYBACK = '0'
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
  delete process.env.STUDIO_SIGNED_PLAYBACK
})

describe('GET /api/v1/publishers/:publisherId/media-library', () => {
  it('returns 401 when Bearer is missing even with a cookie session', async () => {
    const res = await GET(
      makeRequest({ Cookie: 'sb-access-token=session' }),
      PARAMS(PUBLISHER_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for a bad token', async () => {
    const res = await GET(makeRequest({ Authorization: 'Bearer wrong-token-wrong-token-wrong' }), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns the same 404 body for an invalid publisher id', async () => {
    const res = await GET(makeRequest(bearerHeaders()), PARAMS('not-a-uuid'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('lists live image, video, and voice rows and skips retired tables', async () => {
    const { from, tables } = setLibrary({
      images: [
        {
          id: IMAGE_ID,
          publisher_id: PUBLISHER_ID,
          prompt: 'A bright skyline',
          created_at: '2026-08-01T00:00:00Z',
          status: 'completed',
          image_url: 'https://example.com/image.png',
          storage_path: null,
          model: 'gpt-image-2',
          source: null,
          deleted_at: null,
        },
      ],
      videos: [
        {
          id: VIDEO_ID,
          publisher_id: PUBLISHER_ID,
          prompt: 'A quiet street',
          negative_prompt: null,
          options: { duration: 5 },
          created_at: '2026-08-02T00:00:00Z',
          status: 'completed',
          video_url: 'https://example.com/video.mp4',
          storage_path: null,
          storage_provider: null,
          duration_sec: 5,
          credits_refunded: false,
          model: 'seedance-2-0',
          source: null,
        },
      ],
      voices: [
        {
          id: VOICE_ID,
          input_text: 'Hello from the desk',
          created_at: '2026-08-03T00:00:00Z',
          status: 'completed',
          storage_path: `${PUBLISHER_ID}/voice.mp3`,
          duration_sec: 3,
          credits_refunded: false,
          model: 'qwen-tts',
          voice_id: 'alloy',
          voice_label: 'Alloy',
        },
      ],
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.items).toHaveLength(3)
    expect(body.items.map((item: { type: string }) => item.type)).toEqual(['voice', 'video', 'image'])
    expect(body.items.find((item: { type: string }) => item.type === 'voice').mediaUrl).toBe(
      `https://signed.example/${PUBLISHER_ID}/voice.mp3`,
    )
    expect(body.nextCursor).toBeNull()
    expect(from).not.toHaveBeenCalledWith('ai_avatar_generations')
    expect(from).not.toHaveBeenCalledWith('story_scenes')
    expect(from).not.toHaveBeenCalledWith('ugc_reels')
    expect(from).not.toHaveBeenCalledWith('audio_scene_generations')
    expect(tables.ai_image_generations.neq).toHaveBeenCalledWith('status', 'failed')
    expect(tables.ai_image_generations.is).toHaveBeenCalledWith('deleted_at', null)
    expect(tables.ai_image_generations.insert).not.toHaveBeenCalled()
    expect(tables.ai_image_generations.upsert).not.toHaveBeenCalled()
  })

  it('returns an empty page when the publisher has no live rows', async () => {
    setLibrary({})
    const res = await GET(makeRequest(bearerHeaders()), PARAMS(PUBLISHER_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [], nextCursor: null })
  })
})
