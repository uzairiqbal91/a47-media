/**
 * @vitest-environment node
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { MCP_VIDEO_LINK_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { createServiceClient } from '@/lib/supabase/server'
import { POST } from '@/app/api/mcp/route'
import { MEDIA_ITEM_URI } from '@/lib/mcp/gallery/constants'
import { loadGenerationViewItem } from '@/lib/mcp/gallery/item'
import { loadGalleryPage, refreshGalleryUrls } from '@/lib/mcp/gallery/page'
import { authenticatePersonalApiKey } from '@/lib/api/v1/api-key-auth'
import { signAccessToken } from '@/lib/mcp/oauth/crypto'
import { CAPTIONS_FAILED_NOTE, CAPTIONS_PENDING_NOTE } from '@/lib/ads/burn-ad-captions'
import { MCP_PUBLIC_TOOLS } from '@/lib/mcp/public-tools'
import {
  getGenerationLink,
  getVideoJobLink,
  libraryCheckUrl,
  LINK_COPY_FAILED,
  failedVideoReason,
  failedVideoText,
  LINK_NONE,
  LINK_NOT_FOUND,
  LINK_NOT_READY,
  LINK_SERVER_ERROR,
  LINK_FILE_EXPIRES,
  LINK_OPEN_FAILED,
  LINK_SOURCE_EXPIRED,
  LINK_STILL_COPYING,
  listLibraryLinks,
  MCP_REPLY_GUIDE,
  MediaLinkUnavailable,
} from '@/lib/mcp/b2c-media-links'
import {
  ACTOR_ID,
  JOB_ID,
  PUBLISHER_ID,
  VALID_TOKEN,
  makeChain,
  type Resolved,
} from '../v1/test-helpers'

const { persistProviderVideo, createServiceClientMock } = vi.hoisted(() => ({
  persistProviderVideo: vi.fn(),
  createServiceClientMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: createServiceClientMock,
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: createServiceClientMock,
}))

vi.mock('@/lib/storage/persist-provider-video', () => ({
  persistProviderVideo: (...args: unknown[]) => persistProviderVideo(...args),
  SOURCE_EXPIRED: 'source expired',
}))

vi.mock('@/app/api/v1/ai-images/route', () => ({
  runPublisherImagePost: vi.fn(),
}))

vi.mock('@/app/api/v1/ai-videos/route', () => ({
  runPublisherVideoPost: vi.fn(),
}))

vi.mock('@/app/api/audio-scenes/route', () => ({
  runPublisherAudioScenePost: vi.fn(),
}))

const RAW_KEY = 'personal-key-personal-key-personal'
/** This project's Supabase host. A stand-in host never reaches the second sign. */
const PROJECT_SUPABASE_URL = (
  process.env.NEXT_PUBLIC_SUPABASE_URL?.includes('proj.supabase.co')
    ? 'https://tizwxetsanhgrwuzldim.supabase.co'
    : process.env.NEXT_PUBLIC_SUPABASE_URL
)?.replace(/\/$/, '') || 'https://tizwxetsanhgrwuzldim.supabase.co'
const KEY_HASH = createHash('sha256').update(RAW_KEY).digest('hex')
const OTHER_PUBLISHER = ACTOR_ID
const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VOICE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const EMPTY_IMAGE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

function signedStorage() {
  return {
    from: vi.fn(() => ({
      createSignedUrls: vi.fn(async (paths: string[]) => ({
        data: paths.map((path) => ({ path, signedUrl: `https://proj.supabase.co/storage/v1/object/sign/ai-voice/${path}`, error: null })),
        error: null,
      })),
    })),
  }
}

function installClient(
  tables: Record<string, ReturnType<typeof makeChain>>,
  rpcResult: { data: null; error: unknown } = { data: null, error: null },
  storage: unknown = signedStorage(),
) {
  const rpc = vi.fn(async () => rpcResult)
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      const chain = tables[name]
      if (!chain) throw new Error(`unexpected table ${name}`)
      return chain
    },
    rpc,
    storage,
  }) as never)
  return { rpc }
}

