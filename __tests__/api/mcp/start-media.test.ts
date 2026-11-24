/**
 * @vitest-environment node
 */
import { NextResponse } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { CANNOT_SPEND, getSoundSceneLink, RECONNECT_FOR_WRITE, startImage, startSoundScene, startVideo } from '@/lib/mcp/start-media'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'
import { formatUsageDollars, imageUsageCents, soundSceneCents, videoUsageCents } from '@/lib/usage/prices'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'

vi.mock('@/app/api/v1/ai-images/route', () => ({
  runPublisherImagePost: vi.fn(),
}))
vi.mock('@/app/api/v1/ai-videos/route', () => ({
  runPublisherVideoPost: vi.fn(),
}))
vi.mock('@/app/api/audio-scenes/route', () => ({
  runPublisherAudioScenePost: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/ai/audio-scene-api', () => ({
  publicAudioScene: vi.fn(async (_client, _publisherId, row: { id: string; status: string }) => ({
    id: row.id,
    status: row.status,
    outputUrl: row.status === 'completed' ? 'https://proj.supabase.co/owned/scene.mp3' : null,
    errorMessage: row.status === 'failed' ? 'The sound scene failed.' : null,
  })),
}))
vi.mock('@/lib/ai/ai-image-auto-plan', () => ({
  deterministicAutoImagePlan: vi.fn(() => ({
    model: 'gpt-image-2.5-sunburst',
    aspectRatio: '16:9',
    quality: 'medium',
  })),
}))

import { runPublisherAudioScenePost } from '@/app/api/audio-scenes/route'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'

