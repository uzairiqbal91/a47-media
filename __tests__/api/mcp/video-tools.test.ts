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
} from '@/lib/ai/ai-video-models'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { coordinateVideoIdempotency } from '@/lib/ai/video-idempotency'
import { estimateVideoCost, startVideo } from '@/lib/mcp/start-media'
import { MCP_PUBLIC_TOOLS, MCP_VIDEO, MCP_VIDEO_CENTS } from '@/lib/mcp/public-tools'
import {
  listMcpVideoModels,
  MCP_V1_VIDEO_MODEL_IDS,
  type McpVideoStartInput,
} from '@/lib/mcp/video-catalog'
import { prepareMcpVideoQuote } from '@/lib/mcp/video-quote'
import { resolveMcpVideoReferencesWith, type ReferenceLibrary } from '@/lib/mcp/video-references'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID } from '../v1/test-helpers'

vi.mock('@/app/api/v1/ai-videos/route', () => ({
  runPublisherVideoPost: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

const VIDEO_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FOREIGN_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const SUPABASE = 'https://proj.supabase.co'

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
      expect(model.ratios.length).toBeGreaterThan(0)
      if (audio === undefined) expect(model.audio).toEqual({ mode: 'fixed', on: true })
      else expect(model.audio).toEqual({ mode: 'toggle', default: audio })
      expect(model.references.length).toBeGreaterThan(0)
    }
    expect(listed.find((model) => model.id === 'kling-3-0-turbo')?.references.map((cap) => cap.role)).toEqual(['first_frame'])
    expect(listed.find((model) => model.id === 'kling-3-0-omni')?.references.find((cap) => cap.role === 'reference_image')?.max).toBe(7)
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
    expect(result.text).toContain(`id: ${VIDEO_ID}`)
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
    expect(missing.error).toBe(true)
    expect(stale.error).toBe(true)
    expect(missing.text).toContain(`confirmedUsageCents: ${quote.usageCents}`)
    expect(missing.text).toContain('Nothing was charged')
    expect(runPublisherVideoPost).not.toHaveBeenCalled()
    const estimate = await estimateVideoCost(PUBLISHER_ID, input)
    expect(estimate.error).toBeUndefined()
    expect(estimate.text).toContain(`confirmedUsageCents: ${quote.usageCents}`)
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
      storage: { from: () => ({ download: vi.fn(), upload: vi.fn() }) },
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
                ? [{ id: IMAGE_ID, storage_path: `${PUBLISHER_ID}/pic.png`, deleted_at: null }]
                : [],
              error: null,
            }),
          }),
        }),
      }),
      storage: { from: () => ({ download, upload }) },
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
    expect(download).toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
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

describe('idempotent video start', () => {
  it('replays an existing generation without inserting again', async () => {
    const insert = vi.fn()
    const result = await coordinateVideoIdempotency({
      key: 'retry-key-1',
      lookup: async () => ({ requestId: 'req-1', generations: [{ id: VIDEO_ID, status: 'pending' }] }),
      insert,
    })
    expect(result).toEqual({ kind: 'replay', ids: [VIDEO_ID], status: 'pending' })
    expect(insert).not.toHaveBeenCalled()
  })

  it('inserts once when no key is sent and does not look up a previous row', async () => {
    const lookup = vi.fn()
    const result = await coordinateVideoIdempotency({
      key: null,
      lookup,
      insert: async () => ({ row: { id: 'req-2' }, error: null }),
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
    const start = () => coordinateVideoIdempotency({
      key: 'retry-key-1',
      lookup: () => lock(async () => (
        request ? { requestId: request.id, generations: generations.map((row) => ({ ...row })) } : null
      )),
      insert: () => lock(async () => {
        if (request) return { row: null, error: { code: '23505', message: 'duplicate key' } }
        request = { id: 'req-1' }
        return { row: request, error: null }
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
})
