/**
 * ENG-860 — the painted-carousel renderer's wiring of the slow-slide hedge: the second paint is the
 * SAME slide on the SAME model alone (no fallback model), tagged so its cost is its own line; the
 * first to pass is kept and the other aborted; a refusal is still a refusal (template rescue, no
 * model switch); and every slide's `render_metadata` says whether it hedged and who won.
 *
 * A slide painted WITH a story picture (a `content` reference) gets its second paint at once; every
 * other slide keeps the 40 s rule. The 40 s threshold is shortened here to 40 ms (both constants are
 * pinned in carousel-paint-hedge.test); the story-picture threshold is the real one, 0.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const mocks = vi.hoisted(() => ({
  loadContext: vi.fn(),
  generate: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
  composeFallback: vi.fn(),
}))

// ENG-1358 — a photographic paint ships only when the picture check READ it: the check reads
// "no separable picture" here, so these slides ship as before (the ladder is pinned in the look tests).
// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing.
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: vi.fn(async () => ({ status: 'skipped', bySlide: new Map() })) }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: async () => ({ status: 'none' }),
}))
vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
  composeHtmlFallbackSlide: (...args: unknown[]) => mocks.composeFallback(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
  GraphicModerationError: class GraphicModerationError extends Error {
    constructor(public readonly model: string, message: string, public readonly fellBackFrom: unknown[] = []) {
      super(message)
      this.name = 'GraphicModerationError'
    }
  },
  GraphicLadderExhaustedError: class GraphicLadderExhaustedError extends Error {
    constructor(public readonly fellBackFrom: Array<{ model: string; error: string }>) {
      super('every provider failed')
      this.name = 'GraphicLadderExhaustedError'
    }
  },
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: (...args: unknown[]) => mocks.createVariant(...args),
  completeCarouselRenderVariant: (...args: unknown[]) => mocks.completeVariant(...args),
}))
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({
    worker: { recognize: async () => ({ data: { blocks: null } }) },
    warmUp: () => {},
    terminate: async () => {},
  }),
}))
// ENG-889 — the painter's word check is ENG-708's vision judge; these tests read a clean verdict.
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: async () => ({ status: 'match', cutAtEdge: [] }),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: async () => null,
}))
vi.mock('@/lib/content/carousel-paint-hedge', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-paint-hedge')>()),
  CAROUSEL_PAINT_HEDGE_AFTER_MS: 40,
}))

import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE, CAROUSEL_PAINT_HEDGE_USAGE_TAG } from '@/lib/content/carousel-paint-hedge'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { CAROUSEL_PAINT_USAGE_TAG, renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

interface PaintOptions {
  prompt: (model: string) => string
  model: string
  fallbackModels: string[]
  budgetMs: number
  quality: string
  resolution: string
  referenceImageUrls: string[]
  usageTag?: string
  signal: AbortSignal
  onProviderCall?: (model: string) => void
}

const optionsOf = (call: unknown[]) => call[0] as PaintOptions
const isSlowSlide = (options: PaintOptions) => options.prompt(options.model).includes('Headline 1')
const STORY_PICTURE_URL = 'https://storage.example/story-picture-1.jpg'
const carriesStoryPicture = (options: PaintOptions) => options.referenceImageUrls.includes(STORY_PICTURE_URL)
const isHedge = (options: PaintOptions) => options.usageTag === CAROUSEL_PAINT_HEDGE_USAGE_TAG
const abandonedBy = (signal: AbortSignal) => new Promise<never>((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason))
})
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const painted = (model = 'gpt-image-2.5-flare') => ({ bytes: PNG, model, fellBackFrom: [], referenceTrace: [] })

/** `storyPictureOnFirst`: slide 1 carries a real story photo, which the painter gets as a `content` reference. */
function deck(slideCount: number, options: { storyPictureOnFirst?: boolean } = {}) {
  const slides = Array.from({ length: slideCount }, (_, index) => ({
    position: index + 1,
    kind: index === 0 ? 'cover' : 'body',
    headline: `Headline ${index + 1}`,
    body: `Body copy for slide ${index + 1}.`,
    ...(options.storyPictureOnFirst && index === 0
      ? {
          resolvedImageUrl: STORY_PICTURE_URL,
          asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', sourceUrl: 'https://news.example/story' },
        }
      : { asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' } }),
  } as unknown as CarouselRenderSlide))
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-h', contentOutputId: 'output-h', width: 1080, height: 1350,
      theme: {
        background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#888888',
        accent: '#00aa88', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides,
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    subjectRequirements: [],
    semanticAssignments: [],
    imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
  })
}

async function render(deadlineAt?: number) {
  const storageApi = {
    upload: vi.fn().mockResolvedValue({ error: null }),
    getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
    createSignedUrl: vi.fn(),
  }
  const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient
  const result = await renderAiReferenceCarouselForRun({
    runId: 'run-h', serviceClient, expectedWorkspaceId: 'workspace-h', referenceMode: 'raw', deadlineAt,
  })
  const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: { slides: Array<Record<string, unknown>> } }
  return { result, slides: completed.renderMetadata.slides }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createVariant.mockResolvedValue({ id: 'variant-h', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
    id: 'variant-h', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
  }))
  mocks.composeFallback.mockResolvedValue({ composite: PNG, background: PNG })
})

