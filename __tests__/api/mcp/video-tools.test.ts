/**
 * @vitest-environment node
 */
import { NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPublisherVideoPost } from '@/app/api/v1/ai-videos/route'
import {
  AI_VIDEO_MODELS,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelResolutionChoices,
  seedanceReferenceVideoHoldSeconds,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import {
  attachMinimaxH3ExecutionMetadata,
  buildMinimaxH3Input,
  minimaxH3OptionsFromStored,
} from '@/lib/ai/fal-minimax-h3-video'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { coordinateMediaRequestClaim } from '@/lib/ai/media-request-claim'
import { PHOTO_BOTH_FRAMES, PHOTO_BOTH_SOURCES, PHOTO_WAITING, mintChatPhotoToken, saveChatPhotoFromHost } from '@/lib/mcp/chat-photo'
import { REFERENCE_ONE_PICTURE, REFERENCE_OUT_OF_RANGE } from '@/lib/mcp/reference-images'
import { estimateVideoCost, startVideo } from '@/lib/mcp/start-media'
import { MCP_PUBLIC_TOOLS, MCP_VIDEO, MCP_VIDEO_CENTS } from '@/lib/mcp/public-tools'
import {
  listMcpVideoModels,
  MCP_V1_VIDEO_MODEL_IDS,
  validateReferenceRoles,
  type McpVideoStartInput,
} from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote, type McpVideoQuote } from '@/lib/mcp/video-quote'
import { referenceLibraryFrom, resolveMcpVideoReferencesWith, type ReferenceLibrary } from '@/lib/mcp/video-references'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID } from '../v1/test-helpers'

vi.mock('@/app/api/v1/ai-videos/route', () => ({
  runPublisherVideoPost: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/mcp/chat-photo', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mcp/chat-photo')>('@/lib/mcp/chat-photo')
  return { ...actual, saveChatPhotoFromHost: vi.fn() }
})

const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FOREIGN_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const LAST_FRAME_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SUPABASE = 'https://proj.supabase.co'
const noCopyYet = vi.fn(async () => ({ data: false, error: null }))
const serverCopy = vi.fn(async () => ({ data: { path: '' }, error: null }))

function emptyLibrary(copyToUploads: ReferenceLibrary['copyToUploads']): ReferenceLibrary {
  return {
    images: async () => [],
    videos: async () => [],
    audios: async () => [],
    copyToUploads,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  vi.mocked(runPublisherVideoPost).mockResolvedValue(NextResponse.json(
    { ids: [VIDEO_ID], status: 'pending' },
    { status: 202 },
  ))
})

describe('list_video_models', () => {
  it('matches the registry for the v1 models and omits the rest', () => {
    const listed = listMcpVideoModels()
    expect(listed.map((model) => model.id)).toEqual([...MCP_V1_VIDEO_MODEL_IDS])
    expect(listed.some((model) => model.id === 'kling-3-0-motion')).toBe(false)
    for (const model of listed) {
      const registry = AI_VIDEO_MODELS[model.id]
      const bounds = getModelDurationBounds(model.id)
      const audio = getModelAudioDefault(model.id)
      expect(model.label).toBe(registry.label)
      expect(model.promptMax).toBe(registry.maxPromptChars)
      expect(model.durations).toEqual({
        min: bounds.min,
        max: bounds.max,
        default: registry.options.duration.default,
      })
      expect(model.resolutions).toEqual([...getModelResolutionChoices(model.id)])
      // ENG-2453: an image-to-video model has no shape choice; the video takes its first frame's shape.
      const imageToVideo = model.id === 'wan3.0-i2v' || model.id === 'happyhorse-1.1-i2v'
      if (imageToVideo) expect(model.ratios).toEqual([])
      else expect(model.ratios.length).toBeGreaterThan(0)
      if (audio === undefined) expect(model.audio).toEqual({ mode: 'fixed', on: true })
      else expect(model.audio).toEqual({ mode: 'toggle', default: audio })
      const textOnly = model.id === 'gemini-omni-flash' || model.id === 'wan3.0-t2v' || model.id === 'happyhorse-1.1-t2v'
      if (textOnly) expect(model.references).toEqual([])
      else expect(model.references.length).toBeGreaterThan(0)
    }
    expect(listed.map((model) => model.id)).toEqual(expect.arrayContaining([
      'gemini-omni-flash',
      'wan3.0-t2v',
      'happyhorse-1.1-t2v',
      'wan3.0-i2v',
      'happyhorse-1.1-i2v',
      'minimax-h3-max',
    ]))
    for (const hidden of [
      'seedance-2-0',
      'wan3.0-r2v',
      'happyhorse-1.0-t2v',
      'happyhorse-1.0-i2v',
      'happyhorse-1.0-r2v',
      'happyhorse-1.1-r2v',
      'minimax-h3-max-reference',
      'genjutsu-motion-transfer',
      'genjutsu-object-swap',
      'genjutsu-restyle',
      'kling-3-0-motion',
    ]) {
      expect(listed.some((model) => model.id === hidden)).toBe(false)
    }
    expect(listed.find((model) => model.id === 'kling-3-0-turbo')?.references.map((cap) => cap.role)).toEqual(['first_frame'])
    expect(listed.find((model) => model.id === 'kling-3-0-omni')?.references.find((cap) => cap.role === 'reference_image')?.max).toBe(7)
    expect(listed.find((model) => model.id === 'minimax-h3-max')?.references).toEqual([
      { role: 'first_frame', max: 1, media: 'image' },
      { role: 'last_frame', max: 1, media: 'image' },
    ])
    expect(MCP_PUBLIC_TOOLS.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      'list_video_models',
      'estimate_video_cost',
      'start_video',
    ]))
  })
})