function keyRow(overrides: Record<string, unknown> = {}) {
  return makeChain({
    data: {
      publisher_id: PUBLISHER_ID,
      scopes: ['media:read'],
      revoked_at: null,
      ...overrides,
    },
    error: null,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  delete process.env.MASTER_LENS_EXPORT_TOKEN
  process.env.STUDIO_SIGNED_PLAYBACK = '0'
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
  persistProviderVideo.mockResolvedValue({ ok: false, reason: 'not asked' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.MASTER_LENS_EXPORT_TOKEN
  delete process.env.STUDIO_SIGNED_PLAYBACK
  delete process.env.MCP_OAUTH_SIGNING_SECRET
})

describe('authenticatePersonalApiKey', () => {
  it('rejects a missing bearer without reading the database', async () => {
    await expect(authenticatePersonalApiKey(undefined)).resolves.toBeNull()
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('rejects MASTER_LENS_EXPORT_TOKEN without reading the database', async () => {
    process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
    await expect(authenticatePersonalApiKey(VALID_TOKEN)).resolves.toBeNull()
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('rejects an unknown key', async () => {
    const chain = makeChain({ data: null, error: null })
    installClient({ api_keys: chain })
    await expect(authenticatePersonalApiKey(RAW_KEY)).resolves.toBeNull()
    expect(chain.eq).toHaveBeenCalledWith('key_hash', KEY_HASH)
    expect(chain.is).toHaveBeenCalledWith('revoked_at', null)
  })

  it('rejects a revoked key', async () => {
    installClient({
      api_keys: makeChain({
        data: { publisher_id: PUBLISHER_ID, scopes: ['media:read'], revoked_at: '2026-09-01T00:00:00Z' },
        error: null,
      }),
    })
    await expect(authenticatePersonalApiKey(RAW_KEY)).resolves.toBeNull()
  })

  it('rejects a key that does not include media:read', async () => {
    const { rpc } = installClient({
      api_keys: keyRow({ scopes: ['videos:read', 'videos:write'] }),
    })
    await expect(authenticatePersonalApiKey(RAW_KEY)).resolves.toBeNull()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('returns the publisher id for a live media:read key', async () => {
    const chain = keyRow()
    const { rpc } = installClient({ api_keys: chain })
    await expect(authenticatePersonalApiKey(RAW_KEY)).resolves.toEqual({
      publisherId: PUBLISHER_ID,
      scopes: ['media:read'],
      keyHash: KEY_HASH,
    })
    expect(chain.eq).toHaveBeenCalledWith('key_hash', KEY_HASH)
    expect(rpc).toHaveBeenCalledWith('touch_api_key_last_used', { p_key_hash: KEY_HASH })
  })

  it('still returns the publisher id when the last-used update fails', async () => {
    installClient({ api_keys: keyRow() }, { data: null, error: { message: 'touch failed' } })
    await expect(authenticatePersonalApiKey(RAW_KEY)).resolves.toMatchObject({
      publisherId: PUBLISHER_ID,
    })
  })
})

describe('b2c media links', () => {
  function libraryTables(rows?: { images?: unknown[]; videos?: unknown[]; voices?: unknown[] }) {
    return {
      ai_image_generations: makeChain({ data: rows?.images ?? [], error: null } as Resolved),
      ai_video_generations: makeChain({ data: rows?.videos ?? [], error: null }),
      ai_voice_generations: makeChain({ data: rows?.voices ?? [], error: null }),
    }
  }

  it('lists newest links and skips an empty url', async () => {
    installClient(libraryTables({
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
        {
          id: EMPTY_IMAGE_ID,
          publisher_id: PUBLISHER_ID,
          prompt: 'Not ready',
          created_at: '2026-08-04T00:00:00Z',
          status: 'pending',
          image_url: null,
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
    }))

    const result = await listLibraryLinks(PUBLISHER_ID, {})
    expect(persistProviderVideo).not.toHaveBeenCalled()
    expect(result).toEqual({
      text: [
        'Ready files: 3',
        `Voice\nhttps://proj.supabase.co/storage/v1/object/sign/ai-voice/${PUBLISHER_ID}/voice.mp3\nid: ${VOICE_ID}`,
        `Video\nhttps://example.com/video.mp4\nid: ${VIDEO_ID}`,
        `Image\nhttps://example.com/image.png\nid: ${IMAGE_ID}`,
      ].join('\n\n'),
    })
    expect(result.text).not.toContain(EMPTY_IMAGE_ID)
    expect(result.image).toBeUndefined()
    expect(result.audio).toBeUndefined()
  })

  it('does not download old uncopied videos when listing the library', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const fetchSpy = vi.fn(async () => {
      throw new Error('offline')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const old = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString()
    const secondId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
    installClient(libraryTables({
      videos: [VIDEO_ID, secondId].map((id) => ({
        id,
        publisher_id: PUBLISHER_ID,
        prompt: 'Futuredew',
        negative_prompt: null,
        options: null,
        created_at: old,
        completed_at: old,
        status: 'completed',
        video_url: provider,
        provider_video_url: provider,
        storage_path: null,
        storage_provider: null,
        duration_sec: 5,
        credits_refunded: false,
        model: 'seedance-2-0',
        source: null,
        reupload_status: 'pending',
        error_message: null,
      })),
    }))

    const listed = await listLibraryLinks(PUBLISHER_ID, { type: 'video', limit: 10 })

    expect(persistProviderVideo).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(JSON.stringify(listed)).not.toMatch(/volces|bytepluses|byteplus/i)
  })

  it('returns none when every url is empty', async () => {
    installClient(libraryTables())
    await expect(listLibraryLinks(PUBLISHER_ID, { limit: 10 })).resolves.toEqual({ text: LINK_NONE })
  })

  it('returns a generation link for the key owner', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fetchImpl = vi.fn(async () => new Response(png, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://proj.supabase.co/owned/image.png',
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).resolves.toEqual({
      text: `Image ready\nhttps://proj.supabase.co/owned/image.png\nid: ${JOB_ID}`,
      image: {
        data: png.toString('base64'),
        mimeType: 'image/png',
      },
      item: {
        id: JOB_ID,
        type: 'image',
        status: 'ready',
        title: 'Image',
        src: 'https://proj.supabase.co/owned/image.png',
      },
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://proj.supabase.co/owned/image.png',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('returns not found for another publisher generation without fetching bytes', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: OTHER_PUBLISHER,
          image_url: 'https://cdn.example/secret.png',
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).resolves.toEqual({
      text: LINK_NOT_FOUND,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns not found for a missing generation', async () => {
    installClient({
      ai_image_generations: makeChain({ data: null, error: null }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).resolves.toEqual({
      text: LINK_NOT_FOUND,
    })
  })

  it('returns an MCP audio block for a ready owned voice file', async () => {
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
    const fetchImpl = vi.fn(async () => new Response(mp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_voice_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          audio_url: 'https://proj.supabase.co/owned/voice.mp3',
          storage_path: null,
          created_at: '2026-09-23T05:00:00.000Z',
          completed_at: null,
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'voice', id: JOB_ID })).resolves.toEqual({
      text: `Voice ready\nhttps://proj.supabase.co/owned/voice.mp3\nid: ${JOB_ID}`,
      audio: {
        data: mp3.toString('base64'),
        mimeType: 'audio/mpeg',
      },
      item: {
        id: JOB_ID,
        type: 'voice',
        status: 'ready',
        title: 'Voice',
        src: 'https://proj.supabase.co/owned/voice.mp3',
      },
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://proj.supabase.co/owned/voice.mp3',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('returns not found for another publisher voice without fetching bytes', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_voice_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: OTHER_PUBLISHER,
          audio_url: 'https://cdn.example/secret.mp3',
          storage_path: null,
          created_at: '2026-09-23T05:00:00.000Z',
          completed_at: null,
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'voice', id: JOB_ID })).resolves.toEqual({
      text: LINK_NOT_FOUND,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('signs a voice file when the row stores a path and no audio url', async () => {
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(mp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    })))
    installClient({
      ai_voice_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          audio_url: null,
          storage_path: `${PUBLISHER_ID}/voice.mp3`,
          created_at: '2026-09-23T05:00:00.000Z',
          completed_at: null,
          error_message: null,
        },
        error: null,
      }),
    })
    const voiceUrl = `https://proj.supabase.co/storage/v1/object/sign/ai-voice/${PUBLISHER_ID}/voice.mp3`
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'voice', id: JOB_ID })
    expect(result.text).toBe(`Voice ready\n${voiceUrl}\nid: ${JOB_ID}`)
    expect(result.audio).toEqual({
      data: mp3.toString('base64'),
      mimeType: 'audio/mpeg',
    })
    expect(result.item).toMatchObject({
      id: JOB_ID,
      type: 'voice',
      status: 'ready',
      src: voiceUrl,
    })
  })

  it('keeps text only when the voice body is over the preview budget', async () => {
    const { MCP_AUDIO_PREVIEW_MAX_BYTES, MCP_AUDIO_PREVIEW_TOO_LARGE } = await import('@/lib/mcp/audio-preview')
    const huge = Buffer.alloc(64, 0)
    huge[0] = 0xff
    huge[1] = 0xfb
    const fetchImpl = vi.fn(async () => new Response(huge, {
      status: 200,
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(MCP_AUDIO_PREVIEW_MAX_BYTES + 1),
      },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_voice_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          audio_url: 'https://proj.supabase.co/owned/huge.mp3',
          storage_path: null,
          created_at: '2026-09-23T05:00:00.000Z',
          completed_at: null,
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'voice', id: JOB_ID })).resolves.toEqual({
      text: `Voice ready\nhttps://proj.supabase.co/owned/huge.mp3\nid: ${JOB_ID}\n${MCP_AUDIO_PREVIEW_TOO_LARGE}`,
      item: {
        id: JOB_ID,
        type: 'voice',
        status: 'ready',
        title: 'Voice',
        src: 'https://proj.supabase.co/owned/huge.mp3',
      },
    })
  })

  it('returns not ready when the generation has no url', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'pending',
          publisher_id: PUBLISHER_ID,
          image_url: null,
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).resolves.toEqual({
      text: LINK_NOT_READY,
      item: {
        id: JOB_ID,
        type: 'image',
        status: 'queued',
        title: 'Image',
      },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('keeps text only when the image body is over the preview budget', async () => {
    const huge = Buffer.alloc(1_200_000, 0xff)
    // JPEG SOI so sniffing accepts it; sharp cannot decode this junk → text fallback.
    huge[0] = 0xff
    huge[1] = 0xd8
    huge[2] = 0xff
    const fetchImpl = vi.fn(async () => new Response(huge, {
      status: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': String(huge.byteLength) },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://proj.supabase.co/owned/huge.jpg',
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })
    const { MCP_IMAGE_PREVIEW_TOO_LARGE } = await import('@/lib/mcp/image-preview')
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).resolves.toEqual({
      text: `Image ready\nhttps://proj.supabase.co/owned/huge.jpg\nid: ${JOB_ID}\n${MCP_IMAGE_PREVIEW_TOO_LARGE}`,
      item: {
        id: JOB_ID,
        type: 'image',
        status: 'ready',
        title: 'Image',
        src: 'https://proj.supabase.co/owned/huge.jpg',
      },
    })
  })

  it('returns a video job link for the key owner without an audio or video content block', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          options: { duration: 3, ratio: '16:9' },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getVideoJobLink(PUBLISHER_ID, JOB_ID)).resolves.toEqual({
      text: `Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}`,
      item: {
        id: JOB_ID,
        type: 'video',
        status: 'completed',
        title: 'Video',
        src: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
      },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns a poster image block for an owned video with a first-frame url', async () => {
    const poster = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(poster, { status: 200, headers: { 'content-type': 'image/png' } }),
    )
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          options: { firstFrameUrl: 'https://proj.supabase.co/owned/frame.png', duration: 3 },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getVideoJobLink(PUBLISHER_ID, JOB_ID)).resolves.toEqual({
      text: `Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}`,
      image: { data: poster.toString('base64'), mimeType: 'image/png' },
      item: {
        id: JOB_ID,
        type: 'video',
        status: 'completed',
        title: 'Video',
        src: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
        poster: 'https://proj.supabase.co/owned/frame.png',
      },
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://proj.supabase.co/owned/frame.png',
      expect.objectContaining({ redirect: 'manual' }),
    )
    fetchMock.mockRestore()
  })

  it('does not fetch a poster when the video job belongs to someone else', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: OTHER_PUBLISHER,
          video_url: 'https://cdn.example/secret.mp4',
          options: { firstFrameUrl: 'https://cdn.example/secret-frame.png' },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getVideoJobLink(PUBLISHER_ID, JOB_ID)).resolves.toEqual({ text: LINK_NOT_FOUND })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockRestore()
  })

  it('keeps text only when the poster host is not our storage', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          options: { firstFrameUrl: 'https://cdn.example/frame.png' },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getVideoJobLink(PUBLISHER_ID, JOB_ID)).resolves.toEqual({
      text: `Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}`,
      item: {
        id: JOB_ID,
        type: 'video',
        status: 'completed',
        title: 'Video',
        src: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
        poster: 'https://cdn.example/frame.png',
      },
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns a poster image block for an owned video generation', async () => {
    const poster = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fetchImpl = vi.fn(async () => new Response(poster, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }))
    vi.stubGlobal('fetch', fetchImpl)
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          options: { firstFrameUrl: 'https://proj.supabase.co/owned/frame.png' },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })).resolves.toEqual({
      text: `Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}`,
      image: { data: poster.toString('base64'), mimeType: 'image/png' },
      item: {
        id: JOB_ID,
        type: 'video',
        status: 'ready',
        title: 'Video',
        src: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
        poster: 'https://proj.supabase.co/owned/frame.png',
      },
    })
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://proj.supabase.co/owned/frame.png',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('returns the storage file instead of a provider link', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const stored = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/${JOB_ID}.mp4`
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: `${PUBLISHER_ID}/${JOB_ID}.mp4`,
          storage_provider: 'supabase',
          options: null,
          model: 'seedance',
          provider: 'byteplus',
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    expect(result.text).toContain(stored)
    expect(result.text).not.toContain('volces.com')
    expect(result.item?.src).toBe(stored)
    expect(persistProviderVideo).not.toHaveBeenCalled()
    const job = await getVideoJobLink(PUBLISHER_ID, JOB_ID)
    expect(job.text).toContain(stored)
    expect(job.text).not.toContain('volces.com')
  })

  it('copies a provider-only clip, then returns the storage file', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const stored = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/${JOB_ID}.mp4`
    persistProviderVideo.mockResolvedValue({ ok: true, videoUrl: stored, alreadyStored: false })
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: null,
          storage_provider: null,
          options: null,
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    expect(persistProviderVideo).toHaveBeenCalledWith(expect.anything(), JOB_ID, { pastWindow: true })
    expect(result.text).toContain(stored)
    expect(result.text).not.toContain('volces.com')
    expect(result.item?.src).toBe(stored)
  })

  it('asks to retry when a copy fails and never returns the provider host', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const cases = [
      { reason: 'lost claim', text: LINK_STILL_COPYING, status: 'copying' },
      { reason: 'provider link expired', text: LINK_STILL_COPYING, status: 'copying' },
      { reason: 'Failed to download video (HTTP 500)', text: LINK_STILL_COPYING, status: 'copying' },
      { reason: 'source expired', text: LINK_SOURCE_EXPIRED, status: 'expired' },
    ]
    for (const { reason, text, status } of cases) {
      persistProviderVideo.mockResolvedValue({ ok: false, reason })
      installClient({
        ai_video_generations: makeChain({
          data: {
            id: JOB_ID,
            status: 'completed',
            publisher_id: PUBLISHER_ID,
            video_url: provider,
            provider_video_url: provider,
            storage_path: null,
            storage_provider: null,
            reupload_status: 'pending',
            options: null,
            model: 'seedance',
            provider: 'byteplus',
            created_at: '2026-09-20T12:00:00Z',
            completed_at: '2026-09-20T12:05:00Z',
            error_message: null,
          },
          error: null,
        }),
      })
      const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
      const job = await getVideoJobLink(PUBLISHER_ID, JOB_ID)
      for (const reply of [result, job]) {
        const body = JSON.stringify(reply)
        expect(body).not.toMatch(/volces|bytepluses|byteplus/i)
        expect(reply.text).toBe(text)
        expect(reply.item?.status).toBe(status)
        expect(reply.item?.src).toBeUndefined()
        expect(reply.item?.poster).toBeUndefined()
      }
    }
  })

  it('says the copy failed once the row is failed', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: null,
          storage_provider: null,
          reupload_status: 'failed',
          updated_at: '2026-09-20T12:00:00Z',
          options: { copyFailures: 2 },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: LINK_COPY_FAILED,
        },
        error: null,
      }),
    })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    expect(result.text).toBe(LINK_COPY_FAILED)
    expect(JSON.stringify(result)).not.toMatch(/volces|bytepluses|byteplus/i)
    expect(persistProviderVideo).not.toHaveBeenCalled()
  })

  it('shows the failed copy text in the gallery after the row has failed', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline')
    }))
    installClient(libraryTables({
      videos: [{
        id: VIDEO_ID,
        publisher_id: PUBLISHER_ID,
        prompt: 'Futuredew',
        negative_prompt: null,
        options: null,
        created_at: '2026-08-02T00:00:00Z',
        status: 'completed',
        video_url: provider,
        storage_path: null,
        storage_provider: null,
        duration_sec: 5,
        credits_refunded: false,
        model: 'seedance-2-0',
        source: null,
        reupload_status: 'failed',
        error_message: 'source expired',
      }],
    }))
    const page = await loadGalleryPage(PUBLISHER_ID, { type: 'video', limit: 3 }, null)
    expect(page.kind).toBe('ok')
    if (page.kind !== 'ok') return
    expect(page.text).toBe(LINK_SOURCE_EXPIRED)
    expect(page.text).not.toContain('Still copying')
    expect(JSON.stringify(page)).not.toMatch(/volces|bytepluses|byteplus/i)
  })

  it('hides the provider host on every link tool', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const row = {
      id: JOB_ID,
      status: 'completed',
      publisher_id: PUBLISHER_ID,
      prompt: 'Futuredew',
      video_url: provider,
      provider_video_url: provider,
      storage_path: null,
      storage_provider: null,
      reupload_status: 'pending',
      updated_at: new Date().toISOString(),
      options: null,
      model: 'seedance',
      provider: 'byteplus',
      created_at: '2026-09-20T12:00:00Z',
      completed_at: '2026-09-20T12:05:00Z',
      error_message: null,
      duration_sec: 15,
      credits_refunded: false,
      source: null,
      negative_prompt: null,
    }
    const chain = makeChain({ data: [row], error: null })
    chain.maybeSingle = vi.fn(async () => ({ data: row, error: null }))
    persistProviderVideo.mockResolvedValue({ ok: false, reason: 'in progress' })
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('offline')
    }))
    installClient({ ai_video_generations: chain })

    const listed = await listLibraryLinks(PUBLISHER_ID, { type: 'video', limit: 3 })
    const replies = [
      listed,
      await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID }),
      await getVideoJobLink(PUBLISHER_ID, JOB_ID),
      await loadGalleryPage(PUBLISHER_ID, { type: 'video', limit: 3 }, null),
      await refreshGalleryUrls(PUBLISHER_ID, [{ type: 'video', id: JOB_ID }], null),
      await loadGenerationViewItem(await createServiceClient(), PUBLISHER_ID, { id: JOB_ID, type: 'video' }),
    ]
    for (const reply of replies) {
      expect(JSON.stringify(reply)).not.toMatch(/volces|bytepluses|byteplus|bytedance/i)
    }
    expect(listed.text).toBe(LINK_STILL_COPYING)
  })

  it('logs a storage link or a clear failure for a pending, ready, and stale row', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const stored = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/${JOB_ID}.mp4`
    const base = {
      id: JOB_ID,
      status: 'completed',
      publisher_id: PUBLISHER_ID,
      video_url: provider,
      provider_video_url: provider,
      storage_provider: 'supabase',
      options: null,
      created_at: '2026-09-20T12:00:00Z',
      completed_at: '2026-09-20T12:05:00Z',
      error_message: null,
    }

    persistProviderVideo.mockResolvedValue({ ok: false, reason: 'in progress' })
    installClient({
      ai_video_generations: makeChain({
        data: { ...base, storage_path: null, reupload_status: 'pending', updated_at: new Date().toISOString() },
        error: null,
      }),
    })
    const pending = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    console.log('[link-proof] pending', pending.text)
    expect(pending.text).toBe(LINK_STILL_COPYING)
    expect(pending.text).not.toMatch(/volces/i)

    installClient({
      ai_video_generations: makeChain({
        data: { ...base, storage_path: `${PUBLISHER_ID}/${JOB_ID}.mp4`, video_url: stored, reupload_status: 'completed' },
        error: null,
      }),
    })
    const ready = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    console.log('[link-proof] ready', ready.text)
    expect(ready.text).toContain(stored)
    expect(ready.text).not.toMatch(/volces/i)

    installClient({
      ai_video_generations: makeChain({
        data: {
          ...base,
          storage_path: null,
          reupload_status: 'failed',
          updated_at: '2026-09-20T11:00:00Z',
          error_message: LINK_COPY_FAILED,
        },
        error: null,
      }),
    })
    const stale = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    console.log('[link-proof] stale', stale.text)
    expect(stale.text).toBe(LINK_COPY_FAILED)
    expect(stale.text).not.toMatch(/volces/i)
  })

  it('asks to retry when signing the stored file fails', async () => {
    delete process.env.STUDIO_SIGNED_PLAYBACK
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: `${PUBLISHER_ID}/${JOB_ID}.mp4`,
          storage_provider: 'supabase',
          options: null,
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    }, { data: null, error: null }, {
      from: () => ({
        createSignedUrls: async () => ({ data: null, error: { message: 'storage down' } }),
      }),
    })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    const body = JSON.stringify(result)
    expect(body).not.toMatch(/volces|bytepluses|byteplus/i)
    expect(result.text).toBe(LINK_OPEN_FAILED)
    expect(result.text).not.toContain('Something went wrong')
    expect(result.text).not.toContain('Still copying')
    expect(result.item?.status).toBe('failed')
    expect(result.item?.status).not.toBe('ready')
    expect(result.item?.src).toBeUndefined()
    expect(persistProviderVideo).not.toHaveBeenCalled()
  })

  it('signs generation and job video links for 7 days and says the Check link lasts', async () => {
    delete process.env.STUDIO_SIGNED_PLAYBACK
    process.env.NEXT_PUBLIC_SUPABASE_URL = PROJECT_SUPABASE_URL
    const ttls: number[] = []
    const storage = {
      from: () => ({
        createSignedUrls: async (paths: string[], ttl: number) => {
          ttls.push(ttl)
          const token = ttl === MCP_VIDEO_LINK_TTL_SECONDS ? 'week' : 'hour'
          return {
            data: paths.map((path) => ({
              path,
              signedUrl: `${PROJECT_SUPABASE_URL}/storage/v1/object/sign/ai_videos/${path}?token=${token}`,
              error: null,
            })),
            error: null,
          }
        },
      }),
    }
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: `https://proj.supabase.co/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/${JOB_ID}.mp4`,
          provider_video_url: null,
          storage_path: `${PUBLISHER_ID}/${JOB_ID}.mp4`,
          storage_provider: 'supabase',
          options: null,
          model: 'seedance',
          provider: 'byteplus',
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    }, { data: null, error: null }, storage)

    const generation = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    const job = await getVideoJobLink(PUBLISHER_ID, JOB_ID)

    expect(ttls).toEqual([MCP_VIDEO_LINK_TTL_SECONDS, MCP_VIDEO_LINK_TTL_SECONDS])
    expect(MCP_VIDEO_LINK_TTL_SECONDS).toBe(7 * 24 * 60 * 60)
    expect(ttls).not.toContain(3600)
    const signed = `${PROJECT_SUPABASE_URL}/storage/v1/object/sign/ai_videos/${PUBLISHER_ID}/${JOB_ID}.mp4?token=week`
    for (const reply of [generation, job]) {
      expect(reply.text).toContain(LINK_FILE_EXPIRES)
      expect(reply.text).toContain('The Check link is the lasting link.')
      expect(reply.text).toContain('expires in 7 days')
      expect(reply.text).not.toContain('expires in 24 hours')
      expect(reply.item?.src).toBe(signed)
      expect(reply.item?.status).not.toBe('copying')
    }
  })

  it('says the source link expired when the copy is dead and never returns the provider host', async () => {
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    persistProviderVideo.mockResolvedValue({ ok: false, reason: 'source expired' })
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: null,
          storage_provider: null,
          options: null,
          model: 'seedance',
          provider: 'byteplus',
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    const body = JSON.stringify(result)
    expect(body).not.toMatch(/volces|bytepluses|byteplus/i)
    expect(result.text).toBe(LINK_SOURCE_EXPIRED)
    expect(result.text).not.toContain('Still copying')
    expect(result.item?.status).toBe('expired')
    expect(result.item?.src).toBeUndefined()
  })

  it('returns the stored file when a copy landed during a failed attempt', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const storedPath = `${PUBLISHER_ID}/${JOB_ID}.mp4`
    const stored = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${storedPath}`
    persistProviderVideo.mockResolvedValue({ ok: false, reason: 'lost claim' })
    const pending = {
      id: JOB_ID,
      status: 'completed',
      publisher_id: PUBLISHER_ID,
      video_url: provider,
      provider_video_url: provider,
      storage_path: null,
      storage_provider: null,
      options: null,
      model: 'seedance',
      provider: 'byteplus',
      created_at: '2026-09-20T12:00:00Z',
      completed_at: '2026-09-20T12:05:00Z',
      error_message: null,
    }
    const chain = makeChain({ data: pending, error: null })
    let reads = 0
    chain.maybeSingle = vi.fn(async () => {
      reads += 1
      if (reads >= 3) {
        return {
          data: { ...pending, video_url: stored, storage_path: storedPath, storage_provider: 'supabase' },
          error: null,
        }
      }
      return { data: pending, error: null }
    })
    installClient({ ai_video_generations: chain })
    const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
    expect(result.text).toContain(stored)
    expect(result.text).not.toContain('volces.com')
    expect(result.text).not.toContain('expires in 24 hours')
    expect(result.item?.src).toBe(stored)
  })

  it('returns the stored original for a pending or failed caption and no provider host', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    const provider = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
    const storedPath = `${PUBLISHER_ID}/${JOB_ID}.mp4`
    const stored = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${storedPath}`
    const beats = [{ role: 'hook', startSec: 0, endSec: 3, text: 'Look at this glow' }]
    for (const status of ['pending', 'failed'] as const) {
      installClient({
        ai_video_generations: makeChain({
          data: {
            id: JOB_ID,
            status: 'completed',
            publisher_id: PUBLISHER_ID,
            video_url: provider,
            provider_video_url: provider,
            storage_path: storedPath,
            storage_provider: 'supabase',
            options: { adCaptions: { status, beats } },
            model: 'seedance',
            provider: 'byteplus',
            created_at: '2026-09-20T12:00:00Z',
            completed_at: '2026-09-20T12:05:00Z',
            error_message: null,
          },
          error: null,
        }),
      })
      const note = status === 'failed' ? CAPTIONS_FAILED_NOTE : CAPTIONS_PENDING_NOTE
      for (const reply of [
        await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID }),
        await getVideoJobLink(PUBLISHER_ID, JOB_ID),
      ]) {
        const body = JSON.stringify(reply)
        expect(body).not.toMatch(/volces|bytepluses|byteplus/i)
        expect(reply.text).toContain(note)
        expect(reply.text).toContain(stored)
        expect(reply.item?.src).toBe(stored)
      }
    }

    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: provider,
          provider_video_url: provider,
          storage_path: null,
          storage_provider: null,
          options: { adCaptions: { status: 'pending', beats } },
          model: 'seedance',
          provider: 'byteplus',
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
        },
        error: null,
      }),
    })
    for (const reply of [
      await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID }),
      await getVideoJobLink(PUBLISHER_ID, JOB_ID),
    ]) {
      const body = JSON.stringify(reply)
      expect(body).not.toMatch(/volces|bytepluses|byteplus/i)
      expect(reply.text).toBe(LINK_STILL_COPYING)
      expect(reply.item?.src).toBeUndefined()
    }
  })

  it('attaches a poster when listing one owned video', async () => {
    const poster = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    vi.stubGlobal('fetch', vi.fn(async () => new Response(poster, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))
    installClient(libraryTables({
      videos: [{
        id: VIDEO_ID,
        publisher_id: PUBLISHER_ID,
        prompt: 'A quiet street',
        negative_prompt: null,
        options: { firstFrameUrl: 'https://proj.supabase.co/owned/frame.png' },
        created_at: '2026-08-02T00:00:00Z',
        status: 'completed',
        video_url: 'https://example.com/video.mp4',
        storage_path: null,
        storage_provider: null,
        duration_sec: 5,
        credits_refunded: false,
        model: 'seedance-2-0',
        source: null,
      }],
    }))
    await expect(listLibraryLinks(PUBLISHER_ID, { type: 'video', limit: 1 })).resolves.toEqual({
      text: `Ready files: 1\n\nVideo\nhttps://example.com/video.mp4\nid: ${VIDEO_ID}`,
      image: { data: poster.toString('base64'), mimeType: 'image/png' },
    })
  })

  describe('ENG-2066 a video that failed says so, never "Not ready"', () => {
    const COPYRIGHT = 'The request failed because the output audio may be related to copyright restrictions.'

    function failedRow(status: 'failed' | 'cancelled', options: Record<string, unknown> = {}) {
      const chain = makeChain({
        data: {
          id: JOB_ID,
          status,
          publisher_id: PUBLISHER_ID,
          video_url: null,
          provider_video_url: null,
          storage_path: null,
          storage_provider: null,
          reupload_status: null,
          options,
          created_at: '2026-11-12T12:00:00Z',
          completed_at: null,
          error_message: status === 'failed' ? COPYRIGHT : null,
          model: 'seedance-2-5',
          provider: 'byteplus',
        },
        error: null,
      })
      chain.filter = vi.fn(() => chain)
      installClient({ ai_video_generations: chain })
      return chain
    }

    const pendingCaptions = {
      adCaptions: { status: 'pending', beats: [{ role: 'hook', startSec: 0, endSec: 3, text: 'Wait.' }] },
    }

    it('get_generation_link names the failure in plain words and closes the waiting caption plan', async () => {
      const chain = failedRow('failed', pendingCaptions)
      const result = await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
      expect(result.text).toContain('This video failed: the video provider refused it because its sound may match copyrighted audio.')
      // Never claims the refund landed: the reply doesn't read the ledger.
      expect(result.text).toContain('Usage held for a failed video is refunded automatically; Settings → Usage shows it.')
      expect(result.text).not.toMatch(/was returned|is returned/)
      expect(result.text).not.toContain(LINK_NOT_READY)
      expect(result.text).not.toContain('copyright restrictions')
      expect(result.item).toMatchObject({ id: JOB_ID, status: 'failed' })
      expect(persistProviderVideo).not.toHaveBeenCalled()
      const update = vi.mocked(chain.update as (value: unknown) => unknown)
      expect(update).toHaveBeenCalledTimes(1)
      const written = update.mock.calls[0][0] as { options: { adCaptions: { status: string; failure: string } } }
      expect(written.options.adCaptions.status).toBe('failed')
      expect(written.options.adCaptions.failure).toBe('the video failed, so there is nothing to caption')
    })

    it('get_video_job_link says the same', async () => {
      failedRow('failed')
      const result = await getVideoJobLink(PUBLISHER_ID, JOB_ID)
      expect(result.text).toContain('This video failed: the video provider refused it because its sound may match copyrighted audio.')
      expect(result.text).not.toContain(LINK_NOT_READY)
      expect(result.item).toMatchObject({ id: JOB_ID, status: 'failed' })
    })

    it('a cancelled video says it was cancelled, and a row with no caption plan writes nothing', async () => {
      const chain = failedRow('cancelled')
      const result = await getVideoJobLink(PUBLISHER_ID, JOB_ID)
      expect(result.text).toContain('This video was cancelled. No file was made')
      expect(result.item).toMatchObject({ status: 'cancelled' })
      expect(chain.update).not.toHaveBeenCalled()
    })

    it.each(['burning', 'ready', 'failed'])('leaves a %s caption plan alone: only a pending one is closed', async (status) => {
      // The write is conditional on status = pending; this fake honours that filter like the database would.
      const chain = failedRow('failed', { adCaptions: { status, beats: [] } })
      const filters: Array<[string, string, unknown]> = []
      chain.filter = vi.fn((column: string, op: string, value: unknown) => { filters.push([column, op, value]); return chain })
      await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
      expect(chain.update).not.toHaveBeenCalled()
      expect(filters).toEqual([])
    })

    it('a pending close is written only where the plan is still pending', async () => {
      const chain = failedRow('failed', pendingCaptions)
      const filters: Array<[string, string, unknown]> = []
      chain.filter = vi.fn((column: string, op: string, value: unknown) => { filters.push([column, op, value]); return chain })
      await getGenerationLink(PUBLISHER_ID, { kind: 'video', id: JOB_ID })
      expect(filters).toContainEqual(['options->adCaptions->>status', 'eq', 'pending'])
    })

    it('maps provider refusals to plain reasons and never echoes unknown text', () => {
      expect(failedVideoReason(COPYRIGHT)).toMatch(/copyrighted audio/)
      expect(failedVideoReason('OutputImageSensitiveContentDetected.PolicyViolation')).toMatch(/content rules/)
      expect(failedVideoReason('request timed out after 600s')).toMatch(/took too long/)
      expect(failedVideoReason('retry policy exhausted')).toBe('the video provider could not make it')
      expect(failedVideoReason('ECONNRESET at 10.2.3.4')).toBe('the video provider could not make it')
      expect(failedVideoReason(null)).toBe('the video provider could not make it')
      const unknown = 'secret-internal-trace-42'
      expect(failedVideoText('failed', unknown)).not.toContain(unknown)
    })
  })

  it('returns not ready when the video job has no url', async () => {
    installClient({
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'pending',
          publisher_id: PUBLISHER_ID,
          video_url: null,
          created_at: '2026-09-20T12:00:00Z',
          completed_at: null,
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })
    await expect(getVideoJobLink(PUBLISHER_ID, JOB_ID)).resolves.toEqual({
      text: LINK_NOT_READY,
      item: {
        id: JOB_ID,
        type: 'video',
        status: 'pending',
        title: 'Video',
      },
    })
  })

  it('throws when the generation lookup fails', async () => {
    installClient({
      ai_image_generations: makeChain({ data: null, error: { message: 'db down' } }),
    })
    await expect(getGenerationLink(PUBLISHER_ID, { kind: 'image', id: JOB_ID })).rejects.toBeInstanceOf(
      MediaLinkUnavailable,
    )
  })
})