describe('ENG-860 — the painted carousel hedges its slow slide', () => {
  it('fast slides never hedge: one paint each, and the record says so', async () => {
    deck(3)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      return painted()
    })

    const { result, slides } = await render()
    expect(result.ok).toBe(true)
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(mocks.generate.mock.calls.every((call) => optionsOf(call).usageTag === CAROUSEL_PAINT_USAGE_TAG)).toBe(true)
    for (const slide of slides) {
      expect(slide.paint_hedge).toEqual({ trigger: 'standard', after_ms: 40, started: false, winner: 'first' })
    }
  })

  it('a slow slide gets a second paint of the SAME slide on the SAME model alone; the first to pass ships, the other is aborted', async () => {
    deck(2)
    // A deadline, so the plan names GPT Image 2.5 Flare's availability fallback — the second paint must not.
    const deadlineAt = Date.now() + 600_000
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (isSlowSlide(options) && options.usageTag === CAROUSEL_PAINT_USAGE_TAG) return abandonedBy(options.signal)
      return painted()
    })

    const { result, slides } = await render(deadlineAt)
    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(2)
    expect(mocks.generate).toHaveBeenCalledTimes(3)

    const slowCalls = mocks.generate.mock.calls.map(optionsOf).filter(isSlowSlide)
    expect(slowCalls).toHaveLength(2)
    const [first, hedge] = slowCalls
    expect(first.usageTag).toBe(CAROUSEL_PAINT_USAGE_TAG)
    expect(first.fallbackModels).toEqual(['nano-banana-pro'])
    // The same rung, never a switch of model: same model, quality, size, references and prompt.
    expect(hedge).toMatchObject({
      model: 'gpt-image-2.5-flare',
      fallbackModels: [],
      quality: first.quality,
      resolution: first.resolution,
      referenceImageUrls: first.referenceImageUrls,
      usageTag: CAROUSEL_PAINT_HEDGE_USAGE_TAG,
    })
    expect(hedge.prompt('gpt-image-2.5-flare')).toBe(first.prompt('gpt-image-2.5-flare'))
    // Inside what the slide's plan had left — never a longer window than the first paint had.
    expect(hedge.budgetMs).toBeLessThanOrEqual(first.budgetMs)
    expect(hedge.budgetMs).toBeGreaterThan(first.budgetMs - 5_000)
    // The slow first request is cancelled; the metered row will say why.
    expect(first.signal.aborted).toBe(true)
    expect((first.signal.reason as Error).message).toBe(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)

    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      fell_back_from: [],
      paint_hedge: { trigger: 'standard', after_ms: 40, started: true, winner: 'hedge', first_outcome: 'abandoned', hedge_outcome: 'painted' },
      timing_ms: expect.objectContaining({ paint: expect.any(Number) }),
    })
    // ENG-1876 — the hedge waits 40 ms on a timer, and a timer can fire ~1 ms early against Date.now():
    // main's CI measured 39 (5 Nov). The paint lasted at least the hedge's wait, give or take that 1 ms.
    expect((slides[0].timing_ms as { paint: number }).paint).toBeGreaterThanOrEqual(39)
    expect(slides[1].paint_hedge).toEqual({ trigger: 'standard', after_ms: 40, started: false, winner: 'first' })
  })

  it('a refusal before the threshold is the existing refusal: template rescue, no second paint, no other model (no STYLE reference to blur, ENG-1910)', async () => {
    deck(2)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (isSlowSlide(options)) throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
      return painted()
    })

    const { result, slides } = await render()
    expect(result.ok).toBe(true)
    expect(mocks.generate.mock.calls.map(optionsOf).filter(isSlowSlide)).toHaveLength(1)
    expect(mocks.generate.mock.calls.every((call) => optionsOf(call).model === 'gpt-image-2.5-flare')).toBe(true)
    expect(slides[0]).toMatchObject({
      model: 'html',
      reason_codes: expect.arrayContaining(['html_fallback', 'image_model_refused']),
      paint_hedge: { started: false, winner: null },
    })
  })

  it('a refusal of the second paint is a refusal of the slide — the first paint is aborted, never kept', async () => {
    deck(2)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (!isSlowSlide(options)) return painted()
      if (options.usageTag === CAROUSEL_PAINT_USAGE_TAG) return abandonedBy(options.signal)
      throw new GraphicModerationError('gpt-image-2.5-flare', 'content policy')
    })

    const { slides } = await render()
    const [first, hedge] = mocks.generate.mock.calls.map(optionsOf).filter(isSlowSlide)
    expect(hedge.model).toBe('gpt-image-2.5-flare')
    expect(first.signal.aborted).toBe(true)
    expect(slides[0]).toMatchObject({
      model: 'html',
      reason_codes: expect.arrayContaining(['image_model_refused']),
      paint_hedge: { started: true, winner: null, hedge_outcome: 'refused', first_outcome: 'abandoned' },
    })
  })

  it('another painter model is not hedged (the decision is GPT Image 2.5 Flare only)', async () => {
    deck(1)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      await new Promise((resolve) => setTimeout(resolve, 80))
      return painted('nano-banana-pro')
    })
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    await renderAiReferenceCarouselForRun({
      runId: 'run-h',
      serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient,
      expectedWorkspaceId: 'workspace-h',
      referenceMode: 'raw',
      imageModel: 'nano-banana-pro',
    })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: { slides: Array<Record<string, unknown>> } }
    expect(completed.renderMetadata.slides[0]).not.toHaveProperty('paint_hedge')
  })
})