describe('estimate and start_video quotes', () => {
  it('keeps a prompt-only start on the historical Kling request and price', async () => {
    const result = await startVideo(PUBLISHER_ID, 'a red paper boat')
    expect(result.error).toBeUndefined()
    expect(result.text).toContain('The card shows it when it is ready.')
    expect(result.text).toContain(`id: ${VIDEO_ID}`)
    expect(result.text).toContain(`/dashboard/library?item=${VIDEO_ID}`)
    const request = vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]
    await expect(request?.json()).resolves.toEqual({
      prompt: 'a red paper boat',
      model: MCP_VIDEO.model,
      options: {
        duration: MCP_VIDEO.seconds,
        resolution: MCP_VIDEO.resolution,
        ratio: '16:9',
        quantity: 1,
        generateAudio: MCP_VIDEO.generateAudio,
      },
    })
    const quote = prepareMcpVideoQuote({ prompt: 'a red paper boat' }, {})
    expect(quote.ok && quote.usageCents).toBe(MCP_VIDEO_CENTS)
    expect(quote.ok && quote.historicalDefault).toBe(true)
    if (!quote.ok) return
    expect(quote.body).toEqual({
      prompt: 'a red paper boat',
      model: MCP_VIDEO.model,
      options: {
        duration: MCP_VIDEO.seconds,
        resolution: MCP_VIDEO.resolution,
        ratio: '16:9',
        quantity: 1,
        generateAudio: MCP_VIDEO.generateAudio,
      },
    })
  })

  it('returns a fresh quote and does not start when confirmedUsageCents is missing or stale', async () => {
    const input: McpVideoStartInput = {
      prompt: 'a red paper boat',
      model: 'seedance-2-5',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      generateAudio: false,
    }
    const quote = prepareMcpVideoQuote(input, {})
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const missing = await startVideo(PUBLISHER_ID, input)
    const stale = await startVideo(PUBLISHER_ID, { ...input, confirmedUsageCents: quote.usageCents + 1 })
    expect(missing.error).toBeUndefined() // ENG-2120
    expect(stale.error).toBeUndefined()
    expect(missing.text).toBe(`This would use ${quote.usageDollars}. Say yes to start it. confirmedUsageCents: ${quote.usageCents}.`)
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
    const estimate = await estimateVideoCost(PUBLISHER_ID, input)
    expect(estimate.error).toBeUndefined()
    expect(estimate.text).toBe(`This would use ${quote.usageDollars}. confirmedUsageCents: ${quote.usageCents}.`)
    expect(quote.usageCents).toBe(calculateSeedance25ReservationCredits(5, 'without-reference-video', 0, '480p'))
  })

  it('sends Kling options and a matching quote to the video route', async () => {
    const input: McpVideoStartInput = {
      prompt: 'a red paper boat',
      model: 'kling-3-0',
      duration: 4,
      ratio: '9:16',
      resolution: '1080p',
      generateAudio: true,
      negativePrompt: 'blur',
    }
    const quote = prepareMcpVideoQuote(input, {})
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const result = await startVideo(PUBLISHER_ID, { ...input, confirmedUsageCents: quote.usageCents })
    expect(result.error).toBeUndefined()
    const request = vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]
    await expect(request?.json()).resolves.toMatchObject({
      model: 'kling-3-0',
      negativePrompt: 'blur',
      options: {
        duration: 4,
        ratio: '9:16',
        resolution: '1080p',
        generateAudio: true,
        quantity: 1,
      },
    })
  })

  it('rejects a bad combination with no start', async () => {
    const result = await estimateVideoCost(PUBLISHER_ID, {
      prompt: 'a red paper boat',
      model: 'seedance-2-5',
      duration: 3,
      resolution: '480p',
    })
    expect(result.error).toBe(true)
    expect(result.text).toMatch(/Duration/)
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })

  it('prices a Seedance reference video on the reference-video hold', () => {
    const clipSeconds = 8
    const input: McpVideoStartInput = {
      prompt: 'continue the clip',
      model: 'seedance-2-5',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      generateAudio: false,
      references: [{ id: VIDEO_ID, role: 'reference_video' }],
    }
    const quoted = prepareMcpVideoQuote(input, {
      references: [{
        type: 'video',
        url: `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/clip.mp4`,
        role: 'reference_video',
        durationSec: clipSeconds,
      }],
    })
    const plain = prepareMcpVideoQuote({
      prompt: input.prompt,
      model: 'seedance-2-5',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      generateAudio: false,
    }, {})
    expect(quoted.ok && plain.ok).toBe(true)
    if (!quoted.ok || !plain.ok) return
    expect(quoted.usageCents).toBeGreaterThan(plain.usageCents)
    expect(quoted.usageCents).toBe(calculateSeedance25ReservationCredits(
      5,
      'with-reference-video',
      seedanceReferenceVideoHoldSeconds('seedance-2-5'),
      '480p',
    ))
  })

  function expectNormalizedPrice(quote: McpVideoQuote, input: McpVideoStartInput) {
    const normalized = normalizeVideoSubmission({
      prompt: input.prompt,
      model: input.model as ModelId,
      options: quote.body.options as Record<string, unknown>,
    }, { pricingMode: 'manual' })
    expect(normalized.ok).toBe(true)
    if (!normalized.ok) return
    expect(quote.usageCents).toBe(normalized.value.totalCost)
  }

  it('rejects Gemini settings the registry does not offer and accepts the locked clip', () => {
    const prompt = 'a red paper boat'
    const duration = prepareMcpVideoQuote({ prompt, model: 'gemini-omni-flash', duration: 5 }, {})
    const ratio = prepareMcpVideoQuote({ prompt, model: 'gemini-omni-flash', ratio: '1:1' }, {})
    const resolution = prepareMcpVideoQuote({ prompt, model: 'gemini-omni-flash', resolution: '1080p' }, {})
    const audioOn = prepareMcpVideoQuote({ prompt, model: 'gemini-omni-flash', generateAudio: true }, {})
    const audioOff = prepareMcpVideoQuote({ prompt, model: 'gemini-omni-flash', generateAudio: false }, {})
    expect(duration).toMatchObject({ ok: false, message: expect.stringMatching(/Duration/) })
    expect(ratio).toMatchObject({ ok: false, message: 'That shape is not available for this model.' })
    expect(resolution).toMatchObject({ ok: false, message: 'That resolution is not available for this model.' })
    expect(audioOn).toEqual({ ok: false, message: 'This model always includes audio.' })
    expect(audioOff).toEqual({ ok: false, message: 'This model always includes audio.' })

    const input: McpVideoStartInput = {
      prompt,
      model: 'gemini-omni-flash',
      duration: 10,
      resolution: '720p',
      ratio: '16:9',
    }
    const quote = prepareMcpVideoQuote(input, {})
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(quote.historicalDefault).toBe(false)
    expect(quote.body.options).toEqual({
      duration: 10,
      resolution: '720p',
      ratio: '16:9',
      quantity: 1,
    })
    expectNormalizedPrice(quote, input)
  })

  it('prices the cheapest Wan, HappyHorse, and MiniMax settings from the registry', () => {
    const prompt = 'a red paper boat'
    const cases: McpVideoStartInput[] = [
      { prompt, model: 'wan3.0-t2v', duration: 2, resolution: '720P' },
      { prompt, model: 'happyhorse-1.1-t2v', duration: 2, resolution: '720P' },
      { prompt, model: 'minimax-h3-max', duration: 2, resolution: '480p' },
    ]
    for (const input of cases) {
      const quote = prepareMcpVideoQuote(input, {})
      expect(quote.ok).toBe(true)
      if (!quote.ok) return
      expect(quote.body.options).toMatchObject({
        duration: input.duration,
        resolution: input.resolution,
        ratio: '16:9',
        quantity: 1,
      })
      expect(quote.body.options).not.toHaveProperty('generateAudio')
      expectNormalizedPrice(quote, input)
    }

    const wanDefault = prepareMcpVideoQuote({ prompt, model: 'wan3.0-t2v' }, {})
    expect(wanDefault.ok).toBe(true)
    if (!wanDefault.ok) return
    expect(wanDefault.body.options).toMatchObject({ duration: 5, resolution: '720P', ratio: '16:9' })
  })

  it('rejects a reference on Gemini or Wan before any lookup', async () => {
    vi.mocked(createServiceClient).mockRejectedValue(new Error('should not read'))
    for (const model of ['gemini-omni-flash', 'wan3.0-t2v'] as const) {
      const result = await estimateVideoCost(PUBLISHER_ID, {
        prompt: 'a red paper boat',
        model,
        references: [{ id: IMAGE_ID, role: 'first_frame' }],
      })
      expect(result.error).toBe(true)
      expect(result.text).toMatch(/does not take a first frame/)
    }
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })

  it('accepts one MiniMax first frame at the catalog layer', () => {
    expect(validateReferenceRoles('minimax-h3-max', [{ role: 'first_frame' }])).toBeNull()
    expect(validateReferenceRoles('minimax-h3-max', [
      { role: 'first_frame' },
      { role: 'first_frame' },
    ])).toMatch(/allows 1/)
  })
})