describe('POST /api/mcp', () => {
  async function post(headers: Record<string, string>, body: unknown) {
    return POST(new Request('http://localhost:3000/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(body),
    }))
  }

  function toolCall(name: string, args: Record<string, unknown>) {
    return {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }
  }

  async function rpcPayload(res: Response) {
    const raw = await res.text()
    const dataLines = raw
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .filter((line) => line && line !== '[DONE]')
    const jsonLine = dataLines.at(-1) ?? raw
    return JSON.parse(jsonLine) as {
      result?: {
        content?: { type?: string; text?: string; data?: string; mimeType?: string }[]
        isError?: boolean
        structuredContent?: unknown
        _meta?: {
          ui?: { resourceUri?: string }
          'a47/item'?: { id?: string; type?: string; status?: string; src?: string; poster?: string }
        }
        tools?: {
          name: string
          description?: string
          _meta?: { ui?: { visibility?: string[] } }
        }[]
      }
      error?: { message?: string }
    }
  }

  async function toolText(res: Response) {
    const payload = await rpcPayload(res)
    return payload.result?.content?.map((part) => part.text).filter(Boolean).join('\n') ?? ''
  }

  async function toolContent(res: Response) {
    return (await rpcPayload(res)).result
  }

  it('returns 401 for a missing bearer', async () => {
    const res = await post({}, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(res.status).toBe(401)
    const challenge = res.headers.get('www-authenticate') ?? ''
    expect(challenge).toContain('resource_metadata')
    expect(challenge).toContain('scope="media:read media:write"')
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for the machine token', async () => {
    process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
    const res = await post(
      { Authorization: `Bearer ${VALID_TOKEN}` },
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    )
    expect(res.status).toBe(401)
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('ignores X-Actor-Id and a publisher id in the tool arguments', async () => {
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: OTHER_PUBLISHER,
          image_url: 'https://cdn.example/secret.png',
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })

    const res = await post(
      {
        Authorization: `Bearer ${RAW_KEY}`,
        'X-Actor-Id': OTHER_PUBLISHER,
      },
      toolCall('get_generation_link', { kind: 'image', id: JOB_ID, publisher_id: OTHER_PUBLISHER }),
    )
    expect(res.status).toBe(200)
    await expect(toolText(res)).resolves.toBe(LINK_NOT_FOUND)
  })

  it('returns a server error instead of not found when the library read fails', async () => {
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({ data: null, error: { message: 'db down' } }),
    })
    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      toolCall('get_generation_link', { kind: 'image', id: JOB_ID }),
    )
    expect(res.status).toBe(200)
    const body = await toolContent(res)
    expect(body?.isError).toBe(true)
    expect(body?.content?.[0]?.text).toBe(LINK_SERVER_ERROR)
    expect(body?.content?.[0]?.text).not.toBe(LINK_NOT_FOUND)
  })

  it('returns the owner link from the key even when a header names someone else', async () => {
    installClient({
      api_keys: keyRow(),
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })

    const res = await post(
      {
        Authorization: `Bearer ${RAW_KEY}`,
        'X-Actor-Id': OTHER_PUBLISHER,
      },
      toolCall('get_video_job_link', { id: JOB_ID }),
    )
    expect(res.status).toBe(200)
    await expect(toolText(res)).resolves.toBe(`Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}`)
  })

  it('includes an MCP image poster block on get_video_job_link when a first frame exists', async () => {
    const poster = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(poster, { status: 200, headers: { 'content-type': 'image/png' } }),
    )
    installClient({
      api_keys: keyRow(),
      ai_video_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          video_url: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
          options: { firstFrameUrl: 'https://proj.supabase.co/owned/frame.png' },
          created_at: '2026-09-20T12:00:00Z',
          completed_at: '2026-09-20T12:05:00Z',
          error_message: null,
          model: 'seedance',
          provider: 'byteplus',
        },
        error: null,
      }),
    })

    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      toolCall('get_video_job_link', { id: JOB_ID }),
    )
    expect(res.status).toBe(200)
    const result = await toolContent(res)
    expect(result?.structuredContent).toBeUndefined()
    expect(result?.content).toEqual([
      { type: 'text', text: `Video ready\nhttps://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4\nid: ${JOB_ID}` },
      { type: 'image', data: poster.toString('base64'), mimeType: 'image/png' },
    ])
    expect(result?._meta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect(result?._meta?.['a47/item']?.src).toBe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222.mp4',
    )
    expect(result?._meta?.['a47/item']?.poster).toBe('https://proj.supabase.co/owned/frame.png')
    expect(JSON.stringify(result?._meta)).not.toContain('cdn.example')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://proj.supabase.co/owned/frame.png',
      expect.objectContaining({ redirect: 'manual' }),
    )
    fetchMock.mockRestore()
  })

  it('accepts an OAuth token whose client id is not the publisher', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    const { token } = await signAccessToken({
      publisherId: PUBLISHER_ID,
      clientId: 'oauth-client-not-the-publisher',
      scopes: ['media:read'],
      issuer: 'http://localhost:3000',
      audience: 'http://localhost:3000/api/mcp',
    })
    const res = await post(
      {
        Authorization: `Bearer ${token}`,
        host: 'localhost:3000',
        'x-forwarded-proto': 'http',
      },
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    )
    expect(res.status).toBe(200)
    const tools = (await rpcPayload(res)).result?.tools ?? []
    expect(tools.map((tool) => tool.name)).toContain('list_library_links')
    expect(tools.map((tool) => tool.name)).not.toContain('research_ad')
  })

  it('returns insufficient_scope when a read-only OAuth token calls a spend tool', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    const { token } = await signAccessToken({
      publisherId: PUBLISHER_ID,
      clientId: 'oauth-client-not-the-publisher',
      scopes: ['media:read'],
      issuer: 'http://localhost:3000',
      audience: 'http://localhost:3000/api/mcp',
    })
    for (const name of ['start_image', 'start_video', 'start_speech', 'start_sound_scene', 'make_ad', 'check_ad', 'resize_ad'] as const) {
      const res = await post(
        {
          Authorization: `Bearer ${token}`,
          host: 'localhost:3000',
          'x-forwarded-proto': 'http',
        },
        toolCall(name, { prompt: 'a red square' }),
      )
      expect(res.status).toBe(403)
      const challenge = res.headers.get('www-authenticate') ?? ''
      expect(challenge).toContain('error="insufficient_scope"')
      expect(challenge).toContain('scope="media:read media:write"')
      expect(challenge).toContain('resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/api/mcp"')
      expect(createServiceClient).not.toHaveBeenCalled()
    }
  })

  it('does not step up a read-only token on a lookup', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    const { token } = await signAccessToken({
      publisherId: PUBLISHER_ID,
      clientId: 'oauth-client-not-the-publisher',
      scopes: ['media:read'],
      issuer: 'http://localhost:3000',
      audience: 'http://localhost:3000/api/mcp',
    })
    const res = await post(
      {
        Authorization: `Bearer ${token}`,
        host: 'localhost:3000',
        'x-forwarded-proto': 'http',
      },
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('www-authenticate')).toBeNull()
  })

  it('lets a write OAuth token past the scope step-up', async () => {
    process.env.MCP_OAUTH_SIGNING_SECRET = 'mcp-oauth-test-secret-mcp-oauth-test-secret'
    vi.mocked(createServiceClient).mockRejectedValue(new Error('no db'))
    const { token } = await signAccessToken({
      publisherId: PUBLISHER_ID,
      clientId: 'oauth-client-not-the-publisher',
      scopes: ['media:read', 'media:write'],
      issuer: 'http://localhost:3000',
      audience: 'http://localhost:3000/api/mcp',
    })
    const res = await post(
      {
        Authorization: `Bearer ${token}`,
        host: 'localhost:3000',
        'x-forwarded-proto': 'http',
      },
      toolCall('start_image', { prompt: 'a red square', model: 'seedream', shape: 'Square', quality: 'Low', count: 1 }),
    )
    expect(res.status).not.toBe(403)
    expect(res.headers.get('www-authenticate') ?? '').not.toContain('insufficient_scope')
  })

  it('shows the model the same tools as MCP_PUBLIC_TOOLS (hosts hide visibility app)', async () => {
    installClient({ api_keys: keyRow() })
    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    )
    expect(res.status).toBe(200)
    const tools = (await rpcPayload(res)).result?.tools ?? []
    // Hosts should treat a tool as model-visible when _meta.ui.visibility is missing
    // or includes "model". visibility: ["app"] is for the gallery and item views only.
    const modelTools = tools.filter((tool) => {
      const visibility = tool._meta?.ui?.visibility
      if (!Array.isArray(visibility) || visibility.length === 0) return true
      return visibility.includes('model')
    })
    expect(modelTools.map((tool) => tool.name).sort()).toEqual(
      [...MCP_PUBLIC_TOOLS].map((tool) => tool.name).sort(),
    )
    // #1903 removed MCP_REPLY_GUIDE on purpose from start_video, save_chat_photo and
    // latest_chat_photo. The new copy says "Do not show an id" (latest_chat_photo
    // says "Do not show the token or an id").
    const replyGuideDropped = new Set(['start_video', 'save_chat_photo', 'latest_chat_photo', 'pick_reference'])
    for (const tool of modelTools) {
      if (replyGuideDropped.has(tool.name)) {
        expect(tool.description).toContain(
          tool.name === 'latest_chat_photo' ? 'Do not show the token or an id' : 'Do not show an id',
        )
        continue
      }
      if (tool.name === 'start_image') {
        expect(tool.description).toContain('Do not show an id')
        expect(tool.description).not.toContain('Put the id on the next line')
        expect(tool.description).toContain('Lead with one plain sentence')
        continue
      }
      expect(tool.description).toContain(MCP_REPLY_GUIDE)
    }
  })

  it('lists ready files through list_library_links', async () => {
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: [{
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
        }],
        error: null,
      } as Resolved),
      ai_video_generations: makeChain({ data: [], error: null }),
      ai_voice_generations: makeChain({ data: [], error: null }),
    })

    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      toolCall('list_library_links', { type: 'image', limit: 3 }),
    )
    expect(res.status).toBe(200)
    const listed = await toolContent(res)
    expect(listed?.content?.[0]?.text).toBe(
      `Ready files: 1\n\nImage\nhttps://example.com/image.png\nid: ${IMAGE_ID}`,
    )
    expect(listed?.structuredContent).toBeUndefined()
    expect(listed?._meta).toBeUndefined()
  })

  it('returns an MCP image content block for a ready owned image', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))
    installClient({
      api_keys: keyRow(),
      ai_image_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://proj.supabase.co/owned/image.png',
          created_at: '2026-09-23T05:00:00.000Z',
          error_message: null,
        },
        error: null,
      }),
    })

    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      toolCall('get_generation_link', { kind: 'image', id: JOB_ID }),
    )
    expect(res.status).toBe(200)
    const result = await toolContent(res)
    expect(result?.structuredContent).toBeUndefined()
    expect(result?.content).toEqual([
      {
        type: 'text',
        text: `Image ready\nhttps://proj.supabase.co/owned/image.png\nid: ${JOB_ID}`,
      },
      {
        type: 'image',
        data: png.toString('base64'),
        mimeType: 'image/png',
      },
    ])
    expect(result?._meta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect(result?._meta?.['a47/item']).toMatchObject({
      id: JOB_ID,
      type: 'image',
      status: 'ready',
      src: 'https://proj.supabase.co/owned/image.png',
    })
    expect(JSON.stringify(result).length).toBeLessThan(1_000_000)
  })

  it('returns an MCP audio content block for a ready owned voice', async () => {
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(mp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    })))
    installClient({
      api_keys: keyRow(),
      ai_voice_generations: makeChain({
        data: {
          id: JOB_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          audio_url: 'https://proj.supabase.co/owned/voice.mp3',
          storage_path: null,
          created_at: '2026-09-23T05:00:00.000Z',
          completed_at: null,
          error_message: null,
        },
        error: null,
      }),
    })

    const res = await post(
      { Authorization: `Bearer ${RAW_KEY}` },
      toolCall('get_generation_link', { kind: 'voice', id: JOB_ID }),
    )
    expect(res.status).toBe(200)
    const result = await toolContent(res)
    expect(result?.structuredContent).toBeUndefined()
    expect(result?.content).toEqual([
      {
        type: 'text',
        text: `Voice ready\nhttps://proj.supabase.co/owned/voice.mp3\nid: ${JOB_ID}`,
      },
      {
        type: 'audio',
        data: mp3.toString('base64'),
        mimeType: 'audio/mpeg',
      },
    ])
    expect(result?._meta?.ui?.resourceUri).toBe(MEDIA_ITEM_URI)
    expect(result?._meta?.['a47/item']).toMatchObject({
      id: JOB_ID,
      type: 'voice',
      status: 'ready',
      src: 'https://proj.supabase.co/owned/voice.mp3',
    })
  })
})