describe('ENG-860 — a slide with a story picture gets its second paint at once; every other slide keeps 40 s', () => {
  it('the story-picture slide is copied as soon as its request goes out; the plain slide, painting under 40 ms, is not', async () => {
    deck(2, { storyPictureOnFirst: true })
    // A deadline, so the plan names GPT Image 2.5 Flare's availability fallback — the copy must not.
    const deadlineAt = Date.now() + 600_000
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (carriesStoryPicture(options)) {
        // The original is one of the slow ones; the copy paints in the usual time.
        if (!isHedge(options)) return abandonedBy(options.signal)
        await after(10)
        return painted()
      }
      // Well under the 40 (ms, here) rule: an ordinary slide is never copied.
      await after(20)
      return painted()
    })

    const { result, slides } = await render(deadlineAt)
    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(2)

    const storyCalls = mocks.generate.mock.calls.map(optionsOf).filter(carriesStoryPicture)
    const plainCalls = mocks.generate.mock.calls.map(optionsOf).filter((options) => !carriesStoryPicture(options))
    expect(storyCalls).toHaveLength(2)
    expect(plainCalls).toHaveLength(1)
    const [first, copy] = storyCalls
    // The painter really was handed the story picture, as a `content` reference.
    expect(slides[0].reference_manifest).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ role: 'content' })]) })
    expect(first.usageTag).toBe(CAROUSEL_PAINT_USAGE_TAG)
    expect(first.fallbackModels).toEqual(['nano-banana-pro'])
    // Same rung only: same model, quality, size, references and prompt; no fallback model.
    expect(copy).toMatchObject({
      model: 'gpt-image-2.5-flare',
      fallbackModels: [],
      quality: first.quality,
      resolution: first.resolution,
      referenceImageUrls: first.referenceImageUrls,
      usageTag: CAROUSEL_PAINT_HEDGE_USAGE_TAG,
    })
    expect(copy.prompt('gpt-image-2.5-flare')).toBe(first.prompt('gpt-image-2.5-flare'))
    expect(copy.budgetMs).toBeLessThanOrEqual(first.budgetMs)
    expect(first.signal.aborted).toBe(true)
    expect((first.signal.reason as Error).message).toBe(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)

    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      fell_back_from: [],
      paint_hedge: {
        trigger: 'story_picture',
        after_ms: 0,
        started: true,
        winner: 'hedge',
        first_outcome: 'abandoned',
        hedge_outcome: 'painted',
      },
    })
    // Started with the original's request, not after the 40 (ms) rule.
    expect((slides[0].paint_hedge as { started_after_ms: number }).started_after_ms).toBeLessThan(40)
    expect(slides[1].paint_hedge).toEqual({ trigger: 'standard', after_ms: 40, started: false, winner: 'first' })
  })

  it('the original lands first: it ships, and the copy is aborted', async () => {
    deck(1, { storyPictureOnFirst: true })
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (isHedge(options)) return abandonedBy(options.signal)
      await after(10)
      return painted()
    })

    const { result, slides } = await render()
    expect(result.ok).toBe(true)
    const [first, copy] = mocks.generate.mock.calls.map(optionsOf)
    expect(isHedge(copy)).toBe(true)
    expect(first.signal.aborted).toBe(false)
    expect(copy.signal.aborted).toBe(true)
    expect((copy.signal.reason as Error).message).toBe(CAROUSEL_PAINT_HEDGE_ABORT_MESSAGE)
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      paint_hedge: { trigger: 'story_picture', started: true, winner: 'first', first_outcome: 'painted', hedge_outcome: 'abandoned' },
    })
  })

  it('a refusal of the copy is the slide\'s refusal: template rescue, both paints GPT Image 2.5 Flare, never another model', async () => {
    deck(1, { storyPictureOnFirst: true })
    const deadlineAt = Date.now() + 600_000
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      options.onProviderCall?.(options.model)
      if (!isHedge(options)) return abandonedBy(options.signal)
      throw new GraphicModerationError('gpt-image-2.5-flare', 'Your request was rejected by the safety system')
    })

    const { result, slides } = await render(deadlineAt)
    expect(result.ok).toBe(true)
    const calls = mocks.generate.mock.calls.map(optionsOf)
    expect(calls).toHaveLength(2)
    expect(calls.every((options) => options.model === 'gpt-image-2.5-flare')).toBe(true)
    expect(calls[1].fallbackModels).toEqual([])
    // The original is not kept after the copy's "no" (PR #898): it is aborted.
    expect(calls[0].signal.aborted).toBe(true)
    expect(slides[0]).toMatchObject({
      model: 'html',
      reason_codes: expect.arrayContaining(['html_fallback', 'image_model_refused']),
      paint_hedge: { trigger: 'story_picture', started: true, winner: null, hedge_outcome: 'refused', first_outcome: 'abandoned' },
    })
  })
})