describe('references by library id', () => {
  it('rejects a foreign id with no fetch and no copy', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    const copyToUploads = vi.fn(async () => true)
    const resolved = await resolveMcpVideoReferencesWith(
      PUBLISHER_ID,
      [{ id: FOREIGN_ID, role: 'first_frame' }],
      'kling-3-0',
      emptyLibrary(copyToUploads),
    )
    expect(resolved).toEqual({ ok: false, message: 'That file is not in this library.' })
    expect(copyToUploads).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => ({
        select: () => ({
          in: () => ({
            eq: async () => ({ data: [], error: null }),
          }),
        }),
      }),
      storage: { from: () => ({ download: vi.fn(), upload: vi.fn(), exists: noCopyYet, copy: serverCopy }) },
    } as never)
    const started = await startVideo(PUBLISHER_ID, {
      prompt: 'use this frame',
      references: [{ id: FOREIGN_ID, role: 'first_frame' }],
    })
    expect(started.error).toBe(true)
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('puts an owned Seedance first frame and Kling Omni images on the provider body', async () => {
    const fetchImpl = vi.fn()
    vi.stubGlobal('fetch', fetchImpl)
    const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }))
    const upload = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: (table: string) => ({
        select: () => ({
          in: () => ({
            eq: async () => ({
              data: table === 'ai_image_generations'
                ? [{ id: IMAGE_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/pic.png`, deleted_at: null }]
                : [],
              error: null,
            }),
          }),
        }),
      }),
      storage: { from: () => ({ download, upload, exists: noCopyYet, copy: serverCopy }) },
    } as never)
    const frame = `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-ref-${IMAGE_ID}.png`
    const seedance = prepareMcpVideoQuote({
      prompt: 'from this frame',
      model: 'seedance-2-5',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      generateAudio: false,
      references: [{ id: IMAGE_ID, role: 'first_frame' }],
    }, {
      references: [{ type: 'image', url: frame, role: 'first_frame' }],
    })
    expect(seedance.ok).toBe(true)
    if (!seedance.ok) return
    const started = await startVideo(PUBLISHER_ID, {
      prompt: 'from this frame',
      model: 'seedance-2-5',
      duration: 5,
      resolution: '480p',
      ratio: '16:9',
      generateAudio: false,
      references: [{ id: IMAGE_ID, role: 'first_frame' }],
      confirmedUsageCents: seedance.usageCents,
    })
    expect(started.error).toBeUndefined()
    const seedanceBody = await vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]?.json()
    expect(seedanceBody.options.references).toEqual([{ type: 'image', url: frame, role: 'first_frame' }])

    const omni = prepareMcpVideoQuote({
      prompt: 'match this picture',
      model: 'kling-3-0-omni',
      duration: 3,
      resolution: '720p',
      ratio: '16:9',
      generateAudio: false,
      references: [{ id: IMAGE_ID, role: 'reference_image' }],
    }, { referenceImageUrls: [frame] })
    expect(omni.ok).toBe(true)
    if (!omni.ok) return
    await startVideo(PUBLISHER_ID, {
      prompt: 'match this picture',
      model: 'kling-3-0-omni',
      duration: 3,
      resolution: '720p',
      ratio: '16:9',
      generateAudio: false,
      references: [{ id: IMAGE_ID, role: 'reference_image' }],
      confirmedUsageCents: omni.usageCents,
    })
    const omniBody = await vi.mocked(runPublisherVideoPost).mock.calls[1]?.[0]?.json()
    expect(omniBody.options.referenceImageUrls).toEqual([frame])
    expect(serverCopy).toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('sends an owned MiniMax first and last frame to the image-to-video job (ENG-1490)', async () => {
    const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }))
    const upload = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: (table: string) => ({
        select: () => ({
          in: () => ({
            eq: async () => ({
              data: table === 'ai_image_generations'
                ? [
                  { id: IMAGE_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/rocket.png`, deleted_at: null },
                  { id: LAST_FRAME_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/landing.png`, deleted_at: null },
                ]
                : [],
              error: null,
            }),
          }),
        }),
      }),
      storage: { from: () => ({ download, upload, exists: noCopyYet, copy: serverCopy }) },
    } as never)
    const uploads = `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads`
    const first = `${uploads}/mcp-ref-${IMAGE_ID}.png`
    const last = `${uploads}/mcp-ref-${LAST_FRAME_ID}.png`
    const input: McpVideoStartInput = {
      prompt: 'the rocket lifts off',
      model: 'minimax-h3-max',
      duration: 2,
      resolution: '480p',
      references: [
        { id: IMAGE_ID, role: 'first_frame' },
        { id: LAST_FRAME_ID, role: 'last_frame' },
      ],
    }
    const estimate = await estimateVideoCost(PUBLISHER_ID, input)
    expect(estimate.error).toBeUndefined()
    const cents = Number(/confirmedUsageCents: (\d+)/.exec(estimate.text)?.[1])
    const started = await startVideo(PUBLISHER_ID, { ...input, confirmedUsageCents: cents })
    expect(started.error).toBeUndefined()

    const body = await vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]?.json()
    expect(body.options.references).toEqual([
      { type: 'image', url: first, role: 'first_frame' },
      { type: 'image', url: last, role: 'last_frame' },
    ])
    const normalized = normalizeVideoSubmission(
      { prompt: body.prompt, model: body.model, options: body.options },
      { pricingMode: 'manual' },
    )
    expect(normalized.ok).toBe(true)
    if (!normalized.ok) return
    const stored = attachMinimaxH3ExecutionMetadata(normalized.value.providerOptions, 'minimax-h3-max')
    expect(stored.falEndpointId).toBe('minimax/h3-max/image-to-video')
    const falInput = buildMinimaxH3Input(
      'minimax/h3-max/image-to-video',
      body.prompt,
      minimaxH3OptionsFromStored(stored),
    )
    expect(falInput.image_url).toBe(first)
    expect(falInput.end_image_url).toBe(last)
  })

  it('refuses a reference the model would drop before any charge (ENG-1490)', () => {
    const frame = `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-ref-${IMAGE_ID}.png`
    const base: McpVideoStartInput = {
      prompt: 'the rocket lifts off',
      model: 'minimax-h3-max',
      duration: 2,
      resolution: '480p',
      references: [{ id: IMAGE_ID, role: 'first_frame' }],
    }
    // The shape that charged on production: MiniMax never reads firstFrameUrl.
    const dropped = prepareMcpVideoQuote(base, { firstFrameUrl: frame })
    expect(dropped.ok).toBe(false)
    if (dropped.ok) return
    expect(dropped.message).toMatch(/cannot use/)

    const gemini = prepareMcpVideoQuote(
      { prompt: 'the rocket lifts off', model: 'gemini-omni-flash' },
      { lastFrameUrl: frame },
    )
    expect(gemini.ok).toBe(false)

    const kept = prepareMcpVideoQuote(base, {
      references: [{ type: 'image', url: frame, role: 'first_frame' }],
    })
    expect(kept.ok).toBe(true)
  })

  it('rejects a last frame on Turbo and too many Omni images before any lookup', async () => {
    vi.mocked(createServiceClient).mockRejectedValue(new Error('should not read'))
    const turbo = await estimateVideoCost(PUBLISHER_ID, {
      prompt: 'end card',
      model: 'kling-3-0-turbo',
      references: [{ id: IMAGE_ID, role: 'last_frame' }],
    })
    const omni = await estimateVideoCost(PUBLISHER_ID, {
      prompt: 'too many',
      model: 'kling-3-0-omni',
      references: Array.from({ length: 8 }, () => ({ id: IMAGE_ID, role: 'reference_image' as const })),
    })
    expect(turbo.error).toBe(true)
    expect(omni.error).toBe(true)
    expect(turbo.text).toMatch(/does not take a last frame/)
    expect(omni.text).toMatch(/allows 7/)
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })
})

describe('library video as a Seedance reference (ENG-1887)', () => {
  const CASTING = `${PUBLISHER_ID}/${VIDEO_ID}.mp4`

  function libraryWithVideo(row: Record<string, unknown>) {
    const copy = {
      exists: vi.fn(async () => ({ data: false, error: null })),
      copy: vi.fn(async () => ({ data: { path: '' }, error: null })),
      download: vi.fn(async () => ({ data: new Blob([Uint8Array.from([1])]), error: null })),
      upload: vi.fn(async () => ({ error: null })),
    }
    const client = {
      from: (table: string) => ({
        select: () => ({
          in: () => ({
            eq: async () => ({ data: table === 'ai_video_generations' ? [{ id: VIDEO_ID, ...row }] : [], error: null }),
          }),
        }),
      }),
      storage: { from: () => copy },
    }
    return { library: referenceLibraryFrom(client as never), copy }
  }

  const asked = [{ id: VIDEO_ID, role: 'reference_video' as const }]

  it('prices a casting clip with no duration_sec from its asked length', async () => {
    const { library } = libraryWithVideo({
      status: 'completed', storage_path: CASTING, duration_sec: null, options: { duration: 6, resolution: '480p' },
    })
    const resolved = await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.options.references).toEqual([expect.objectContaining({ type: 'video', role: 'reference_video', durationSec: 6 })])
  })

  it('copies the clip on the server, never through this function', async () => {
    const { library, copy } = libraryWithVideo({
      status: 'completed', storage_path: CASTING, duration_sec: null, options: { duration: 6 },
    })
    await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(copy.copy).toHaveBeenCalledWith(CASTING, `${PUBLISHER_ID}/uploads/mcp-ref-${VIDEO_ID}.mp4`, { destinationBucket: 'ai_videos' })
    expect(copy.download).not.toHaveBeenCalled()
    copy.copy.mockClear()
    copy.exists.mockResolvedValueOnce({ data: true, error: null })
    await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(copy.copy).not.toHaveBeenCalled()
  })

  it('prefers the measured duration_sec over the asked length', async () => {
    const { library } = libraryWithVideo({
      status: 'completed', storage_path: CASTING, duration_sec: 5.04, options: { duration: 6 },
    })
    const resolved = await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(resolved.ok && resolved.options.references).toEqual([expect.objectContaining({ durationSec: 5.04 })])
  })

  it('refuses a clip that has not finished, with no copy', async () => {
    const { library, copy } = libraryWithVideo({
      status: 'processing', storage_path: CASTING, duration_sec: null, options: { duration: 6 },
    })
    const resolved = await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(resolved).toEqual({ ok: false, message: 'That file is not in this library.' })
    expect(copy.download).not.toHaveBeenCalled()
  })

  it('still refuses a clip with no length anywhere', async () => {
    const { library } = libraryWithVideo({
      status: 'completed', storage_path: CASTING, duration_sec: null, options: {},
    })
    const resolved = await resolveMcpVideoReferencesWith(PUBLISHER_ID, asked, 'seedance-2-5', library)
    expect(resolved).toEqual({ ok: false, message: 'That video has no duration, so it cannot be priced.' })
  })
})

describe('idempotent video start', () => {
  it('replays an existing generation without inserting again', async () => {
    const claim = vi.fn()
    const result = await coordinateMediaRequestClaim({
      key: 'retry-key-1',
      lookup: async () => ({ requestId: 'req-1', generations: [{ id: VIDEO_ID, status: 'pending' }] }),
      claim,
    })
    expect(result).toEqual({ kind: 'replay', ids: [VIDEO_ID], status: 'pending' })
    expect(claim).not.toHaveBeenCalled()
  })

  it('inserts once when no key is sent and does not look up a previous row', async () => {
    const lookup = vi.fn()
    const result = await coordinateMediaRequestClaim({
      key: null,
      lookup,
      claim: async () => ({ outcome: 'claimed' as const, requestId: 'req-2' }),
    })
    expect(lookup).not.toHaveBeenCalled()
    expect(result).toEqual({ kind: 'inserted', row: { id: 'req-2' } })
  })

  it('lets two parallel calls with one key create one row and one charge', async () => {
    let request: { id: string } | null = null
    let generations: { id: string; status: string }[] = []
    let deducts = 0
    let chain: Promise<unknown> = Promise.resolve()
    const lock = <T>(run: () => Promise<T>): Promise<T> => {
      const next = chain.then(run, run)
      chain = next.then(() => undefined, () => undefined)
      return next
    }
    const start = () => coordinateMediaRequestClaim({
      key: 'retry-key-1',
      lookup: () => lock(async () => (
        request ? { requestId: request.id, generations: generations.map((row) => ({ ...row })) } : null
      )),
      claim: () => lock(async () => {
        if (request) return { outcome: 'duplicate' as const }
        request = { id: 'req-1' }
        return { outcome: 'claimed' as const, requestId: request.id }
      }),
      sleep: async () => {
        if (request && generations.length === 0) generations = [{ id: VIDEO_ID, status: 'pending' }]
      },
    }).then((result) => {
      if (result.kind === 'inserted') {
        deducts += 1
        generations = [{ id: VIDEO_ID, status: 'pending' }]
      }
      return result
    })
    const [first, second] = await Promise.all([start(), start()])
    expect(deducts).toBe(1)
    expect(request).toEqual({ id: 'req-1' })
    const ids = [first, second].flatMap((result) => (
      result.kind === 'replay' ? result.ids : result.kind === 'inserted' ? [VIDEO_ID] : []
    ))
    expect(ids).toEqual([VIDEO_ID, VIDEO_ID])
  })

  it('is busy when the key is claimed but its generations never appear', async () => {
    const result = await coordinateMediaRequestClaim({
      key: 'retry-key-1',
      lookup: async () => ({ requestId: 'req-1', generations: [] }),
      claim: async () => ({ outcome: 'duplicate' as const }),
      sleep: async () => {},
    })
    expect(result).toEqual({ kind: 'busy' })
  })

  it('passes the database cap decision through without a request row', async () => {
    const active = await coordinateMediaRequestClaim({
      key: null,
      lookup: vi.fn(),
      claim: async () => ({ outcome: 'active_cap' as const, active: 2 }),
    })
    const hourly = await coordinateMediaRequestClaim({
      key: 'retry-key-2',
      lookup: async () => null,
      claim: async () => ({ outcome: 'hourly_cap' as const, recent: 50 }),
    })
    expect(active).toEqual({ kind: 'active_cap', active: 2 })
    expect(hourly).toEqual({ kind: 'hourly_cap', recent: 50 })
  })
})

const CHAT_PHOTO = {
  download_url: 'https://files.example/photo.png',
  file_id: 'file_photo_1',
  mime_type: 'image/png',
  file_name: 'photo.png',
}

describe('chat photo on start_video', () => {
  function ownedFrame() {
    const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }))
    const upload = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: (table: string) => ({
        select: () => ({
          in: () => ({
            eq: async () => ({
              data: table === 'ai_image_generations'
                ? [{ id: IMAGE_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/chat-photos/${IMAGE_ID}.png`, deleted_at: null }]
                : [],
              error: null,
            }),
          }),
        }),
      }),
      storage: { from: () => ({ download, upload, exists: noCopyYet, copy: serverCopy }) },
    } as never)
  }

  it('quotes an attached photo as the first frame and does not download it', async () => {
    const estimate = await estimateVideoCost(PUBLISHER_ID, { prompt: 'animate this', photo: CHAT_PHOTO })
    expect(estimate.error).toBeUndefined()
    expect(estimate.text).toContain(`confirmedUsageCents: ${MCP_VIDEO_CENTS}`)
    expect(saveChatPhotoFromHost).not.toHaveBeenCalled()
    expect(createServiceClient).not.toHaveBeenCalled()
    const started = await startVideo(PUBLISHER_ID, { prompt: 'animate this', photo: CHAT_PHOTO })
    expect(started.error).toBeUndefined() // ENG-2120: the quote
    expect(started.text).toContain(`confirmedUsageCents: ${MCP_VIDEO_CENTS}`)
    expect(saveChatPhotoFromHost).not.toHaveBeenCalled()
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })

  it('saves the photo and sends it as the first frame once the quote matches', async () => {
    ownedFrame()
    vi.mocked(saveChatPhotoFromHost).mockResolvedValue({ ok: true, id: IMAGE_ID })
    const started = await startVideo(PUBLISHER_ID, {
      prompt: 'animate this',
      photo: CHAT_PHOTO,
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(started.error).toBeUndefined()
    expect(saveChatPhotoFromHost).toHaveBeenCalledWith(PUBLISHER_ID, CHAT_PHOTO)
    const body = await vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]?.json()
    expect(body.options.firstFrameUrl).toBe(
      `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-ref-${IMAGE_ID}.png`,
    )
  })

  it('refuses a photo and a library frame together, and a bad file, before any charge', async () => {
    const both = await startVideo(PUBLISHER_ID, {
      prompt: 'animate this',
      photo: CHAT_PHOTO,
      references: [{ id: IMAGE_ID, role: 'first_frame' }],
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(both).toEqual({ text: PHOTO_BOTH_FRAMES, error: true })
    expect(saveChatPhotoFromHost).not.toHaveBeenCalled()
    expect(runPublisherVideoPost).not.toHaveBeenCalled()

    vi.mocked(saveChatPhotoFromHost).mockResolvedValue({ ok: false, message: 'Use a JPEG, PNG, or WebP.' })
    const rejected = await startVideo(PUBLISHER_ID, {
      prompt: 'animate this',
      photo: CHAT_PHOTO,
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(rejected.error).toBe(true)
    expect(rejected.text).toBe('Use a JPEG, PNG, or WebP.')
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })

  it('starts only the photo named by photoToken and leaves the id out of the reply', async () => {
    const secret = 'test-secret-value-0123456789'
    process.env.SUPABASE_SERVICE_ROLE_KEY = secret
    const token = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: IMAGE_ID }, secret)
    const row = {
      id: IMAGE_ID,
      status: 'completed',
      storage_path: `${PUBLISHER_ID}/chat-photos/${IMAGE_ID}.png`,
      deleted_at: null,
    }
    const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }))
    const upload = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: (table: string) => {
        const list = table === 'ai_image_generations' ? { data: [row], error: null } : { data: [], error: null }
        const single = table === 'ai_image_generations' ? { data: { id: IMAGE_ID }, error: null } : { data: null, error: null }
        let listed = false
        const builder: Record<string, unknown> = {}
        const self = () => builder
        builder.select = self
        builder.eq = self
        builder.is = self
        builder.in = () => {
          listed = true
          return builder
        }
        builder.maybeSingle = async () => single
        builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => (
          Promise.resolve(listed ? list : single).then(resolve, reject)
        )
        return builder
      },
      storage: { from: () => ({ download, upload, exists: noCopyYet, copy: serverCopy }) },
    } as never)

    const quoted = await startVideo(PUBLISHER_ID, { prompt: 'animate this', photoToken: token })
    expect(quoted.error).toBeUndefined() // ENG-2120: the quote
    expect(quoted.text).toContain(`confirmedUsageCents: ${MCP_VIDEO_CENTS}`)
    expect(quoted.text).not.toContain(IMAGE_ID)
    expect(runPublisherVideoPost).not.toHaveBeenCalled()

    const started = await startVideo(PUBLISHER_ID, {
      prompt: 'animate this',
      photoToken: token,
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(started.error).toBeUndefined()
    expect(started.text).toContain('The card shows it when it is ready.')
    expect(started.text).toContain('id: ')
    expect(started.text).toContain('Check:')
    const body = await vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]?.json()
    // ENG-1983 finding 2: the picture plus a fingerprint of the request, never the bare picture id.
    expect(body.idempotencyKey).toMatch(new RegExp(`^${IMAGE_ID}:[0-9a-f]{16}$`))
    expect(body.photoToken).toBeUndefined()
    expect(body.options.firstFrameUrl).toContain(`mcp-ref-${IMAGE_ID}.png`)

    const both = await startVideo(PUBLISHER_ID, { prompt: 'animate this', photo: CHAT_PHOTO, photoToken: token })
    expect(both).toEqual({ text: PHOTO_BOTH_SOURCES, error: true })
    expect(runPublisherVideoPost).toHaveBeenCalledTimes(1)

    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  is: () => ({
                    maybeSingle: async () => ({ data: null, error: null }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    } as never)
    const waiting = mintChatPhotoToken({ kind: 'request', publisherId: PUBLISHER_ID, photoId: FOREIGN_ID }, secret)
    const missing = await startVideo(PUBLISHER_ID, { prompt: 'animate this', photoToken: waiting })
    expect(missing).toEqual({ text: PHOTO_WAITING, error: true })
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
  })

  // ENG-2462: Wan 3.0 I2V and HappyHorse 1.1 I2V have no shape choice, so an asked ratio is
  // dropped. The quote and the start say so; the price and what is sent stay the same.
  describe('a ratio on an image-to-video model (ENG-2462)', () => {
    const ignored = (label: string, ratio: string) =>
      `${label} makes the video in your photo's shape, so the ${ratio} you asked for is ignored.`

    it('notes the ignored ratio in estimate_video_cost and the start_video quote, at the same price', async () => {
      for (const [model, label] of [['wan3.0-i2v', 'Wan 3.0 I2V'], ['happyhorse-1.1-i2v', 'HappyHorse 1.1 I2V']]) {
        const plain = await estimateVideoCost(PUBLISHER_ID, { prompt: 'animate this', model, photo: CHAT_PHOTO })
        expect(plain.error).toBeUndefined()
        expect(plain.text).toMatch(/^This would use .*confirmedUsageCents: \d+\.$/)
        expect(plain.text).not.toContain('ignored')

        const shaped = await estimateVideoCost(PUBLISHER_ID, { prompt: 'animate this', model, ratio: '9:16', photo: CHAT_PHOTO })
        expect(shaped.error).toBeUndefined()
        expect(shaped.text).toBe(`${plain.text}\n${ignored(label, '9:16')}`)

        const quoted = await startVideo(PUBLISHER_ID, { prompt: 'animate this', model, ratio: '9:16', photo: CHAT_PHOTO })
        expect(quoted.error).toBeUndefined()
        expect(quoted.text).toMatch(/Say yes to start it\. confirmedUsageCents: \d+\.\n/)
        expect(quoted.text.endsWith(ignored(label, '9:16'))).toBe(true)
      }
      expect(saveChatPhotoFromHost).not.toHaveBeenCalled()
      expect(runPublisherVideoPost).not.toHaveBeenCalled()
    })

    it('says so when the video starts and sends the same body and retry key as with no ratio', async () => {
      ownedFrame()
      vi.mocked(saveChatPhotoFromHost).mockResolvedValue({ ok: true, id: IMAGE_ID })
      // A response body reads once, so each start gets its own.
      vi.mocked(runPublisherVideoPost).mockImplementation(async () => NextResponse.json(
        { ids: [VIDEO_ID], status: 'pending' },
        { status: 202 },
      ))
      const estimate = await estimateVideoCost(PUBLISHER_ID, { prompt: 'animate this', model: 'wan3.0-i2v', photo: CHAT_PHOTO })
      const cents = Number(/confirmedUsageCents: (\d+)/.exec(estimate.text)?.[1])
      expect(cents).toBeGreaterThan(0)

      const shaped = await startVideo(PUBLISHER_ID, {
        prompt: 'animate this',
        model: 'wan3.0-i2v',
        ratio: '9:16',
        photo: CHAT_PHOTO,
        confirmedUsageCents: cents,
      })
      expect(shaped.error).toBeUndefined()
      expect(shaped.text).toContain(`The card shows it when it is ready.\n${ignored('Wan 3.0 I2V', '9:16')}\n`)
      const plain = await startVideo(PUBLISHER_ID, {
        prompt: 'animate this',
        model: 'wan3.0-i2v',
        photo: CHAT_PHOTO,
        confirmedUsageCents: cents,
      })
      expect(plain.error).toBeUndefined()
      expect(plain.text).not.toContain('ignored')

      expect(runPublisherVideoPost).toHaveBeenCalledTimes(2)
      const [shapedBody, plainBody] = await Promise.all(
        vi.mocked(runPublisherVideoPost).mock.calls.map((call) => call[0].json()),
      )
      expect(shapedBody.options.ratio).toBeUndefined()
      expect(shapedBody.options.imgUrl).toContain(`mcp-ref-${IMAGE_ID}.png`)
      expect(shapedBody.idempotencyKey).toMatch(new RegExp(`^${IMAGE_ID}:[0-9a-f]{16}$`))
      expect(shapedBody).toEqual(plainBody)
    })

    it('adds no note for a model with a shape choice', async () => {
      const input: McpVideoStartInput = { prompt: 'a red paper boat', model: 'seedance-2-5', ratio: '9:16' }
      const quote = prepareMcpVideoQuote(input, {})
      expect(quote.ok).toBe(true)
      if (!quote.ok) return
      expect(quote.note).toBeUndefined()
      expect(quote.body.options).toMatchObject({ ratio: '9:16' })
      const estimate = await estimateVideoCost(PUBLISHER_ID, input)
      expect(estimate.text).toBe(`This would use ${quote.usageDollars}. confirmedUsageCents: ${quote.usageCents}.`)
      const started = await startVideo(PUBLISHER_ID, input)
      expect(started.text).toBe(`This would use ${quote.usageDollars}. Say yes to start it. confirmedUsageCents: ${quote.usageCents}.`)
    })
  })
})