describe('library check link', () => {
  it('uses the host the request arrived on', () => {
    expect(libraryCheckUrl(new Headers({ host: 'localhost:3000' }), JOB_ID)).toBe(
      `http://localhost:3000/dashboard/library?item=${JOB_ID}`,
    )
    expect(libraryCheckUrl(new Headers({
      host: 'stg.a47media.com',
      'x-forwarded-proto': 'https',
    }), JOB_ID)).toBe(`https://stg.a47media.com/dashboard/library?item=${JOB_ID}`)
    expect(libraryCheckUrl(new Headers({ host: 'localhost:3000' }), 'not-an-id')).toBeNull()
  })
})

describe('agent skill', () => {
  it('repeats the reply guide the tools send', () => {
    const router = readFileSync('.claude/skills/a47/SKILL.md', 'utf8')
    const media = readFileSync('.claude/skills/a47/media-links.md', 'utf8')
    expect(router).toContain('name: a47')
    expect(router).toContain('media-links.md')
    expect(router).toContain('a47-ecosystem')
    for (const line of MCP_REPLY_GUIDE.split(/(?<=[.:]) /)) {
      expect(media).toContain(line)
    }
    expect(media).toContain('docs/runbooks/mcp-media-links.md')
    expect(media).toContain('list_library_links')
  })
})