const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const SCENE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  process.env.STUDIO_SIGNED_PLAYBACK = '0'
  vi.stubGlobal('fetch', vi.fn(async () => new Response(TINY_PNG, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  })))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('start media', () => {
  it('reports the usage held for the image and returns the finished link', async () => {
    vi.mocked(runPublisherImagePost).mockResolvedValue(NextResponse.json({
      images: [{ id: IMAGE_ID, status: 'completed', image_url: 'https://proj.supabase.co/owned/image.png' }],
    }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => makeChain({
        data: {
          id: IMAGE_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://proj.supabase.co/owned/image.png',
          created_at: '2026-09-30T00:00:00Z',
          error_message: null,
        },
        error: null,
      }),
    } as never)

    const result = await startImage(PUBLISHER_ID, 'a red paper boat')
    expect(result).toEqual({
      text: `Started. This used up to ${formatUsageDollars(imageUsageCents(DEFAULT_GPT_IMAGE_MODEL, 'medium'))} of usage; what it did not use comes back.\nImage ready\nhttps://proj.supabase.co/owned/image.png\nid: ${IMAGE_ID}`,
      image: {
        data: TINY_PNG.toString('base64'),
        mimeType: 'image/png',
      },
      item: {
        id: IMAGE_ID,
        type: 'image',
        status: 'ready',
        title: 'Image',
        src: 'https://proj.supabase.co/owned/image.png',
      },
      // ENG-2202: every picture row the start made, for filing under a brand (never sent to the host).
      startedIds: [IMAGE_ID],
    })
    expect(runPublisherImagePost).toHaveBeenCalledWith(
      expect.anything(),
      PUBLISHER_ID,
    )
  })

  it('passes the chosen shape, model, and quality', async () => {
    vi.mocked(runPublisherImagePost).mockResolvedValue(NextResponse.json({
      images: [{ id: IMAGE_ID, status: 'completed', image_url: 'https://proj.supabase.co/owned/image.png' }],
    }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => makeChain({
        data: {
          id: IMAGE_ID,
          status: 'completed',
          publisher_id: PUBLISHER_ID,
          image_url: 'https://proj.supabase.co/owned/image.png',
          created_at: '2026-09-30T00:00:00Z',
          error_message: null,
        },
        error: null,
      }),
    } as never)

    // ENG-1138 — an assistant that still asks for retired GPT Image 2 gets GPT Image 2.5 Flare.
    await startImage(PUBLISHER_ID, {
      prompt: 'a red paper boat',
      model: 'gpt-image-2',
      shape: '16:9',
      quality: 'high',
      count: 1,
    })
    const request = vi.mocked(runPublisherImagePost).mock.calls[0][0] as NextRequest
    await expect(request.json()).resolves.toMatchObject({
      model: 'gpt-image-2.5-flare',
      gpt_size: '16:9',
      quality: 'high',
      count: 1,
    })
    expect(deterministicAutoImagePlan).not.toHaveBeenCalled()
  })

  it('accepts advertised shape and quality labels and plans Auto or a missing field', async () => {
    vi.mocked(runPublisherImagePost).mockResolvedValue(NextResponse.json({
      images: [{ id: IMAGE_ID, status: 'completed', image_url: 'https://proj.supabase.co/owned/image.png' }],
    }))

    const rejected = await startImage(PUBLISHER_ID, { prompt: 'a red paper boat', shape: 'Triangle' })
    expect(rejected.text).toMatch(/Shape must be Square/)
    expect(runPublisherImagePost).not.toHaveBeenCalled()

    await startImage(PUBLISHER_ID, {
      prompt: 'a red paper boat',
      model: 'gpt-image-2.5-flare',
      shape: 'SQUARE (1:1)',
      quality: 'High',
    })
    const labeled = vi.mocked(runPublisherImagePost).mock.calls[0][0] as NextRequest
    await expect(labeled.json()).resolves.toMatchObject({
      model: 'gpt-image-2.5-flare',
      gpt_size: '1:1',
      quality: 'high',
    })
    expect(deterministicAutoImagePlan).not.toHaveBeenCalled()

    await startImage(PUBLISHER_ID, {
      prompt: 'a red paper boat',
      shape: 'Portrait',
      quality: 'Auto',
    })
    const planned = vi.mocked(runPublisherImagePost).mock.calls[1][0] as NextRequest
    await expect(planned.json()).resolves.toMatchObject({
      model: 'gpt-image-2.5-flare',
      gpt_size: '9:16',
      quality: 'medium',
    })

    await startImage(PUBLISHER_ID, {
      prompt: 'a red paper boat',
      model: 'gpt-image-2.5-flare',
      shape: 'Auto',
      quality: 'High',
    })
    const shapeAuto = vi.mocked(runPublisherImagePost).mock.calls[2][0] as NextRequest
    await expect(shapeAuto.json()).resolves.toMatchObject({
      model: 'gpt-image-2.5-flare',
      gpt_size: '16:9',
      quality: 'high',
    })

    await startImage(PUBLISHER_ID, 'a red paper boat')
    const omitted = vi.mocked(runPublisherImagePost).mock.calls[3][0] as NextRequest
    await expect(omitted.json()).resolves.toMatchObject({
      model: 'gpt-image-2.5-flare',
      gpt_size: '16:9',
      quality: 'medium',
    })
    expect(deterministicAutoImagePlan).toHaveBeenCalledTimes(3)
  })

  it('returns the video id and a Check link', async () => {
    vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
      { ids: [VIDEO_ID], status: 'pending' },
      { status: 202 },
    ))
    const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
    expect(result.text).toContain(`Video started. This used ${formatUsageDollars(videoUsageCents({ model: 'kling-3-0', durationSec: 3, resolution: '720p', generateAudio: false }))} of usage.`)
    expect(result.text).toContain(`id: ${VIDEO_ID}`)
    expect(result.text).toContain('The card shows it when it is ready.')
    expect(result.text).toContain(`Check:`)
    expect(result.text).toContain(`/dashboard/library?item=${VIDEO_ID}`)
    expect(result.item).toEqual({
      id: VIDEO_ID,
      type: 'video',
      status: 'processing',
      title: 'a red paper boat',
    })
  })

  it('asks for an A47-paid start only from its own server argument, never from tool input (ENG-2321)', async () => {
    vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json({ ids: [VIDEO_ID], status: 'pending' }, { status: 202 }))
    vi.mocked(runPublisherVideoPost).mockClear()
    await startVideo(PUBLISHER_ID, { prompt: 'a red paper boat', a47Pays: true, extra: { a47Pays: true } } as never)
    await startVideo(PUBLISHER_ID, 'a red paper boat', { a47Pays: true })
    const [fromInput, fromServer] = vi.mocked(runPublisherVideoPost).mock.calls
    expect(fromInput[2]).toBeUndefined()
    expect(await (fromInput[0] as NextRequest).json()).not.toHaveProperty('a47Pays')
    expect(fromServer[2]).toEqual({ a47Pays: true })
    // The same request either way: only the server argument differs.
    expect(JSON.stringify(await (fromServer[0] as NextRequest).json())).not.toContain('a47')
  })

  it('starts a sound scene and returns its id', async () => {
    vi.mocked(runPublisherAudioScenePost).mockImplementation(async () => NextResponse.json(
      { generation: { id: SCENE_ID } },
      { status: 202 },
    ))
    const result = await startSoundScene(PUBLISHER_ID, 'rain on a tin roof')
    expect(result.text).toContain(`Sound scene started. This used ${formatUsageDollars(soundSceneCents(5))} of usage.`)
    expect(result.text).toContain('id: ')
    expect(result.text).not.toContain('http')
    expect(result.item).toEqual({
      id: SCENE_ID,
      type: 'voice',
      status: 'processing',
      title: 'rain on a tin roof',
    })
  })

  describe('ENG-1983 replays never say "This used"', () => {
    const KEY = 'retry-key-0001'

    function claimedKey(generations: Array<{ id: string; status: string }> | null) {
      vi.mocked(createServiceClient).mockResolvedValue({
        from: (table: string) => table === 'media_generation_requests'
          ? makeChain({ data: generations ? { id: 'request-1' } : null, error: null })
          : makeChain({ data: generations ?? [], error: null }),
      } as never)
    }

    it('says a replayed failed video failed, with no new charge and no second submit', async () => {
      claimedKey([{ id: VIDEO_ID, status: 'failed' }])
      const result = await startVideo(PUBLISHER_ID, { prompt: 'a red paper boat', idempotencyKey: KEY })
      expect(result.text).toContain('This video failed. No new charge.')
      expect(result.text).toContain(`id: ${VIDEO_ID}`)
      expect(result.text).toContain(`Check: /dashboard/library?item=${VIDEO_ID}`)
      expect(result.text).not.toContain('This used')
      expect(result.error).toBe(true)
      expect(result.item).toMatchObject({ id: VIDEO_ID, status: 'failed' })
      expect(runPublisherVideoPost).not.toHaveBeenCalled()
    })

    it('says a replayed running video already started, with no new charge', async () => {
      claimedKey([{ id: VIDEO_ID, status: 'processing' }])
      const result = await startVideo(PUBLISHER_ID, { prompt: 'a red paper boat', idempotencyKey: KEY })
      expect(result.text).toContain('This video already started. No new charge. The card shows it when it is ready.')
      expect(result.text).toContain(`id: ${VIDEO_ID}`)
      expect(result.text).toContain(`Check: /dashboard/library?item=${VIDEO_ID}`)
      expect(result.error).toBeUndefined()
      expect(result.item).toMatchObject({ id: VIDEO_ID, status: 'processing' })
      expect(runPublisherVideoPost).not.toHaveBeenCalled()
    })

    it('treats a key still being claimed as a replay of what the route returns', async () => {
      claimedKey([])
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { ids: [VIDEO_ID], status: 'pending' },
        { status: 202 },
      ))
      const result = await startVideo(PUBLISHER_ID, { prompt: 'a red paper boat', idempotencyKey: KEY })
      expect(runPublisherVideoPost).toHaveBeenCalledTimes(1)
      expect(result.text).toContain('This video already started. No new charge.')
      expect(result.text).toContain(`id: ${VIDEO_ID}`)
      expect(result.text).toContain(`Check: /dashboard/library?item=${VIDEO_ID}`)
      expect(result.text).not.toContain('This used')
    })

    it('still reports the charge for a first start with a new key', async () => {
      claimedKey(null)
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { ids: [VIDEO_ID], status: 'pending' },
        { status: 202 },
      ))
      const result = await startVideo(PUBLISHER_ID, { prompt: 'a red paper boat', idempotencyKey: KEY })
      expect(result.text).toContain('Video started. This used')
    })

    it('ENG-2097: a start refused for lack of usage says so plainly, never the bare database text', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { error: 'Insufficient credits' },
        { status: 402 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result.error).toBe(true)
      expect(result.text).toMatch(/^Not enough usage to start this\. It needs \$\d+\.\d{2}/)
      expect(result.text).toContain('Nothing was charged.')
      expect(result.text).toContain('Settings → Usage')
      expect(result.text).not.toMatch(/insufficient credits/i)
    })

    it('ENG-2097: uses the amount the route refused on when it sends one', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { error: 'Insufficient credits', required: 1234 },
        { status: 402 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result.text).toMatch(/^Not enough usage to start this\. It needs \$12\.34/)
    })

    it('keeps any other route refusal as the route worded it', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { error: 'That prompt is too long.' },
        { status: 400 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result).toMatchObject({ text: 'That prompt is too long.', error: true })
    })

    it('ENG-2243: marks a refusal by the videos-at-once limit, keeping the route\'s words', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { error: 'You already have 2 videos generating. Please wait for one to finish.', code: 'VIDEO_ACTIVE_CAP' },
        { status: 429 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result).toEqual({
        text: 'You already have 2 videos generating. Please wait for one to finish.',
        error: true,
        videoLimit: true,
      })
    })

    it('ENG-2243: the hourly limit is not the videos-at-once limit', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { error: "You've hit the hourly limit (50 videos). Please wait before generating more." },
        { status: 429 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result.videoLimit).toBeUndefined()
    })

    it('does not report a charge for a fresh start the route already failed', async () => {
      vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
        { ids: [VIDEO_ID], status: 'failed' },
        { status: 202 },
      ))
      const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
      expect(result.text).toContain('The video did not start.')
      expect(result.text).toContain(`id: ${VIDEO_ID}`)
      expect(result.text).toContain(`Check: /dashboard/library?item=${VIDEO_ID}`)
      expect(result.error).toBe(true)
    })

    it('charges a sound scene once when it is retried with the same key', async () => {
      const charged = new Set<string>()
      const ids: string[] = []
      vi.mocked(runPublisherAudioScenePost).mockImplementation(async (request) => {
        const { generationId } = await request.json() as { generationId: string }
        ids.push(generationId)
        if (charged.has(generationId)) {
          return NextResponse.json({ generation: { id: generationId, status: 'processing' }, replayed: true })
        }
        charged.add(generationId)
        return NextResponse.json({ generation: { id: generationId, status: 'queued' } }, { status: 202 })
      })
      const first = await startSoundScene(PUBLISHER_ID, 'rain on a tin roof', KEY)
      const retry = await startSoundScene(PUBLISHER_ID, 'rain on a tin roof', KEY)
      expect(ids[0]).toBe(ids[1])
      expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(charged.size).toBe(1)
      expect(first.text).toContain('Sound scene started. This used')
      expect(retry.text).toContain('This sound scene already started. No new charge.')
      expect(retry.text).not.toContain('This used')

      await startSoundScene(PUBLISHER_ID, 'rain on a tin roof', 'another-key-01')
      await startSoundScene(PUBLISHER_ID, 'rain on a tin roof')
      expect(new Set(ids).size).toBe(3)
    })

    it('scopes the sound scene id to the account', async () => {
      const { soundSceneIdFor } = await import('@/lib/mcp/start-media')
      expect(soundSceneIdFor(PUBLISHER_ID, KEY)).toBe(soundSceneIdFor(PUBLISHER_ID, KEY))
      expect(soundSceneIdFor(PUBLISHER_ID, KEY)).not.toBe(soundSceneIdFor('someone-else', KEY))
    })

    it('treats a fresh 200 as a new charge, not a replay', async () => {
      vi.mocked(runPublisherAudioScenePost).mockResolvedValue(NextResponse.json(
        { generation: { id: SCENE_ID, status: 'completed' } },
        { status: 200 },
      ))
      const result = await startSoundScene(PUBLISHER_ID, 'rain on a tin roof', KEY)
      expect(result.text).toContain('Sound scene started. This used')
      expect(result.text).not.toContain('No new charge')
    })

    it('says a replayed failed sound scene failed', async () => {
      vi.mocked(runPublisherAudioScenePost).mockResolvedValue(NextResponse.json(
        { generation: { id: SCENE_ID, status: 'failed' }, replayed: true },
      ))
      const result = await startSoundScene(PUBLISHER_ID, 'rain on a tin roof', KEY)
      expect(result.text).toContain('This sound scene failed. No new charge.')
      expect(result.error).toBe(true)
    })
  })

  it('returns a ready sound scene link with an MCP audio block for the owner', async () => {
    const mp3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(mp3, {
      status: 200,
      headers: { 'content-type': 'audio/mpeg' },
    })))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => makeChain({
        data: { id: SCENE_ID, publisher_id: PUBLISHER_ID, status: 'completed' },
        error: null,
      }),
    } as never)
    await expect(getSoundSceneLink(PUBLISHER_ID, SCENE_ID)).resolves.toEqual({
      text: `Sound scene ready\nhttps://proj.supabase.co/owned/scene.mp3\nid: ${SCENE_ID}`,
      audio: {
        data: mp3.toString('base64'),
        mimeType: 'audio/mpeg',
      },
      item: {
        id: SCENE_ID,
        type: 'voice',
        status: 'completed',
        title: 'Sound scene',
        src: 'https://proj.supabase.co/owned/scene.mp3',
      },
    })
  })

  it('returns not found for another publisher sound scene without fetching bytes', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => makeChain({
        data: { id: SCENE_ID, publisher_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', status: 'completed' },
        error: null,
      }),
    } as never)
    await expect(getSoundSceneLink(PUBLISHER_ID, SCENE_ID)).resolves.toEqual({
      text: 'Not found. This account has no item with that id.',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('keeps text only when the sound scene body is over the preview budget', async () => {
    const { MCP_AUDIO_PREVIEW_MAX_BYTES, MCP_AUDIO_PREVIEW_TOO_LARGE } = await import('@/lib/mcp/audio-preview')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0xff, 0xfb]), {
      status: 200,
      headers: {
        'content-type': 'audio/mpeg',
        'content-length': String(MCP_AUDIO_PREVIEW_MAX_BYTES + 1),
      },
    })))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => makeChain({
        data: { id: SCENE_ID, publisher_id: PUBLISHER_ID, status: 'completed' },
        error: null,
      }),
    } as never)
    await expect(getSoundSceneLink(PUBLISHER_ID, SCENE_ID)).resolves.toEqual({
      text: `Sound scene ready\nhttps://proj.supabase.co/owned/scene.mp3\nid: ${SCENE_ID}\n${MCP_AUDIO_PREVIEW_TOO_LARGE}`,
      item: {
        id: SCENE_ID,
        type: 'voice',
        status: 'completed',
        title: 'Sound scene',
        src: 'https://proj.supabase.co/owned/scene.mp3',
      },
    })
  })
})

describe('spend scope', () => {
  it('keeps the cannot-spend sentence stable', () => {
    expect(CANNOT_SPEND).toMatch(/cannot spend usage/)
    expect(RECONNECT_FOR_WRITE).toMatch(/Reconnect and allow creating media/)
  })
})