describe('referenceChoice', () => {
  const NEWER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const PROCESSING = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

  function library() {
    const rows = [
      {
        id: IMAGE_ID,
        publisher_id: PUBLISHER_ID,
        prompt: 'Older boat',
        created_at: '2026-08-01T00:00:00.000Z',
        status: 'completed',
        storage_path: `${PUBLISHER_ID}/library/${IMAGE_ID}.png`,
        image_url: null,
        deleted_at: null,
      },
      {
        id: PROCESSING,
        publisher_id: PUBLISHER_ID,
        prompt: 'Still working',
        created_at: '2026-08-03T00:00:00.000Z',
        status: 'processing',
        storage_path: `${PUBLISHER_ID}/library/${PROCESSING}.png`,
        image_url: null,
        deleted_at: null,
      },
      {
        id: NEWER,
        publisher_id: PUBLISHER_ID,
        prompt: 'Newer boat',
        created_at: '2026-08-02T00:00:00.000Z',
        status: 'completed',
        storage_path: `${PUBLISHER_ID}/library/${NEWER}.png`,
        image_url: null,
        deleted_at: null,
      },
      {
        id: FOREIGN_ID,
        publisher_id: '11111111-1111-4111-8111-111111111111',
        prompt: 'Not mine',
        created_at: '2026-08-04T00:00:00.000Z',
        status: 'completed',
        storage_path: '11111111-1111-4111-8111-111111111111/library/x.png',
        image_url: null,
        deleted_at: null,
      },
    ]
    const download = vi.fn(async () => ({ data: new Blob([Uint8Array.from([1, 2, 3])]), error: null }))
    const upload = vi.fn(async () => ({ error: null }))
    vi.mocked(createServiceClient).mockResolvedValue({
      from: () => {
        let byId = false
        const builder: Record<string, unknown> = {}
        const self = () => builder
        builder.select = self
        builder.eq = self
        builder.is = self
        builder.order = self
        builder.or = self
        builder.in = () => {
          byId = true
          return builder
        }
        builder.limit = async () => ({ data: rows, error: null })
        builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => (
          Promise.resolve({
            data: byId ? rows.filter((row) => row.publisher_id === PUBLISHER_ID) : rows,
            error: null,
          }).then(resolve, reject)
        )
        return builder
      },
      storage: { from: () => ({ download, upload, exists: noCopyYet, copy: serverCopy }) },
    } as never)
  }

  it('maps the number to that completed picture, not a newer or foreign one', async () => {
    library()
    vi.mocked(runPublisherVideoPost).mockImplementation(async () => NextResponse.json(
      { ids: [VIDEO_ID], status: 'pending' },
      { status: 202 },
    ))
    const estimate = await estimateVideoCost(PUBLISHER_ID, { prompt: 'float', referenceChoice: 2 })
    expect(estimate.error).toBeUndefined()
    expect(estimate.text).toContain(`confirmedUsageCents: ${MCP_VIDEO_CENTS}`)
    expect(estimate.text).not.toMatch(UUID)

    const started = await startVideo(PUBLISHER_ID, {
      prompt: 'float',
      referenceChoice: 2,
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(started.error).toBeUndefined()
    expect(started.text).toContain(`id: ${VIDEO_ID}`)
    expect(started.text).toContain(`/dashboard/library?item=${VIDEO_ID}`)
    expect(started.text).not.toContain(IMAGE_ID)
    const body = await vi.mocked(runPublisherVideoPost).mock.calls[0]?.[0]?.json()
    expect(body.idempotencyKey).toMatch(new RegExp(`^${IMAGE_ID}:[0-9a-f]{16}$`))
    expect(body.options.firstFrameUrl).toContain(IMAGE_ID)
    expect(body.options.firstFrameUrl).not.toContain(NEWER)
    expect(body.referenceChoice).toBeUndefined()

    const first = await startVideo(PUBLISHER_ID, {
      prompt: 'float',
      referenceChoice: 1,
      confirmedUsageCents: MCP_VIDEO_CENTS,
    })
    expect(first.error).toBeUndefined()
    const firstBody = await vi.mocked(runPublisherVideoPost).mock.calls[1]?.[0]?.json()
    expect(firstBody.idempotencyKey).toMatch(new RegExp(`^${NEWER}:[0-9a-f]{16}$`))
    expect(firstBody.options.firstFrameUrl).not.toContain(PROCESSING)
  })

  it('ENG-1983 finding 2: a new prompt on the same picture is a new video, a retry is not', async () => {
    library()
    vi.mocked(runPublisherVideoPost).mockImplementation(async () => NextResponse.json(
      { ids: [VIDEO_ID], status: 'pending' },
      { status: 202 },
    ))
    const keyFor = async (prompt: string, call: number) => {
      await startVideo(PUBLISHER_ID, { prompt, referenceChoice: 2, confirmedUsageCents: MCP_VIDEO_CENTS })
      return (await vi.mocked(runPublisherVideoPost).mock.calls[call]?.[0]?.json()).idempotencyKey as string
    }
    const float = await keyFor('float', 0)
    const spin = await keyFor('spin', 1)
    const floatAgain = await keyFor('float', 2)
    expect(spin).not.toBe(float)
    expect(floatAgain).toBe(float)
  })

  it('ENG-1983 review: the card, a picked number and a spelled-out default all give one key', async () => {
    library()
    vi.mocked(runPublisherVideoPost).mockImplementation(async () => NextResponse.json(
      { ids: [VIDEO_ID], status: 'pending' },
      { status: 202 },
    ))
    const sent = async (call: number) => (await vi.mocked(runPublisherVideoPost).mock.calls[call]?.[0]?.json()).idempotencyKey as string
    // The AI picks the second picture by number.
    await startVideo(PUBLISHER_ID, { prompt: 'float', referenceChoice: 2, confirmedUsageCents: MCP_VIDEO_CENTS })
    const byNumber = await sent(0)
    // The chat card sends the same picture as a reference, with no key of its own.
    await startVideo(PUBLISHER_ID, { prompt: 'float', references: [{ id: IMAGE_ID, role: 'first_frame' }], confirmedUsageCents: MCP_VIDEO_CENTS })
    expect(await sent(1)).toBe(byNumber)
    // A retry that writes out the default model and length is still the same request.
    await startVideo(PUBLISHER_ID, { prompt: 'float', referenceChoice: 2, model: MCP_VIDEO.model, duration: MCP_VIDEO.seconds, confirmedUsageCents: MCP_VIDEO_CENTS })
    expect(await sent(2)).toBe(byNumber)
    // A caller's own key always wins.
    await startVideo(PUBLISHER_ID, { prompt: 'float', referenceChoice: 2, idempotencyKey: 'caller-key-0001', confirmedUsageCents: MCP_VIDEO_CENTS })
    expect(await sent(3)).toBe('caller-key-0001')
  })

  it('refuses a number that is not in the list, or a number plus another picture', async () => {
    library()
    const missing = await startVideo(PUBLISHER_ID, { prompt: 'float', referenceChoice: 9 })
    expect(missing).toEqual({ text: REFERENCE_OUT_OF_RANGE, error: true })
    expect(missing.text).not.toMatch(UUID)
    expect(runPublisherVideoPost).not.toHaveBeenCalled()

    const both = await startVideo(PUBLISHER_ID, {
      prompt: 'float',
      referenceChoice: 1,
      photo: CHAT_PHOTO,
    })
    expect(both).toEqual({ text: REFERENCE_ONE_PICTURE, error: true })
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
  })
})
