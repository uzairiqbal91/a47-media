import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const loadContextMock = vi.fn()
const generateImageMock = vi.fn()
const createVariantMock = vi.fn()
const completeVariantMock = vi.fn()
const composeFallbackMock = vi.fn()

// ENG-1358 — a photographic paint ships only when the picture check READ it: the check reads
// "no separable picture" here, so these slides ship as before (the ladder is pinned in the look tests).
// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing.
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: vi.fn(async () => ({ status: 'skipped', bySlide: new Map() })) }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: async () => ({ status: 'none' }),
}))
vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => loadContextMock(...args),
  composeHtmlFallbackSlide: (...args: unknown[]) => composeFallbackMock(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => generateImageMock(...args),
  // The renderer imports this to tell a safety refusal from a transport failure. The real class is
  // not needed — the renderer also accepts `err.name === 'GraphicModerationError'` — but it MUST be
  // defined, because `error instanceof GraphicModerationError` evaluates it at runtime.
  GraphicModerationError: class GraphicModerationError extends Error {
    constructor(public readonly model: string, message: string) {
      super(message)
      this.name = 'GraphicModerationError'
    }
  },
  GraphicLadderExhaustedError: class GraphicLadderExhaustedError extends Error {
    constructor(public readonly fellBackFrom: Array<{ model: string; error: string }>) {
      super(`Image generation failed on every configured provider: ${fellBackFrom.map((f) => `${f.model} (${f.error})`).join('; ')}`)
      this.name = 'GraphicLadderExhaustedError'
    }
  },
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: (...args: unknown[]) => createVariantMock(...args),
  completeCarouselRenderVariant: (...args: unknown[]) => completeVariantMock(...args),
}))
// ENG-712 — the renderer reads every painted slide back through tesseract. Faked here: a real
// worker would spawn a thread and download 15 MB of traineddata per test file. The default reads
// NOTHING (`blocks: null`), which the gate treats as "no text detected" — the centre crop, and the
// copy check still pending — so the older cases below keep their meaning.
const ocrRecognizeMock = vi.fn(async () => ({ data: { blocks: null } }))
const ocrWarmUpMock = vi.fn()
const ocrTerminateMock = vi.fn(async () => {})
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({
    worker: { recognize: (...args: unknown[]) => ocrRecognizeMock(...(args as [])) },
    warmUp: ocrWarmUpMock,
    terminate: ocrTerminateMock,
  }),
}))

// ENG-803 — the workspace logo is downloaded to be stamped. Unstubbed it would reach the network;
// the default answers "no logo", which is what every older case (no brand mark) expects anyway.
const downloadLogoMock = vi.fn(async (_url: string): Promise<{ base64: string; mimeType: string } | null> => null)
// ENG-889 — the painter's word check is ENG-708's vision judge; these tests read a clean verdict.
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: async () => ({ status: 'match', cutAtEdge: [] }),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: (url: string) => downloadLogoMock(url),
}))

import {
  CAROUSEL_PAINTER_STORY_PICTURE_MAX_EDGE_PX,
  htmlFallbackCause,
  isReferencesBudgetError,
  keptSlidePhotoUrls,
  liftDrawnFromPhotoHolds,
  materializeResolvedContentReferences,
  remeasureShippedSlide,
  renderAiReferenceCarouselForRun,
  type PaintedTextGeometry,
} from '@/lib/content/render-ai-reference-carousel'
import { paintedTextSafeArea } from '@/lib/content/carousel-painted-text'
import { CAROUSEL_AI_PAINT_CONCURRENCY, carouselAiPerSlideBudgetMs } from '@/lib/content/carousel-ai-models'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const ONE_PIXEL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

describe('AI carousel content reference materialization', () => {
  it('uses a signed provider-readable URL instead of a public storage URL', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/signed-content.png?token=provider' },
      error: null,
    })
    const getPublicUrl = vi.fn()
    const from = vi.fn().mockReturnValue({ upload, createSignedUrl, getPublicUrl })
    const client = { storage: { from } } as unknown as SupabaseClient

    const urls = await materializeResolvedContentReferences({
      runId: 'run-1',
      variantId: 'variant-1',
      slides: [{ resolvedImageUrl: ONE_PIXEL_PNG } as CarouselRenderSlide],
      client,
    })

    // ENG-1660 — an opaque picture is stored as a JPEG.
    expect(upload).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.jpg',
      expect.any(Buffer),
      { contentType: 'image/jpeg', upsert: true },
    )
    expect(createSignedUrl).toHaveBeenCalledWith(
      'CarouselVariants/run-1/variant-1/references/slide-1-content.jpg',
      3_600,
    )
    expect(getPublicUrl).not.toHaveBeenCalled()
    expect(urls).toEqual(['https://storage.example/signed-content.png?token=provider'])
  })

  it('ENG-1660: a camera-size photo is stored at most 2880 on its long side; a cutout stays a PNG', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({ data: { signedUrl: 'https://storage.example/s' }, error: null })
    const client = { storage: { from: () => ({ upload, createSignedUrl }) } } as unknown as SupabaseClient
    const photo = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#336699' } }).png().toBuffer()
    const cutout = await sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer()

    await materializeResolvedContentReferences({
      runId: 'run-2',
      variantId: 'variant-2',
      slides: [
        { resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}` } as CarouselRenderSlide,
        { resolvedImageUrl: `data:image/png;base64,${cutout.toString('base64')}` } as CarouselRenderSlide,
      ],
      client,
    })

    // The two upload at once, in either order.
    const callFor = (path: string) => upload.mock.calls.find(([p]) => p === path)
    const [, photoBytes, photoOptions] = callFor('CarouselVariants/run-2/variant-2/references/slide-1-content.jpg') ?? []
    expect(photoOptions).toEqual({ contentType: 'image/jpeg', upsert: true })
    const photoMeta = await sharp(photoBytes as Buffer).metadata()
    expect([photoMeta.format, photoMeta.width, photoMeta.height]).toEqual(['jpeg', 2880, 2160])

    const [, cutoutBytes, cutoutOptions] = callFor('CarouselVariants/run-2/variant-2/references/slide-2-content.png') ?? []
    expect(cutoutOptions).toEqual({ contentType: 'image/png', upsert: true })
    const cutoutMeta = await sharp(cutoutBytes as Buffer).metadata()
    expect([cutoutMeta.format, cutoutMeta.width, cutoutMeta.hasAlpha]).toEqual(['png', 40, true])
  })

  it('parses large wrapped base64 payloads without a greedy-regexp failure', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const createSignedUrl = vi.fn().mockResolvedValue({
      data: { signedUrl: 'https://storage.example/large-signed-content.png' },
      error: null,
    })
    const client = {
      storage: { from: () => ({ upload, createSignedUrl }) },
    } as unknown as SupabaseClient
    const [header, payload] = ONE_PIXEL_PNG.split(',')
    const wrappedPayload = payload.split('').join(`\n${' '.repeat(4_096)}`)

    const urls = await materializeResolvedContentReferences({
      runId: 'run-large',
      variantId: 'variant-large',
      slides: [{ resolvedImageUrl: `${header},${wrappedPayload}` } as CarouselRenderSlide],
      client,
    })

    expect(upload).toHaveBeenCalledOnce()
    expect(urls).toEqual(['https://storage.example/large-signed-content.png'])
  })
})

describe('ENG-848 (A7) — the painter paints eight at once, never more', () => {
  it('a 12-slide deck has exactly eight paints in flight at its peak, and records the fan-out', async () => {
    const slides: CarouselRenderSlide[] = Array.from({ length: 12 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-12', contentOutputId: 'output-12', width: 1080, height: 1350,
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
    createVariantMock.mockResolvedValue({ id: 'variant-12', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-12', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))
    let inFlight = 0
    let maxInFlight = 0
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-12', serviceClient, expectedWorkspaceId: 'workspace-12', referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(12)
    expect(CAROUSEL_AI_PAINT_CONCURRENCY).toBe(8)
    expect(maxInFlight).toBe(8)
    const completed = completeVariantMock.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
    expect(completed.renderMetadata.concurrency).toBe(8)
    // This file has no beforeEach: leave the call history as the next block expects to find it.
    generateImageMock.mockClear()
    completeVariantMock.mockClear()
    createVariantMock.mockClear()
    loadContextMock.mockClear()
  })
})

describe('7-slide raw ai_reference fan-out (GPT Image 2.5 Flare comparison)', () => {
  it('renders all 7 slides through the raw AI path with bounded concurrency and no browser', async () => {
    const slides: CarouselRenderSlide[] = Array.from({ length: 7 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      // ENG-720 — slide 3's generated picture was refused for a figure: the code must reach the
      // SLIDE's reason codes and the summary on this renderer, not only `content_asset`.
      asset: index === 2
        ? {
            assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', subjectKind: 'named_person',
            reasonCodes: ['generated_figure_refused'], figureBan: 'piece', figureCheck: { status: 'figure', what: 'silhouette at a podium', confidence: 0.9 },
          }
        : { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    const input = {
      runId: 'run-7',
      contentOutputId: 'output-7',
      width: 1080,
      height: 1350,
      theme: {
        background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#888888',
        accent: '#00aa88', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides,
    } as unknown as CarouselRenderInput
    loadContextMock.mockResolvedValue({
      input,
      styleReferenceAssetIds: [],
      // ENG-409: the real loader always returns these, and the renderer persists them so an
      // ai_reference variant exports by its semantic assignment rather than by array position.
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-7', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-7',
      method: 'ai_reference',
      status: params.status,
      imageUrls: params.imageUrls,
    }))

    let inFlight = 0
    let maxInFlight = 0
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const uploadedPaths: string[] = []
    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string) => {
        uploadedPaths.push(path)
        return { error: null }
      }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-7',
      serviceClient,
      expectedWorkspaceId: 'workspace-7',
      referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(7)
    expect(result.total).toBe(7)
    expect(result.imageUrls).toHaveLength(7)
    // Order preserved even though slides render concurrently.
    for (let index = 0; index < 7; index += 1) {
      expect(result.imageUrls[index]).toContain(`slide-${index + 1}.png`)
    }

    // Every slide went through the default model with the 7-slide budget — no browser involved.
    expect(generateImageMock).toHaveBeenCalledTimes(7)
    const expectedBudget = carouselAiPerSlideBudgetMs(7, 'gpt-image-2.5-flare')
    for (const call of generateImageMock.mock.calls) {
      expect(call[0]).toMatchObject({
        model: 'gpt-image-2.5-flare',
        budgetMs: expectedBudget,
        // ENG-527 — the production on-switch. Dropping this line still passes every describer
        // test, because those call generateGraphicImage with the flag set by hand.
        describeStyleReferences: true,
        // ENG-863 — the production on-switch for the smaller story picture; the painter's own
        // tests set it by hand, so only this line fails if the renderer stops passing it.
        contentReferenceMaxEdgePx: CAROUSEL_PAINTER_STORY_PICTURE_MAX_EDGE_PX,
      })
      // ENG-616 — the prompt is a function of the rung that runs, so a fallback on another vendor
      // is told its own canvas. Resolved here for the primary, as the ladder resolves it.
      expect(typeof call[0].prompt).toBe('function')
      const prompt = call[0].prompt('gpt-image-2.5-flare')
      expect(prompt).toContain('STYLE controls visual language only')
      expect(prompt).not.toContain('STRUCTURED GUIDANCE')
      // GPT Image paints 3:4 and the renderer keeps the central 4:5. The prompt names that trim.
      expect(prompt).toContain('3:4 portrait, 1080 x 1440 pixels')
      expect(prompt).toContain('1080 x 1350')
      expect(prompt).toContain('trimmed after you paint')
      // A model that can paint 4:5 is told the delivered canvas, with nothing trimmed.
      const fallbackPrompt = call[0].prompt('nano-banana-pro')
      expect(fallbackPrompt).toContain('1080 x 1350 pixels (4:5 portrait)')
      expect(fallbackPrompt).not.toContain('trimmed after you paint')
    }
    expect(maxInFlight).toBeLessThanOrEqual(CAROUSEL_AI_PAINT_CONCURRENCY)
    expect(maxInFlight).toBeGreaterThan(1)

    // ENG-848 — story pictures in the context loader are single-rung GPT Image 2.5 Flare at 1K
    // (was Seedream Lite) — never the auto ladder whose GPT-Image-2 rung burned ~45s/slide timing
    // out (2026-08-14 live probe), and no second model behind it.
    expect(loadContextMock).toHaveBeenCalledWith(
      'run-7',
      serviceClient,
      'workspace-7',
      expect.objectContaining({ contentAssetModel: 'gpt-image-2.5-flare', contentAssetResolution: '1K' }),
    )
    expect(loadContextMock.mock.calls.find((call) => call[0] === 'run-7')?.[3]).not.toHaveProperty('contentAssetFallbackModels')

    expect(completeVariantMock).toHaveBeenCalledTimes(1)
    expect(createVariantMock).toHaveBeenCalledWith(expect.objectContaining({
      promptVersion: 'carousel-ai-raw-reference-v8',
    }))
    expect(completeVariantMock.mock.calls[0][0]).toMatchObject({
      status: 'needs_review',
      renderMetadata: expect.objectContaining({
        generation_strategy: 'raw_reference_first',
        guidance_mode: 'raw',
        requested_model: 'gpt-image-2.5-flare',
        // ENG-711 — what the normalization cut, on the record.
        slides: expect.arrayContaining([expect.objectContaining({ provider_aspect: '3:4', crop_px: 45 })]),
      }),
      qaSnapshot: expect.objectContaining({ reasonCodes: expect.arrayContaining(['generated_figure_refused']) }),
    })
    // ENG-720 — the refused slide's record carries the code on the slide AND the asset's own verdict.
    const refusedSlide = (completeVariantMock.mock.calls[0][0].renderMetadata as { slides: Array<Record<string, unknown>> }).slides[2]
    expect(refusedSlide.reason_codes).toContain('generated_figure_refused')
    expect(refusedSlide.content_asset).toMatchObject({
      asset_type: 'typographic_fallback',
      reason_codes: ['generated_figure_refused'],
      // ENG-723 — the record says WHY the ban applied: the deck names a person, this slide did not.
      figure_ban: 'piece',
      figure_check: { status: 'figure', what: 'silhouette at a podium' },
    })
    // …and the painter for that slide was told the ban.
    const refusedPrompt = (generateImageMock.mock.calls.find((call) => (call[0].prompt as (m: string) => string)('gpt-image-2.5-flare').includes('Headline 3'))?.[0].prompt as (m: string) => string)('gpt-image-2.5-flare')
    expect(refusedPrompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
    expect(completeVariantMock.mock.calls[0][0]).toMatchObject({
    })
  })
})

/**
 * ENG-454 — a slide that fails keeps its place in the URL array.
 *
 * `imageUrls: urls.filter(Boolean)` compacted the array, so every slide after a failure inherited
 * the NEXT slide's picture. Proven on prod variant 52c13615 (slides 1, 2 and 5 failed):
 *
 *   image_urls[0] → slide-3.png
 *   image_urls[1] → slide-4.png
 *
 * Two slides rendered successfully and neither appeared where it belonged. `ContentDetailPanel`
 * pairs by index (`variant.imageUrls[index]`), so the operator saw finished pictures under the
 * wrong headlines — which is exactly why a failed render "reads as a styling bug" rather than as a
 * failure. The pictures were not missing; they were in the wrong places.
 *
 * The `select_content_render_variant` migration already documents the contract this restores:
 * "renderers now return a POSITION-ALIGNED url array, so a withheld slide arrives here as ''. This
 * is what refuses it." Compacting also disabled that guard, because the '' entries it looks for
 * were deleted before the row was written — so one change repairs both.
 */
describe('ENG-454 — a failed slide keeps its position', () => {
  function harness(failPositions: number[]) {
    const total = 5
    const slides: CarouselRenderSlide[] = Array.from({ length: total }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))

    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-454', contentOutputId: 'output-454', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
          accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides,
      } as unknown as CarouselRenderInput,
      styleReferenceAssetIds: [],
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-454', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-454', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))

    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    let call = 0
    generateImageMock.mockImplementation(async () => {
      // Slides render concurrently, so a call cannot know its own position. Fail by CALL ORDER and
      // let the assertions read the stored filenames, which are what actually encode the slide.
      call += 1
      await new Promise((resolve) => setTimeout(resolve, 1))
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string) => {
        const position = Number(path.match(/slide-(\d+)\.png/)?.[1])
        // Fail at UPLOAD, which is inside the same per-slide try/catch as the generation.
        return failPositions.includes(position)
          ? { error: { message: `refused slide ${position}` } }
          : { error: null }
      }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    return { serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient, total }
  }

  it('leaves a gap where a slide failed instead of shifting the rest up', async () => {
    const { serviceClient } = harness([2])

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    const urls = completeVariantMock.mock.calls.at(-1)![0].imageUrls as string[]
    expect(urls).toHaveLength(5)
    expect(urls[1]).toBe('')
    // The surviving slides sit at their OWN index — this is the whole defect.
    expect(urls[0]).toContain('slide-1.png')
    expect(urls[2]).toContain('slide-3.png')
    expect(urls[3]).toContain('slide-4.png')
    expect(urls[4]).toContain('slide-5.png')
  })

  it('reproduces prod variant 52c13615 — three failures, and nothing shifts', async () => {
    const { serviceClient } = harness([1, 2, 5])

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    const urls = completeVariantMock.mock.calls.at(-1)![0].imageUrls as string[]
    expect(urls).toEqual([
      '',
      '',
      expect.stringContaining('slide-3.png'),
      expect.stringContaining('slide-4.png'),
      '',
    ])
  })

  // ENG-616 — the plan reaches the ladder and the record, and the caller's deadline sizes it.
  it('a deck of five under a known deadline hands the ladder its fallback and the budget that carries it, and records both', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await renderAiReferenceCarouselForRun({
        runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
        // The manual route: 600 s. What is left is capped at the 240 s the plan always had.
        deadlineAt: now + 600_000,
      })
    } finally {
      clock.mockRestore()
    }

    expect(generateImageMock).toHaveBeenCalledTimes(5)
    for (const call of generateImageMock.mock.calls) {
      expect(call[0]).toMatchObject({ model: 'gpt-image-2.5-flare', budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
    }
    expect(completeVariantMock.mock.calls.at(-1)![0]).toMatchObject({
      renderMetadata: expect.objectContaining({
        per_slide_budget_ms: 225_000,
        provider_ladder: ['gpt-image-2.5-flare', 'nano-banana-pro'],
        provider_window_ms: 240_000,
        // ENG-722 — the stage before the painter is on the record beside the painter's window.
        context_load_ms: 0,
        content_stage: null,
      }),
    })
    // ENG-722 — the same deadline reaches the content-picture stage, so it takes its share.
    expect(loadContextMock).toHaveBeenCalledWith(
      'run-454', serviceClient, 'ws-454',
      expect.objectContaining({ contentAssetModel: 'gpt-image-2.5-flare', deadlineAt: now + 600_000 }),
    )
  })

  it('ENG-722 — what the content stage was given and did reaches the record, and a picture it skipped puts its slide in review', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    const stage = {
      windowMs: 120_000, perPictureBudgetMs: 60_000, stageDeadlineAt: now + 120_000, waves: 1, pictures: 5, skippedOutOfTime: 1, elapsedMs: 98_000,
      pictureMs: [61_000, 58_000, 60_500, 59_000, 0],
      // ENG-808 — each picture's reference time, null for the one never started.
      pictureReferencesMs: [6_100, 5_900, 6_000, 5_800, null],
    }
    const context = await loadContextMock()
    loadContextMock.mockResolvedValueOnce({
      ...context,
      contentStage: stage,
      input: {
        ...context.input,
        slides: context.input.slides.map((slide: CarouselRenderSlide, index: number) => index === 4
          ? { ...slide, asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: ['content_picture_out_of_time'], rationale: "This picture's share of the render's time was 14 s, below the 45 s a generation needs, so none was started." } }
          : slide),
      },
    })
    try {
      await renderAiReferenceCarouselForRun({
        runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
        deadlineAt: now + 600_000,
      })
    } finally {
      clock.mockRestore()
    }
    const completed = completeVariantMock.mock.calls.at(-1)![0]
    // The record's own casing, and the stage's cost apart from the whole load's.
    expect(completed.renderMetadata).toMatchObject({
      content_stage: {
        window_ms: 120_000, per_picture_budget_ms: 60_000, waves: 1, pictures: 5, skipped_out_of_time: 1, elapsed_ms: 98_000,
        picture_ms: [61_000, 58_000, 60_500, 59_000, 0],
        picture_references_ms: [6_100, 5_900, 6_000, 5_800, null],
      },
    })
    const skipped = (completed.renderMetadata as { slides: Array<Record<string, unknown>> }).slides[4]
    expect(skipped.reason_codes).toContain('content_picture_out_of_time')
    expect(skipped.content_asset).toMatchObject({ reason_codes: ['content_picture_out_of_time'], rationale: expect.stringContaining('was 14 s') })
    expect(completed.qaSnapshot.reasonCodes).toContain('content_picture_out_of_time')
  })

  it('ENG-856 — a slide text-only by "no illustrations" is named in the summary, reviewed, and painted with no picture', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()
    const context = await loadContextMock()
    loadContextMock.mockResolvedValueOnce({
      ...context,
      noIllustrations: true,
      input: {
        ...context.input,
        slides: context.input.slides.map((slide: CarouselRenderSlide, index: number) => index === 1 || index === 3
          ? { ...slide, resolvedImageUrl: undefined, asset: { assetType: 'typographic_fallback', reasonCode: 'exact_event_photo_unavailable', reasonCodes: ['no_real_photo_text_only'] } }
          : slide),
      },
    })
    await renderAiReferenceCarouselForRun({ runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw' })
    const completed = completeVariantMock.mock.calls.at(-1)![0]
    expect(completed.renderMetadata).toMatchObject({ no_illustrations: true })
    expect(completed.qaSnapshot.safeSummary.startsWith('No suitable real photo for slides 2 and 4, so they are text-only')).toBe(true)
    expect(completed.qaSnapshot.reasonCodes).toContain('no_real_photo_text_only')
    const slides = (completed.renderMetadata as { slides: Array<Record<string, unknown>> }).slides
    expect(slides[1].reason_codes).toContain('no_real_photo_text_only')
    expect(slides[0].reason_codes).not.toContain('no_real_photo_text_only')
    // The painter was told: no picture of any kind on those two slides, and only on those.
    const prompts = generateImageMock.mock.calls.map((call) => {
      const prompt = (call[0] as { prompt?: unknown }).prompt
      return typeof prompt === 'function' ? String(prompt('gpt-image-2.5-flare')) : String(prompt ?? '')
    })
    expect(prompts.filter((prompt) => prompt.includes('TEXT-ONLY SLIDE — HARD CONSTRAINT'))).toHaveLength(2)
  })

  it('ENG-825 — a failed story picture carries its error class under content_asset, and changes nothing else', async () => {
    const { serviceClient } = harness([])
    const context = await loadContextMock()
    loadContextMock.mockResolvedValueOnce({
      ...context,
      input: {
        ...context.input,
        slides: context.input.slides.map((slide: CarouselRenderSlide, index: number) => index === 2
          ? {
              ...slide,
              asset: {
                assetType: 'typographic_fallback',
                reasonCode: 'ai_generation_failed',
                reasonCodes: ['picture_failed_moderation'],
                pictureFailure: { errorClass: 'moderation', errorDetail: 'Seedream API error 400: OutputImageSensitiveContentDetected', provider: 'byteplus', model: 'seedream', httpStatus: 400 },
              },
            }
          : slide),
      },
    })
    await renderAiReferenceCarouselForRun({ runId: 'run-825', serviceClient, expectedWorkspaceId: 'ws-825', referenceMode: 'raw' })
    const completed = completeVariantMock.mock.calls.at(-1)![0]
    const failed = (completed.renderMetadata as { slides: Array<Record<string, unknown>> }).slides[2]
    expect(failed.content_asset).toMatchObject({
      reason_code: 'ai_generation_failed',
      reason_codes: ['picture_failed_moderation'],
      picture_failure: { error_class: 'moderation', provider: 'byteplus', model: 'seedream', http_status: 400, error_detail: expect.stringContaining('Sensitive') },
    })
    // Recording only: the class is not lifted onto the slide's review codes or the piece's QA.
    expect(failed.reason_codes ?? []).not.toContain('picture_failed_moderation')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('picture_failed_moderation')
  })

  it('a caller with no deadline gets the plan it always had — no fallback, and the record says no window', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    expect(generateImageMock).toHaveBeenCalledTimes(5)
    for (const call of generateImageMock.mock.calls) {
      expect(call[0]).toMatchObject({ model: 'gpt-image-2.5-flare', budgetMs: 180_000, fallbackModels: [] })
    }
    expect(completeVariantMock.mock.calls.at(-1)![0]).toMatchObject({
      renderMetadata: expect.objectContaining({
        per_slide_budget_ms: 180_000,
        provider_ladder: ['gpt-image-2.5-flare'],
        provider_window_ms: null,
      }),
    })
  })

  it('a caller whose deadline is near gets the primary alone on what is left — and the record says so', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()
    // A fixed clock: the window is floored to the second, and the plan is sized after the setup
    // stages, so a real clock would make this assertion depend on how long the mocks took.
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      await renderAiReferenceCarouselForRun({
        runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
        // 160 s to the route's end: a minute of headroom leaves 100 s, below cap + reserve.
        deadlineAt: now + 160_000,
      })
    } finally {
      clock.mockRestore()
    }

    expect(generateImageMock).toHaveBeenCalledTimes(5)
    for (const call of generateImageMock.mock.calls) {
      expect(call[0]).toMatchObject({ budgetMs: 100_000, fallbackModels: [] })
    }
    expect(completeVariantMock.mock.calls.at(-1)![0]).toMatchObject({
      renderMetadata: expect.objectContaining({
        per_slide_budget_ms: 100_000,
        provider_ladder: ['gpt-image-2.5-flare'],
        provider_window_ms: 100_000,
      }),
    })
  })

  it('out of time before painting is a FAILED variant that says so — not a template deck that reads as complete', async () => {
    const { serviceClient } = harness([])
    generateImageMock.mockClear()
    const now = 1_760_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const result = await renderAiReferenceCarouselForRun({
        runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
        // 30 s to the deadline: inside the minute of headroom, nothing left to paint with.
        deadlineAt: now + 30_000,
      })
      expect(result.ok).toBe(false)
    } finally {
      clock.mockRestore()
    }
    expect(generateImageMock).not.toHaveBeenCalled()
    expect(completeVariantMock.mock.calls.at(-1)![0]).toMatchObject({
      status: 'failed',
      qaSnapshot: expect.objectContaining({ reasonCodes: ['ai_reference_setup_failed'], stage: 'out_of_time_before_painting' }),
      renderMetadata: expect.objectContaining({ error_stage: 'out_of_time_before_painting' }),
    })
  })

  it('a slide painted by the FALLBACK that then fails downstream is recorded against its painter, with the rungs before it', async () => {
    // Slide 1 fails at UPLOAD — after the ladder returned. Every slide was painted by Nano after
    // GPT timed out, so the rescued slide's record must name Nano, with GPT's failure in front.
    const { serviceClient } = harness([1])
    generateImageMock.mockClear()
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => ({
      bytes: onePixelPng,
      model: 'nano-banana-pro',
      fellBackFrom: [{ model: 'gpt-image-2.5-flare', error: 'OpenRouter timed out' }],
      referenceTrace: [],
    }))

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    const slides = (completeVariantMock.mock.calls.at(-1)![0].renderMetadata as { slides: Array<Record<string, unknown>> }).slides
    const rescued = slides.find((slide) => Array.isArray(slide.fell_back_from) && (slide.fell_back_from as unknown[]).length === 2)
    expect(rescued?.fell_back_from).toEqual([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter timed out' },
      { model: 'nano-banana-pro', error: expect.stringContaining('refused slide 1') },
    ])
    // …and every slide Nano painted after GPT fell says so where the QA surface reads: its reason codes.
    const painted = slides.filter((slide) => slide.model === 'nano-banana-pro')
    expect(painted).toHaveLength(4)
    for (const slide of painted) expect(slide.reason_codes).toContain('provider_fallback')
  })

  it('a complete render is unchanged — no empty entries, no behaviour change', async () => {
    // The regression guard. Every carousel where nothing fails must look exactly as it does today.
    const { serviceClient, total } = harness([])

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    const urls = completeVariantMock.mock.calls.at(-1)![0].imageUrls as string[]
    expect(urls).toHaveLength(total)
    expect(urls.some((url) => url === '')).toBe(false)
    urls.forEach((url, index) => expect(url).toContain(`slide-${index + 1}.png`))
  })

  // ENG-806 — the render's own clock, per slide and for the whole variant: `updated_at` keeps
  // moving after the render (selection, edits), so it cannot say how long a render took.
  it('ENG-806 — records where each slide\'s time went, the ladder\'s rungs, and the render\'s start, finish and phases', async () => {
    const { serviceClient } = harness([3])
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => {
      // ENG-1876 — waits twice the floor asserted below: a timer can fire ~1 ms early against
      // Date.now(), so a 5 ms wait measured 4 ms on a busy CI runner and failed the ≥ 5 check.
      await new Promise((resolve) => setTimeout(resolve, 10))
      return {
        bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [],
        timings: { referencesMs: 12, rungs: [{ model: 'gpt-image-2.5-flare', ms: 40, outcome: 'painted' }] },
      }
    })

    await renderAiReferenceCarouselForRun({
      runId: 'run-454', serviceClient, expectedWorkspaceId: 'ws-454', referenceMode: 'raw',
    })

    const metadata = completeVariantMock.mock.calls.at(-1)![0].renderMetadata as {
      timings: { total_ms: number; painting_ms: number }
      slides: Array<Record<string, unknown>>
    }
    expect(metadata.timings).toMatchObject({
      started_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      finished_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      total_ms: expect.any(Number),
      context_load_ms: expect.any(Number),
      setup_ms: expect.any(Number),
      painting_ms: expect.any(Number),
    })
    expect(metadata.timings.painting_ms).toBeGreaterThanOrEqual(5)
    expect(metadata.timings.total_ms).toBeGreaterThanOrEqual(metadata.timings.painting_ms)

    // A slide that shipped: every step it ran has a time, and the ladder's rungs ride along.
    const shipped = metadata.slides[0]
    // ENG-2244 — with the references' own time and the checks' between the paint and the upload.
    expect(shipped.timing_ms).toEqual({
      wait: expect.any(Number), references: 12, paint: expect.any(Number), normalize: expect.any(Number),
      checks: expect.any(Number), upload: expect.any(Number), rescue: null, total: expect.any(Number),
      // ENG-2244 (27 Nov) — no deadline, so no allowance for the style examples: no wait recorded.
      references_wait: null,
    })
    const shippedTiming = shipped.timing_ms as { paint: number; total: number }
    expect(shippedTiming.paint).toBeGreaterThanOrEqual(5)
    expect(shippedTiming.total).toBeGreaterThanOrEqual(shippedTiming.paint)
    expect(shipped.ladder_timing).toEqual({ references_ms: 12, rungs: [{ model: 'gpt-image-2.5-flare', ms: 40, outcome: 'painted' }] })

    // A slide whose upload failed after painting went to the template: its rescue is timed too.
    expect(metadata.slides[2].timing_ms).toMatchObject({ paint: expect.any(Number), upload: expect.any(Number), rescue: expect.any(Number) })
  })
})

/**
 * ENG-615 — a slide the image model refuses (or fails to render) falls back to the brand template,
 * so the piece completes instead of being thrown away over one slide.
 *
 * Measured on prod 2026-09-11 (THR, task 6d88f579): GPT Image 2 returned a 400 "rejected by the
 * safety system" for the Dan Schneider / Quiet-on-Set slide; slide 1 rendered fine and was
 * discarded with it, and the card reported "no rendered images". The whole card was lost over one
 * slide a safety filter would not draw. The fallback renders that slide with satori instead — the
 * refused prompt never leaves the provider that refused it.
 */
describe('ENG-615 — a refused slide falls back to the HTML template', () => {
  const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')

  function harness() {
    const slides: CarouselRenderSlide[] = Array.from({ length: 2 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))

    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-615', contentOutputId: 'output-615', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
          accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
          brandMarkUrl: 'https://storage.example/logo.png',
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides,
      } as unknown as CarouselRenderInput,
      styleReferenceAssetIds: [],
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-615', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-615', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))
    // This file has no beforeEach; clear the call history the earlier blocks accumulated so the
    // per-test count assertions below are about THIS render.
    composeFallbackMock.mockReset()
    composeFallbackMock.mockResolvedValue({ composite: onePixelPng, background: onePixelPng })

    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    return { serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient }
  }

  const lastVariant = () => completeVariantMock.mock.calls.at(-1)![0]
  const slideMeta = () => (lastVariant().qaSnapshot.slides as Array<Record<string, unknown>>)

  it('ENG-1910 — a refused slide with no STYLE reference of its own is not painted again (nothing to blur)', async () => {
    const { serviceClient } = harness()
    let call = 0
    generateImageMock.mockImplementation(async () => {
      call += 1
      if (call === 1) throw Object.assign(new Error('rejected by the safety system'), { name: 'GraphicModerationError', model: 'gpt-image-2.5-flare' })
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
    expect(generateImageMock.mock.calls.filter((args) => (args[0] as { usageTag?: string }).usageTag === 'carousel.refusal-repaint')).toHaveLength(0)
    expect(slideMeta().filter((slide) => slide.model === 'html')).toHaveLength(1)
  })

  it('ENG-1910 — a refused raw slide is painted once more by the model that refused, with STYLE\'s words blurred, and kept when that paint passes', async () => {
    const { serviceClient } = harness()
    // The slide has a STYLE reference to blur (an example given for this piece).
    const base = await (loadContextMock as unknown as () => Promise<Record<string, unknown>>)()
    loadContextMock.mockResolvedValue({ ...base, adHocStyleReferenceUrls: ['https://storage.example/example.png'] })
    let call = 0
    generateImageMock.mockImplementation(async () => {
      call += 1
      if (call === 1) {
        throw Object.assign(new Error('rejected by the safety system'), { name: 'GraphicModerationError', model: 'gpt-image-2.5-flare' })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const result = await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
    expect(result.ok).toBe(true)
    expect(slideMeta().filter((slide) => slide.model === 'html')).toHaveLength(0)
    expect(composeFallbackMock).not.toHaveBeenCalled()
    const repaints = generateImageMock.mock.calls.map((args) => args[0] as { usageTag?: string; model?: string; fallbackModels?: string[]; maskReferenceText?: unknown }).filter((options) => options.usageTag === 'carousel.refusal-repaint')
    expect(repaints).toHaveLength(1)
    expect(repaints[0]).toMatchObject({ model: 'gpt-image-2.5-flare', fallbackModels: [] })
    expect(repaints[0].maskReferenceText).toBeDefined()
    expect(slideMeta().some((slide) => (slide.reason_codes as string[]).includes('image_model_refused_repainted'))).toBe(true)
  })

  it('ENG-1910 — the cover (no deck anchor yet) refused twice still falls back: no deck-only paint without a deck', async () => {
    const { serviceClient } = harness()
    const base = await (loadContextMock as unknown as () => Promise<Record<string, unknown>>)()
    loadContextMock.mockResolvedValue({ ...base, adHocStyleReferenceUrls: ['https://storage.example/example.png'] })
    let call = 0
    generateImageMock.mockImplementation(async (options: { usageTag?: string }) => {
      call += 1
      if (call === 1 || options?.usageTag === 'carousel.refusal-repaint') {
        throw Object.assign(new Error('rejected by the safety system'), { name: 'GraphicModerationError', model: 'gpt-image-2.5-flare' })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
    expect(generateImageMock.mock.calls.filter((args) => (args[0] as { usageTag?: string }).usageTag === 'carousel.refusal-repaint-deck')).toHaveLength(0)
    expect(slideMeta()[0].model).toBe('html')
  })

  it('completes the piece, keeps the good slide, and marks the refused one as an html fallback', async () => {
    const { serviceClient } = harness()
    // The first slide to call is refused on content-safety grounds; the other renders normally.
    let call = 0
    // ENG-1910 — the refused slide's one words-blurred repaint is refused too: the template rescue follows.
    generateImageMock.mockImplementation(async (options: { usageTag?: string }) => {
      call += 1
      if (call === 1 || options?.usageTag === 'carousel.refusal-repaint') {
        throw Object.assign(new Error('rejected by the safety system'), {
          name: 'GraphicModerationError',
          model: 'gpt-image-2.5-flare',
        })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    // The whole point: complete, not failed, with both positions filled.
    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(2)
    expect(lastVariant().status).toBe('needs_review')
    const urls = lastVariant().imageUrls as string[]
    expect(urls.every((url) => url.length > 0)).toBe(true)

    // Exactly one slide is the template fallback; it names the cause and the provider that refused.
    const html = slideMeta().filter((slide) => slide.model === 'html')
    expect(html).toHaveLength(1)
    expect(html[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'image_model_refused']))
    expect(html[0].fell_back_from).toEqual([{ model: 'gpt-image-2.5-flare', error: 'rejected by the safety system' }])
    // ENG-2133 — the cause as one countable word, and what was thrown.
    expect(html[0]).toMatchObject({ fallback_cause: 'safety_refusal', fallback_detail: 'rejected by the safety system' })
    expect(composeFallbackMock).toHaveBeenCalledTimes(1)

    // The variant advertises the fallback at the SUMMARY level, where the QA panel and publish gate
    // read it, and mixes the model so a reviewer sees it is not a pure AI render.
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('html_fallback')
    expect(lastVariant().model).toBe('mixed')

    // The clean background is persisted for the Canva export, one entry for the one fallback slide.
    const layoutMetrics = lastVariant().renderMetadata.layout_metrics as Array<{ backgroundUrl: string }>
    expect(layoutMetrics).toHaveLength(1)
    expect(layoutMetrics[0].backgroundUrl).toContain('-bg.png')
    // ENG-2064 — nothing painted in: the export keeps its panel.
    expect(layoutMetrics[0]).not.toHaveProperty('textBackdropPainted')
  })

  describe('ENG-2231 PR B — a likeness its model refused gets ONE other model', () => {
    const refused = (model = 'gpt-image-2.5-flare') => Object.assign(new Error('rejected by the safety system'), { name: 'GraphicModerationError', model })
    // ENG-616 — the painter's prompt is a function of the rung that runs.
    const promptOf = (options: { prompt?: unknown }) => String(typeof options?.prompt === 'function' ? (options.prompt as (model: string) => string)('gpt-image-2.5-flare') : options?.prompt ?? '')
    const isSlide2 = (options: { prompt?: unknown }) => promptOf(options).includes('Headline 2')
    const likenessTag = (options: { usageTag?: string }) => options?.usageTag === 'carousel_likeness_second_model'

    /** Slide 2 shows Mattar Al Tayer's likeness (no real photo of him passed); slide 1 is an ordinary slide. */
    async function likenessDeck() {
      const harnessed = harness()
      // This block has no beforeEach: the counts below are about THIS render only.
      generateImageMock.mockClear()
      const base = await (loadContextMock as unknown as () => Promise<{ input: CarouselRenderInput } & Record<string, unknown>>)()
      const slides = base.input.slides.map((slide) => slide.position === 2
        ? { ...slide, asset: { ...slide.asset, assetType: 'typographic_fallback', reasonCodes: ['photo_desk_no_photo_artwork', 'ai_person_likeness'], personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' } } }
        : slide)
      loadContextMock.mockResolvedValue({ ...base, input: { ...base.input, slides } })
      return harnessed
    }

    it('Flare refuses slide 2: Nano Banana Pro alone paints it, it stays held, and the record names both', async () => {
      const { serviceClient } = await likenessDeck()
      generateImageMock.mockImplementation(async (options: { usageTag?: string; prompt?: unknown }) => {
        if (likenessTag(options)) return { bytes: onePixelPng, model: 'nano-banana-pro', fellBackFrom: [], referenceTrace: [] }
        if (isSlide2(options)) throw refused()
        return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      })
      await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
      const seconds = generateImageMock.mock.calls.map((args) => args[0] as { usageTag?: string; model?: string; fallbackModels?: string[] }).filter(likenessTag)
      expect(seconds).toHaveLength(1)
      expect(seconds[0]).toMatchObject({ model: 'nano-banana-pro', fallbackModels: [] })
      const slide2 = slideMeta().find((slide) => slide.position === 2)!
      expect(slide2.model).not.toBe('html')
      expect(slide2.likeness_model_fallback).toEqual({ refused_by: 'gpt-image-2.5-flare', made_by: 'nano-banana-pro' })
      expect(slide2.reason_codes).toContain('ai_person_likeness')
      expect(slide2.reason_codes).not.toContain('ai_person_likeness_refused')
      expect(lastVariant().qaSnapshot.reasonCodes).toContain('ai_person_likeness')
    })

    it('both models refuse: the template slide shows no person, with the refusal note and no likeness hold', async () => {
      const { serviceClient } = await likenessDeck()
      generateImageMock.mockImplementation(async (options: { usageTag?: string; prompt?: unknown }) => {
        if (likenessTag(options)) throw refused('nano-banana-pro')
        if (isSlide2(options)) throw refused()
        return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      })
      await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
      const slide2 = slideMeta().find((slide) => slide.position === 2)!
      expect(slide2.model).toBe('html')
      expect(slide2.reason_codes).toEqual(expect.arrayContaining(['image_model_refused', 'ai_person_likeness_refused']))
      expect(slide2.reason_codes).not.toContain('ai_person_likeness')
      expect(lastVariant().qaSnapshot.reasonCodes).not.toContain('ai_person_likeness')
      // The template drew the slide without the likeness.
      const rescued = composeFallbackMock.mock.calls.map((args) => (args[0] as { slide: CarouselRenderSlide }).slide).find((slide) => slide.position === 2)!
      expect(rescued.asset.personLikeness).toBeUndefined()
      expect(rescued.asset.figureBan).toBe('slide')
    })

    it('an ordinary slide refused: never a second model (ENG-615 unchanged)', async () => {
      const { serviceClient } = await likenessDeck()
      generateImageMock.mockImplementation(async (options: { usageTag?: string; prompt?: unknown }) => {
        if (!isSlide2(options) && !likenessTag(options)) throw refused()
        return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      })
      await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
      expect(generateImageMock.mock.calls.filter((args) => likenessTag(args[0] as { usageTag?: string }))).toHaveLength(0)
      expect(slideMeta().find((slide) => slide.position === 1)!.model).toBe('html')
    })
  })

  it('ENG-2064: records that the template background already carries the backdrop for its words', async () => {
    const { serviceClient } = harness()
    composeFallbackMock.mockResolvedValue({ composite: onePixelPng, background: onePixelPng, textBackdropPainted: true })
    let call = 0
    generateImageMock.mockImplementation(async (options: { usageTag?: string }) => {
      call += 1
      if (call === 1 || options?.usageTag === 'carousel.refusal-repaint') {
        throw Object.assign(new Error('rejected by the safety system'), { name: 'GraphicModerationError', model: 'gpt-image-2.5-flare' })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw' })
    const layoutMetrics = lastVariant().renderMetadata.layout_metrics as Array<Record<string, unknown>>
    expect(layoutMetrics).toHaveLength(1)
    expect(layoutMetrics[0]).toMatchObject({ textBackdropPainted: true })
  })

  it('still marks the variant html_fallback when only the cosmetic background upload fails', async () => {
    // ⚠ The publish hold reads the SUMMARY html_fallback code. If it were keyed on the clean-bg
    // upload (a separate, cosmetic write), a transient bg failure would drop the code and
    // auto-publish an unreviewed template slide. Keyed on `models.has('html')` instead.
    harness()
    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string) =>
        path.includes('-bg.png') ? { error: { message: 'bg upload blipped' } } : { error: null },
      ),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient
    let call = 0
    // ENG-1910 — the refused slide's one words-blurred repaint is refused too: the template rescue follows.
    generateImageMock.mockImplementation(async (options: { usageTag?: string }) => {
      call += 1
      if (call === 1 || options?.usageTag === 'carousel.refusal-repaint') {
        throw Object.assign(new Error('rejected by the safety system'), {
          name: 'GraphicModerationError', model: 'gpt-image-2.5-flare',
        })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    // The fallback happened and the summary says so, even though no clean background was stored.
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('html_fallback')
    expect(lastVariant().renderMetadata.layout_metrics).toBeUndefined()
  })

  it('falls back on a transport failure too, marking it a render failure not a refusal', async () => {
    const { serviceClient } = harness()
    let call = 0
    generateImageMock.mockImplementation(async () => {
      call += 1
      if (call === 1) throw new Error('The operation was aborted due to timeout')
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    const html = slideMeta().filter((slide) => slide.model === 'html')
    expect(html).toHaveLength(1)
    expect(html[0].reason_codes).toContain('html_fallback')
    expect(html[0].reason_codes).toContain('ai_reference_render_failed')
    expect(html[0].reason_codes).not.toContain('image_model_refused')
    // The requested model is what failed on a transport error, not a refusing provider.
    expect(html[0].fell_back_from).toEqual([{ model: 'gpt-image-2.5-flare', error: 'The operation was aborted due to timeout' }])
    // ENG-2133 — a timeout is the render's time budget.
    expect(html[0]).toMatchObject({ fallback_cause: 'render_time_budget', fallback_detail: 'The operation was aborted due to timeout' })
  })

  it('ENG-2244 — a slide that ran out of time on its references says how long they ran, and why it is a template', async () => {
    const { serviceClient } = harness()
    const { withLadderReport } = await import('@/lib/ai/graphic-ladder-report')
    let call = 0
    generateImageMock.mockClear()
    generateImageMock.mockImplementation(async () => {
      call += 1
      if (call === 1) {
        throw withLadderReport(
          new Error('Selected image model gpt-image-2.5-flare failed: gpt-image-2.5-flare references exceeded the image budget'),
          { timings: { referencesMs: null, rungs: [{ model: 'gpt-image-2.5-flare', ms: 180_000, outcome: 'failed' }] }, referencesUnfinishedAfterMs: 180_000 },
        )
      }
      return {
        bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [],
        timings: { referencesMs: 30_000, rungs: [{ model: 'gpt-image-2.5-flare', ms: 70_000, outcome: 'painted' }] },
        ...(call === 2 ? { referencesReduced: { from: 4, to: 3 } } : {}),
      }
    })

    await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    const slides = slideMeta()
    const html = slides.filter((slide) => slide.model === 'html')
    expect(html).toHaveLength(1)
    expect(html[0].fallback_cause).toBe('references_budget')
    expect(html[0].timing_ms).toMatchObject({ references: 180_000, paint: expect.any(Number), checks: null, rescue: expect.any(Number) })
    expect(html[0].ladder_timing).toEqual({
      references_ms: null,
      rungs: [{ model: 'gpt-image-2.5-flare', ms: 180_000, outcome: 'failed' }],
      references_unfinished_after_ms: 180_000,
    })
    // A painted slide records its references' time, and that it was painted from the smaller set.
    const painted = slides.filter((slide) => slide.model === 'gpt-image-2.5-flare')
    for (const slide of painted) expect(slide.timing_ms).toMatchObject({ references: 30_000, checks: expect.any(Number) })
    expect(painted.filter((slide) => slide.references_reduced)).toEqual([expect.objectContaining({ references_reduced: { from: 4, to: 3 } })])

    // Every paint of the render was handed the SAME cache, and its slide's smaller set.
    const options = generateImageMock.mock.calls.map((args) => args[0] as { referenceCache?: unknown; reducedReferences?: { indexes: number[] }; fullReferencesDelayMs?: number })
    expect(options.length).toBeGreaterThan(1)
    expect(new Set(options.map((option) => option.referenceCache)).size).toBe(1)
    expect(options[0].referenceCache).toBeDefined()
    for (const option of options) expect(option.reducedReferences?.indexes).toEqual(expect.any(Array))
    // The staging switch is off here: no paint's full set was delayed.
    expect(options.every((option) => option.fullReferencesDelayMs === undefined)).toBe(true)
  })

  it('ENG-2244 — the staging switch delays the first paints\' full sets, only for its workspace on a preview', async () => {
    const run = async (workspace: string) => {
      const { serviceClient } = harness()
      generateImageMock.mockClear()
      generateImageMock.mockImplementation(async () => ({ bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      await renderAiReferenceCarouselForRun({ runId: 'run-615', serviceClient, expectedWorkspaceId: workspace, referenceMode: 'raw' })
      return generateImageMock.mock.calls.map((args) => (args[0] as { fullReferencesDelayMs?: number; budgetMs?: number }))
    }
    vi.stubEnv('A47_FORCE_SLOW_REFERENCES_WORKSPACE', 'ws-615')
    try {
      vi.stubEnv('VERCEL_ENV', 'production')
      expect((await run('ws-615')).every((option) => option.fullReferencesDelayMs === undefined)).toBe(true)
      vi.stubEnv('VERCEL_ENV', 'preview')
      expect((await run('ws-other')).every((option) => option.fullReferencesDelayMs === undefined)).toBe(true)
      const forced = await run('ws-615')
      expect(forced.length).toBeGreaterThan(0)
      for (const option of forced) expect(option.fullReferencesDelayMs).toBe(option.budgetMs)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('records EVERY rung the ladder reached when all of them failed on availability (ENG-616)', async () => {
    const { serviceClient } = harness()
    const { GraphicLadderExhaustedError } = await import('@/lib/ai/generate-graphic-image')
    let call = 0
    generateImageMock.mockImplementation(async () => {
      call += 1
      if (call === 1) {
        throw new GraphicLadderExhaustedError([
          { model: 'gpt-image-2.5-flare', error: 'OpenRouter 502' },
          { model: 'nano-banana-pro', error: 'Gemini 503' },
        ])
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    const html = slideMeta().filter((slide) => slide.model === 'html')
    expect(html).toHaveLength(1)
    expect(html[0].reason_codes).not.toContain('image_model_refused')
    expect(html[0].fell_back_from).toEqual([
      { model: 'gpt-image-2.5-flare', error: 'OpenRouter 502' },
      { model: 'nano-banana-pro', error: 'Gemini 503' },
    ])
    // ENG-2133 — the last rung's error is no timeout: the model failed.
    expect(html[0].fallback_cause).toBe('model_error')
  })

  it('leaves a genuine gap when the template rescue ALSO fails', async () => {
    const { serviceClient } = harness()
    composeFallbackMock.mockRejectedValue(new Error('satori exploded'))
    let call = 0
    // ENG-1910 — the refused slide's one words-blurred repaint is refused too: the template rescue follows.
    generateImageMock.mockImplementation(async (options: { usageTag?: string }) => {
      call += 1
      if (call === 1 || options?.usageTag === 'carousel.refusal-repaint') {
        throw Object.assign(new Error('rejected by the safety system'), {
          name: 'GraphicModerationError', model: 'gpt-image-2.5-flare',
        })
      }
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-615', serviceClient, expectedWorkspaceId: 'ws-615', referenceMode: 'raw',
    })

    expect(result.ok).toBe(false)
    expect(lastVariant().status).toBe('failed')
    const failed = slideMeta().filter((slide) => slide.status === 'failed')
    expect(failed).toHaveLength(1)
    expect(failed[0].reason_codes).toEqual(['ai_reference_render_failed', 'image_model_refused'])
    expect(failed[0].fallback_error).toBe('satori exploded')
    // No template background was persisted for a slide that never rendered.
    expect(lastVariant().renderMetadata.layout_metrics).toBeUndefined()
  })
})

/**
 * ENG-712 — every painted slide is read back, the crop follows the words, and a word past the
 * safe area sends the slide to the template.
 *
 * ENG-711 told GPT Image the truth about its 3:4 canvas and measured no change: the model keeps a
 * margin of its own (45–56 px above ITS bottom edge, told 54 or 113). The words were lost in OUR
 * 45/45 centre crop. So: OCR the full provider image, keep the rows that serve the text, then
 * audit what was kept against the slide's safe-area contract.
 */
describe('ENG-712 — painted text is measured and the crop follows the words', () => {
  const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
  /** A 3:4 provider image, as GPT Image returns; scales to 1080x1440, the slide itself (ENG-1591). */
  const threeByFourPng = () => sharp({ create: { width: 30, height: 40, channels: 3, background: '#123456' } }).png().toBuffer()

  /** One recognition with the given word boxes, in the coordinates of the SCALED provider image. */
  const recognition = (words: Array<{ text: string; y0: number; y1: number; x0?: number; x1?: number; confidence?: number }>) => ({
    data: {
      blocks: [{
        confidence: 90,
        paragraphs: [{
          confidence: 90,
          text: words.map((w) => w.text).join(' '),
          bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 },
          lines: [{
            text: words.map((w) => w.text).join(' '),
            words: words.map((w) => ({
              text: w.text,
              confidence: w.confidence ?? 95,
              bbox: { x0: w.x0 ?? 90, y0: w.y0, x1: w.x1 ?? 600, y1: w.y1 },
            })),
          }],
        }],
      }],
    },
  })

  function harness(slideCount = 1) {
    const slides: CarouselRenderSlide[] = Array.from({ length: slideCount }, (_, index) => ({
      position: index + 1,
      kind: 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-712', contentOutputId: 'output-712', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
          accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides,
      } as unknown as CarouselRenderInput,
      styleReferenceAssetIds: [],
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-712', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-712', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))
    composeFallbackMock.mockReset()
    composeFallbackMock.mockResolvedValue({ composite: onePixelPng, background: onePixelPng })
    ocrRecognizeMock.mockReset()
    ocrRecognizeMock.mockResolvedValue({ data: { blocks: null } })
    ocrWarmUpMock.mockClear()
    ocrTerminateMock.mockClear()

    const uploaded = new Map<string, Buffer>()
    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string, bytes: Buffer) => {
        uploaded.set(path, bytes)
        return { error: null }
      }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({
        data: { publicUrl: `https://storage.example/${path}` },
      })),
      createSignedUrl: vi.fn(),
    }
    return { serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient, uploaded }
  }

  const lastVariant = () => completeVariantMock.mock.calls.at(-1)![0]
  const slideMeta = () => (lastVariant().qaSnapshot.slides as Array<Record<string, unknown>>)
  const render = (serviceClient: SupabaseClient) => renderAiReferenceCarouselForRun({
    runId: 'run-712', serviceClient, expectedWorkspaceId: 'ws-712', referenceMode: 'raw',
  })

  it('keeps the bottom rows when the words are at the bottom, and the slide passes', async () => {
    const { serviceClient, uploaded } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    // The ENG-711 shape: the last line ends low on the provider canvas. A centre crop would leave
    // it inside the margin; a window slid down leaves room — and the headline higher up leaves
    // room to spare, so the window is free to slide.
    ocrRecognizeMock.mockResolvedValue(recognition([
      { text: 'HEADLINE', y0: 1000, y1: 1080 },
      { text: 'body', y0: 1180, y1: 1230 },
    ]))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    const [slide] = slideMeta()
    expect(slide.model).toBe('gpt-image-2.5-flare')
    expect(slide.reason_codes).toContain('text_inside_safe_area')
    expect(slide.reason_codes).not.toContain('exact_copy_ocr_pending')
    expect(slide.text_geometry).toMatchObject({
      status: 'inside_safe_area',
      words: 2,
      provider_px: { width: 1080, height: 1440 },
      crop_range_px: 90,
    })
    // GPT paints 1440. The kept window is the central 1350, and these words sit inside it.
    const geometry = slide.text_geometry as { crop_offset_px: number; gaps_px: { bottom: number; top: number } }
    expect(geometry.crop_offset_px).toBe(90)
    expect(geometry.gaps_px.bottom).toBe(1440 - 1230)
    const delivered = uploaded.get('CarouselVariants/run-712/variant-712/slide-1.png')
    expect(delivered).toBeDefined()
    const meta = await sharp(delivered!).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
    // ENG-711's record stays; the summary now says the text was measured inside.
    expect(slide).toMatchObject({ provider_aspect: '3:4', crop_px: 45 })
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('text_inside_safe_area')
    expect(lastVariant().qaSnapshot.reasonCodes).not.toContain('exact_copy_ocr_pending')
    // OCR was read on the FULL provider image, before any row was dropped.
    const [recognised] = ocrRecognizeMock.mock.calls[0] as unknown as [Buffer]
    const recognisedMeta = await sharp(recognised).metadata()
    expect([recognisedMeta.width, recognisedMeta.height]).toEqual([1080, 1440])
    expect(ocrWarmUpMock).toHaveBeenCalledTimes(1)
    expect(ocrTerminateMock).toHaveBeenCalledTimes(1)
  })

  it('sends a slide whose word is past the safe area on every window to the template', async () => {
    const { serviceClient, uploaded } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    // Words at BOTH ends of the provider canvas: no window keeps both clear of the edge — one of
    // them is within 20 px of it on every offset.
    ocrRecognizeMock.mockResolvedValue(recognition([
      { text: 'TOP', y0: 10, y1: 60 },
      { text: 'economically', y0: 1380, y1: 1435 },
    ]))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    expect(result.rendered).toBe(1)
    const [slide] = slideMeta()
    expect(slide.model).toBe('html')
    expect(slide.reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'text_outside_safe_area']))
    expect(slide.fell_back_from).toEqual([
      { model: 'gpt-image-2.5-flare', error: expect.stringContaining('painted text left the safe area') },
    ])
    expect(slide.fallback_cause).toBe('text_outside_safe_area')
    expect(slide.text_geometry).toMatchObject({ status: 'outside_safe_area' })
    expect((slide.text_geometry as { offenders: unknown[] }).offenders.length).toBeGreaterThan(0)
    // The painted slide is kept beside the row as evidence, never as the slide.
    expect(slide.painted_url).toBe('https://storage.example/CarouselVariants/run-712/variant-712/slide-1-painted.png')
    expect(uploaded.has('CarouselVariants/run-712/variant-712/slide-1-painted.png')).toBe(true)
    expect(uploaded.get('CarouselVariants/run-712/variant-712/slide-1.png')).toBe(onePixelPng)
    expect(composeFallbackMock).toHaveBeenCalledTimes(1)
    // The summary carries both, where the routine publish hold reads them.
    expect(lastVariant().qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['html_fallback', 'text_outside_safe_area']))
    // The painting model DID paint (and was paid); the row says so alongside the template.
    expect(lastVariant().model).toBe('mixed')
  })

  it('ENG-2387 — keeps the paint when the only word at the edge is not the copy, and redraws it when that word is', async () => {
    const copy = [
      { text: 'Headline', y0: 300, y1: 380 },
      { text: 'Body', y0: 500, y1: 540, x1: 180 }, { text: 'copy', y0: 500, y1: 540, x0: 200, x1: 280 },
      { text: 'for', y0: 500, y1: 540, x0: 300, x1: 350 }, { text: 'slide', y0: 500, y1: 540, x0: 370, x1: 460 },
    ]
    const strayAt = async (text: string, more: Parameters<typeof recognition>[0] = []) => {
      const { serviceClient } = harness()
      // No one-digit word: OCR can't count one, and such copy keeps the old rule.
      const context = await loadContextMock()
      Object.assign(context.input.slides[0], { headline: 'Headline', body: 'Body copy for slide.' })
      loadContextMock.mockResolvedValue(context)
      generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
      ocrRecognizeMock.mockResolvedValue(recognition([...copy, ...more, { text, y0: 700, y1: 716, x0: 1000, x1: 1080, confidence: 56 }]) as never)
      await render(serviceClient)
      return slideMeta()[0]
    }

    const kept = await strayAt('xz')
    expect(kept.model).toBe('gpt-image-2.5-flare')
    expect(kept.reason_codes).not.toContain('text_outside_safe_area')
    expect(kept.reason_codes).toContain('text_inside_margin')
    expect(kept.text_geometry).toMatchObject({ offenders: [{ text: 'xz', edge: 'right', notCopy: true }] })
    expect(composeFallbackMock).not.toHaveBeenCalled()

    const redrawn = await strayAt('Headl')
    expect(redrawn.model).toBe('html')
    expect(redrawn.fallback_cause).toBe('text_outside_safe_area')

    // The reason names the copy word past the edge, never the stray one beside it.
    const both = await strayAt('xz', [{ text: 'Headline', y0: 900, y1: 940, x0: 900, x1: 1078 }])
    expect((both.fell_back_from as Array<{ error: string }>)[0].error).toBe('painted text left the safe area: "Headline" 52px past the right')
  })

  it('ships the painted slide flagged when the template rescue ALSO fails, rather than a hole', async () => {
    const { serviceClient, uploaded } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    ocrRecognizeMock.mockResolvedValue(recognition([{ text: 'TOP', y0: 10, y1: 60 }, { text: 'BOTTOM', y0: 1380, y1: 1435 }]))
    composeFallbackMock.mockRejectedValue(new Error('satori exploded'))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    const [slide] = slideMeta()
    expect(slide.model).toBe('gpt-image-2.5-flare')
    expect(slide.status).toBe('needs_review')
    expect(slide.reason_codes).toEqual(expect.arrayContaining(['text_outside_safe_area', 'html_fallback_failed']))
    expect(slide.fallback_error).toBe('satori exploded')
    expect(uploaded.get('CarouselVariants/run-712/variant-712/slide-1.png')).not.toBe(onePixelPng)
    // No template slide, so no html_fallback — but the summary still says a word is outside.
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('text_outside_safe_area')
    expect(lastVariant().qaSnapshot.reasonCodes).not.toContain('html_fallback')
  })

  it('keeps a painted slide whose last line is whole but inside the margin, and says so', async () => {
    const { serviceClient } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    // The last body line sits 40 px above the provider's bottom edge. The kept window slides
    // down so that line stays 40 px above the delivered slide's edge.
    ocrRecognizeMock.mockResolvedValue(recognition([
      { text: 'HEADLINE', y0: 900, y1: 980 },
      { text: 'VIEWS.', y0: 1350, y1: 1400 },
    ]))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    const [slide] = slideMeta()
    expect(slide.model).toBe('gpt-image-2.5-flare')
    expect(slide.reason_codes).toContain('text_inside_margin')
    expect(slide.reason_codes).not.toContain('html_fallback')
    expect(slide.text_geometry).toMatchObject({ status: 'inside_margin', crop_offset_px: 90 })
    expect((slide.text_geometry as { gaps_px: { bottom: number } }).gaps_px.bottom).toBe(40)
    expect(composeFallbackMock).not.toHaveBeenCalled()
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('text_inside_margin')
    expect(lastVariant().qaSnapshot.reasonCodes).not.toContain('text_inside_safe_area')
  })

  it('a slide OCR could not read is centre-cropped to 4:5, still marked pending', async () => {
    const { serviceClient } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    ocrRecognizeMock.mockRejectedValue(new Error('OCR disabled for the rest of this batch: tesseract recognize exceeded 45000ms'))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    const [slide] = slideMeta()
    expect(slide.model).toBe('gpt-image-2.5-flare')
    expect(slide.reason_codes).toEqual(expect.arrayContaining(['exact_copy_ocr_pending', 'text_geometry_unmeasured']))
    expect(slide.text_geometry).toMatchObject({
      status: 'unmeasured',
      crop_offset_px: 45,
      error: expect.stringContaining('recognize exceeded'),
    })
    expect(composeFallbackMock).not.toHaveBeenCalled()
    expect(lastVariant().qaSnapshot.reasonCodes).toContain('exact_copy_ocr_pending')
  })

  it('a brand word in the margin does not fail the slide', async () => {
    const { serviceClient } = harness()
    generateImageMock.mockResolvedValue({ bytes: await threeByFourPng(), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
    ocrRecognizeMock.mockResolvedValue(recognition([
      { text: 'Example', y0: 1400, y1: 1430, x0: 40, x1: 200 },   // the brand name, in the bottom-left corner
      { text: 'body', y0: 1100, y1: 1150 },
    ]))

    const result = await render(serviceClient)

    expect(result.ok).toBe(true)
    const [slide] = slideMeta()
    expect(slide.model).toBe('gpt-image-2.5-flare')
    expect(slide.text_geometry).toMatchObject({ status: 'inside_safe_area', words: 1, brand_words: 1 })
  })
})

describe('ENG-803 — the logo the brand placed is stamped on the painted slide', () => {
  async function run(logoPlacement: unknown, logoAvailable = true) {
    const red = await sharp({ create: { width: 200, height: 200, channels: 4, background: '#ff0000' } }).png().toBuffer()
    downloadLogoMock.mockImplementation(async () => (logoAvailable ? { base64: red.toString('base64'), mimeType: 'image/png' } : null))
    const white = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#ffffff' } }).png().toBuffer()
    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-803', contentOutputId: 'output-803', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888', accent: '#0a8',
          headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
          brandMarkUrl: 'https://storage.example/logo.png', logoPlacement,
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides: [{ position: 1, kind: 'cover', headline: 'Headline', body: 'Body.', asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } }],
      } as unknown as CarouselRenderInput,
      styleReferenceAssetIds: [], subjectRequirements: [], semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-803', status: 'rendering' })
    completeVariantMock.mockImplementation(async (p: { status: string; imageUrls: string[] }) => ({ id: 'variant-803', status: p.status, imageUrls: p.imageUrls }))
    generateImageMock.mockResolvedValue({ bytes: white, model: 'seedream', fellBackFrom: [], referenceTrace: [] })
    const uploads = new Map<string, Buffer>()
    const storageApi = {
      upload: vi.fn(async (path: string, body: Buffer) => { uploads.set(path, body); return { error: null } }),
      getPublicUrl: vi.fn((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    await renderAiReferenceCarouselForRun({
      runId: 'run-803', serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient,
      expectedWorkspaceId: 'ws-803', referenceMode: 'raw', imageModel: 'seedream',
    })
    const slidePng = [...uploads.entries()].find(([path]) => path.endsWith('slide-1.png'))![1]
    const raw = await sharp(slidePng).raw().toBuffer({ resolveWithObject: true })
    const isRed = (x: number, y: number) => {
      const i = (y * raw.info.width + x) * raw.info.channels
      return raw.data[i] > 200 && raw.data[i + 1] < 80
    }
    const slide = (completeVariantMock.mock.calls.at(-1)![0].renderMetadata as { slides: Array<Record<string, unknown>> }).slides[0]
    const refs = (generateImageMock.mock.calls.at(-1)![0] as { referenceLabels: string[] }).referenceLabels
    return { isRed, slide, refs }
  }

  it('stamps the real logo in the chosen corner and never sends it to the painter', async () => {
    const { isRed, slide, refs } = await run({ position: 'bottom-left', size: 'small' })
    // Small bottom-left box on the 1080x1350 slide: x 43–151, y 1188–1296; the square logo hugs the left.
    expect(isRed(60, 1240)).toBe(true)
    // Nothing in the old top-right default spot.
    expect(isRed(1000, 100)).toBe(false)
    expect(refs).not.toContain('logo')
    expect(slide.reason_codes).toContain('workspace_logo_stamped')
    expect(slide.reason_codes).not.toContain('workspace_logo_missing')
  })

  it('ENG-1501 — without a setting the brand\'s own file is still stamped (the corner mark), never sent to the painter', async () => {
    const { isRed, refs, slide } = await run(null)
    expect(isRed(60, 1320)).toBe(false)
    // The corner default (x 0.82–0.96, y 0.04–0.16 of the slide).
    expect(isRed(960, 130)).toBe(true)
    expect(refs).not.toContain('logo')
    expect(slide.reason_codes).toContain('workspace_logo_stamped')
    expect(slide.reference_manifest).toMatchObject({ logo_stamped: true, logo_placement: 'corner' })
  })

  it('ENG-1501 review — with no setting, a logo file that cannot be fetched is left to the painter as before, never dropped', async () => {
    const { refs, slide } = await run(null, false)
    expect(refs).toContain('logo')
    expect(slide.reason_codes).not.toContain('workspace_logo_stamped')
    expect(slide.reason_codes).not.toContain('workspace_logo_stamp_failed')
  })

  describe('ENG-2376 — words of the copy under the logo that the whole-slide read missed', () => {
    const readOf = (words: Array<{ text: string; x0: number; y0: number; x1: number; y1: number }>) => ({
      data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [{ text: '', words: words.map(({ text, ...bbox }) => ({ text, confidence: 92, bbox })) }] }] }] },
    })
    const BODY = { text: 'Body', x0: 300, y0: 700, x1: 500, y1: 740 }
    const HEADLINE = { text: 'Headline', x0: 300, y0: 500, x1: 800, y1: 600 }
    /** `whole`: what the whole slide reads; `closeUps`: what each close read round a logo reads, in order: a word over the logo, or nothing. */
    const stampWith = async (whole: Array<typeof BODY>, closeUps: Array<string | null>) => {
      const left = [...closeUps]
      let reads = 0
      ocrRecognizeMock.mockReset()
      ocrRecognizeMock.mockImplementation((async (image: Buffer) => {
        const { width = 0, height = 0 } = await sharp(image).metadata()
        if (width === 1080) return readOf(whole)
        // The logo file's own wordmark.
        if (width === 1024) return readOf([])
        reads += 1
        const text = left.shift() ?? null
        return readOf(text ? [{ text, x0: width * 0.1, y0: height / 3, x1: width * 0.6, y1: height }] : [])
      }) as never)
      const result = await run({ position: 'bottom-left', size: 'small' })
      return { ...result, reads, summary: completeVariantMock.mock.calls.at(-1)![0] as { qaSnapshot: { reasonCodes: string[] } } }
    }
    const inFirstCorner = (result: { isRed: (x: number, y: number) => boolean }) => result.isRed(60, 1240)

    it('moves the logo to a corner read clear, and holds nothing', async () => {
      // The close read round the bottom-left corner finds the headline; the next corner's two reads find nothing.
      const result = await stampWith([BODY], ['Headline', null, null])
      expect(inFirstCorner(result)).toBe(false)
      expect(result.slide.logo_stamp).toMatchObject({ moved_off_text: true })
      expect(result.slide.reason_codes).not.toContain('logo_over_words')
      expect(result.reads).toBe(3)
    })

    it('a headline along the whole foot, missed in all three places there: the logo goes to a free corner at the top, and the slide keeps what was read', async () => {
      const result = await stampWith([BODY], ['Headline', 'Headline', 'Headline', null, null])
      expect(result.isRed(60, 100)).toBe(true)
      expect(result.slide.reason_codes).not.toContain('logo_over_words')
      expect(result.slide.logo_stamp).toMatchObject({
        moved_off_text: true,
        words_check: { status: 'moved', unread: 1, places: [{ result: 'words', words: ['Headline'] }, { result: 'words' }, { result: 'words' }, { left: 43, top: 54, result: 'no_words_read' }] },
      })
    })

    it('the wider read finds a word the close one cut', async () => {
      const result = await stampWith([BODY], [null, 'Headline'])
      expect(inFirstCorner(result)).toBe(false)
    })

    it('no corner clear: the logo stays where it was, and the slide is held for a person', async () => {
      const result = await stampWith([BODY], Array.from({ length: 12 }, () => 'Headline'))
      expect(inFirstCorner(result)).toBe(true)
      expect(result.slide.logo_stamp).toMatchObject({ moved_off_text: false, words_check: { status: 'held' } })
      expect(result.slide.reason_codes).toContain('logo_over_words')
      expect(result.summary.qaSnapshot.reasonCodes).toContain('logo_over_words')
    })

    it('every copy word read already: nothing is read again, and the logo stays', async () => {
      const result = await stampWith([HEADLINE, BODY], ['Headline'])
      expect(result.reads).toBe(0)
      expect(inFirstCorner(result)).toBe(true)
      expect(result.slide.logo_stamp).toMatchObject({ moved_off_text: false })
    })

    it('only a missing word of the copy moves it: a sign, a texture or a word read elsewhere never does', async () => {
      for (const text of ['Bakery', 'Body', 'Head', 'he']) {
        const result = await stampWith([BODY], [text, text])
        expect(inFirstCorner(result), text).toBe(true)
        expect(result.slide.reason_codes, text).not.toContain('logo_over_words')
      }
    })

    it('a word OCR had read under the logo, with no corner free, holds the slide too', async () => {
      // The headline's word lies on the logo's corner; a word across the slide's top and one across its foot leave no other.
      const result = await stampWith([
        { ...HEADLINE, x0: 60, y0: 1290, x1: 170, y1: 1370 }, { ...BODY, x0: 60, y0: 100, x1: 1020, y1: 260 }, { ...BODY, text: 'extra', x0: 400, y0: 1200, x1: 1020, y1: 1370 },
      ], [])
      expect(inFirstCorner(result)).toBe(true)
      expect(result.slide.reason_codes).toContain('logo_over_words')
    })
  })

  it('a logo that cannot be fetched ships the slide unstamped and says so', async () => {
    const { isRed, slide } = await run({ position: 'bottom-left', size: 'small' }, false)
    expect(isRed(60, 1320)).toBe(false)
    expect(slide.reason_codes).toContain('workspace_logo_stamp_failed')
  })
})

// ENG-808 — the painter's style references are prepared while the photo search runs: the context
// loader is asked to warm them in this render's reference mode, every slide's ladder is handed that
// warm-up, the manifests use the URLs it warmed (never signed a second time), and the record shows
// the overlap.
describe('ENG-808 — the painter takes the references warmed during the photo search', () => {
  it('asks for the warm-up, hands it to every slide, builds the manifests from its URLs, and records the overlap', async () => {
    completeVariantMock.mockClear()
    generateImageMock.mockClear()
    loadContextMock.mockClear()
    const slides: CarouselRenderSlide[] = Array.from({ length: 3 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    const signed = ['https://kit.example/s1.png?token=a', 'https://kit.example/s2.png?token=b']
    const referencePrewarm = {
      warm: vi.fn(), take: vi.fn(),
      snapshot: () => ({ references: 2, startedAt: 1_000, finishedAt: 9_000 }),
    }
    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-808', contentOutputId: 'output-808', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
          accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides,
      } as unknown as CarouselRenderInput,
      // Two selected style assets. The client below has no database: signing them again would throw.
      styleReferenceAssetIds: ['asset-1', 'asset-2'],
      signedStyleReferenceUrls: signed,
      referencePrewarm,
      photoSearch: { startedAt: 2_000, endedAt: 31_000 },
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-808', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-808', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    generateImageMock.mockImplementation(async () => ({ bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-808', serviceClient, expectedWorkspaceId: 'ws-808', referenceMode: 'raw',
    })

    expect(result.ok).toBe(true)
    expect(loadContextMock.mock.calls[0][3]).toMatchObject({ prewarmPainterReferences: { referenceMode: 'raw' } })
    expect(generateImageMock).toHaveBeenCalledTimes(3)
    for (const call of generateImageMock.mock.calls) {
      expect(call[0].referencePrewarm).toBe(referencePrewarm)
      // Each slide's style reference is one of the URLs the warm-up prepared.
      expect(signed).toContain(call[0].referenceImageUrls[0])
      expect(call[0].referenceLabels[0]).toBe('style')
    }
    const metadata = completeVariantMock.mock.calls.at(-1)![0].renderMetadata as { timings: Record<string, unknown> }
    expect(metadata.timings).toMatchObject({
      references_prewarm_count: 2,
      references_prewarm_ms: 8_000,
      photo_search_ms: 29_000,
      references_prewarm_start_vs_photo_search_start_ms: -1_000,
      references_prewarm_end_vs_photo_search_end_ms: -22_000,
    })
  })
})

// ENG-2244 (27 Nov) — Andre: wait longer for the style examples rather than paint without them. Under a
// deadline with time to spare, a slide waits for the render's shared preparation of its STYLE example
// BEFORE its paint clock starts: the ladder is called once the example is ready, with its whole budget.
describe('ENG-2244 — a slide waits for its style examples before its paint clock starts', () => {
  it('calls the ladder only once the example is prepared, with the plan budget untouched, and records the wait', async () => {
    completeVariantMock.mockClear()
    generateImageMock.mockClear()
    loadContextMock.mockClear()
    const slides: CarouselRenderSlide[] = Array.from({ length: 3 }, (_, index) => ({
      position: index + 1,
      kind: index === 0 ? 'cover' : 'body',
      headline: `Headline ${index + 1}`,
      body: `Body copy for slide ${index + 1}.`,
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as CarouselRenderSlide))
    const signed = ['https://kit.example/s1.png?token=a']
    let preparedAt = 0
    const prepared = new Promise((resolve) => setTimeout(() => {
      preparedAt = Date.now()
      resolve({ image: { base64: 'eA==', mimeType: 'image/png' }, trace: { index: 0, label: 'style', status: 'loaded' } })
    }, 400))
    const referencePrewarm = {
      warm: vi.fn(), take: vi.fn(() => prepared),
      snapshot: () => ({ references: 1, startedAt: 1_000, finishedAt: null }),
    }
    loadContextMock.mockResolvedValue({
      input: {
        runId: 'run-2244', contentOutputId: 'output-2244', width: 1080, height: 1350,
        theme: {
          background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
          accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
        },
        styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slides,
      } as unknown as CarouselRenderInput,
      styleReferenceAssetIds: ['asset-1'],
      signedStyleReferenceUrls: signed,
      referencePrewarm,
      photoSearch: { startedAt: 2_000, endedAt: 31_000 },
      subjectRequirements: [],
      semanticAssignments: [],
      imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    })
    createVariantMock.mockResolvedValue({ id: 'variant-2244', status: 'rendering' })
    completeVariantMock.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
      id: 'variant-2244', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
    }))
    const onePixelPng = Buffer.from(ONE_PIXEL_PNG.split(',')[1], 'base64')
    const calledAt: number[] = []
    generateImageMock.mockImplementation(async () => {
      calledAt.push(Date.now())
      return { bytes: onePixelPng, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-2244', serviceClient, expectedWorkspaceId: 'ws-2244', referenceMode: 'raw',
      // A 600 s lease: the painter's 240 s window, with time to spare for the examples.
      deadlineAt: Date.now() + 600_000,
    })

    expect(result.ok).toBe(true)
    // Slides 2..n (painted after the cover) paint only once their examples are ready, never while
    // those are still preparing.
    expect(calledAt).toHaveLength(3)
    for (const at of calledAt.slice(1)) expect(at).toBeGreaterThanOrEqual(preparedAt)
    expect(referencePrewarm.take).toHaveBeenCalledWith(signed[0], 'style', true)
    const metadata = completeVariantMock.mock.calls.at(-1)![0].renderMetadata as { per_slide_budget_ms: number; deck_anchor: { enabled: boolean }; slides: Array<{ timing_ms: { references_wait: number | null } }> }
    // The paint keeps its whole plan budget: the wait came out of the deadline's spare, not out of it.
    for (const call of generateImageMock.mock.calls) expect(call[0].budgetMs).toBe(metadata.per_slide_budget_ms)
    // Review — the anchoring cover has no allowance: slides 2..n wait for it on a clock sized for a cover
    // that paints at once. They waited for their own examples instead.
    expect(metadata.deck_anchor.enabled).toBe(true)
    expect(metadata.slides[0].timing_ms.references_wait).toBeNull()
    expect(metadata.slides[1].timing_ms.references_wait).toBeGreaterThan(100)
  })
})

describe('ENG-983 — a repaint knows the photos its kept slides show', () => {
  it('names each KEPT slide\'s placed photo, never a repainted slide\'s or an unplaced search', () => {
    expect(keptSlidePhotoUrls({
      positions: new Set([2]),
      slides: [
        { position: 1, photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/cover.jpg' } },
        { position: 2, photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/repainted.jpg' } },
        { position: 3, photo_desk: { outcome: 'no_photo_passed', considered: 2, rejected: [] } },
        { position: 4 },
        // Kept by an earlier repaint: its off-desk photo travels on the slide record.
        { position: 5, kept_from_variant: 'v-1', kept_photo_url: 'https://cdn.example/older.jpg' },
      ],
      // A real photo placed off the desk on kept slide 4 (no desk record), and the repainted slide 2's.
      photoUrls: [{ position: 4, imageUrl: 'https://cdn.example/inset.jpg' }, { position: 2, imageUrl: 'https://cdn.example/repainted.jpg' }],
    })).toEqual(['https://cdn.example/cover.jpg', 'https://cdn.example/older.jpg', 'https://cdn.example/inset.jpg'])
  })
})

describe('ENG-1379 — the slide that ships is read again when its paint read no words', () => {
  const contract = paintedTextSafeArea({ protectedRegions: [] })
  const painted: PaintedTextGeometry = {
    status: 'no_text_detected', words: 0, brand_words: 1, gaps_px: null, offenders: [],
    crop_offset_px: 45, crop_range_px: 90, crop_slack_px: 0, provider_px: { width: 1080, height: 1440 }, measured_ms: 698,
  }
  const words = (list: Array<[string, number, number, number, number]>) => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1350 }, lines: [{ text: '', words: list.map(([text, x0, y0, x1, y1]) => ({ text, confidence: 92, bbox: { x0, y0, x1, y1 } })) }] }] }] } })
  const slide = async () => sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#202020' } }).png().toBuffer()

  it('measures the composite, keeping the paint\'s crop', async () => {
    // The photo's texture read as words ("il", "Za)", "150" on the delivered slide) is not the copy.
    const ocr = { recognize: vi.fn().mockResolvedValue(words([['il', 2, 2, 30, 30], ['“More', 100, 1080, 300, 1160], ['landmarks', 320, 1080, 700, 1160], ['150', 1040, 1300, 1078, 1348]])) }
    const geometry = await remeasureShippedSlide({ png: await slide(), ocr: ocr as never, contract, brandTokens: new Set(['a47']), copy: 'More than landmarks', geometry: painted })
    expect(geometry).toMatchObject({ status: 'inside_safe_area', words: 2, crop_offset_px: 45, crop_range_px: 90, provider_px: { width: 1080, height: 1440 }, read_from: 'shipped_slide' })
    expect(geometry!.measured_ms).toBeGreaterThanOrEqual(698)
  })

  it('leaves the paint\'s geometry standing when the composite reads none of the copy, OCR fails, or there is no OCR', async () => {
    const png = await slide()
    const copy = 'More than landmarks'
    expect(await remeasureShippedSlide({ png, ocr: { recognize: vi.fn().mockResolvedValue(words([['il', 2, 2, 30, 30]])) } as never, contract, brandTokens: new Set(), copy, geometry: painted })).toBeNull()
    expect(await remeasureShippedSlide({ png, ocr: { recognize: vi.fn().mockResolvedValue({ data: { blocks: null } }) } as never, contract, brandTokens: new Set(), copy, geometry: painted })).toBeNull()
    expect(await remeasureShippedSlide({ png, ocr: { recognize: vi.fn().mockRejectedValue(new Error('ocr down')) } as never, contract, brandTokens: new Set(), copy, geometry: painted })).toBeNull()
    expect(await remeasureShippedSlide({ png, ocr: null, contract, brandTokens: new Set(), copy, geometry: painted })).toBeNull()
  })
})

describe('ENG-1893 — a kept slide\'s further panel photos are kept off the repainted slides too', () => {
  it('names the kept slide\'s extra photos with its main one', () => {
    expect(keptSlidePhotoUrls({
      positions: new Set([2]),
      slides: [
        { position: 1, photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/still-1.jpg', extra_photos: [{ candidate_id: 'video-still-2', image_url: 'https://cdn.example/still-2.jpg', source_url: 'https://youtu.be/v?t=2' }] } },
        { position: 2, photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/repainted.jpg', extra_photos: [{ candidate_id: 'video-still-3', image_url: 'https://cdn.example/still-3.jpg', source_url: 'https://youtu.be/v?t=3' }] } },
      ],
    })).toEqual(['https://cdn.example/still-1.jpg', 'https://cdn.example/still-2.jpg'])
  })
})

/** ENG-2133 — every template slide records why it is one, as one word a query can count. */
describe('htmlFallbackCause (ENG-2133)', () => {
  const failed = (error: string) => htmlFallbackCause('ai_reference_render_failed', [{ error: 'an earlier rung' }, { error }])
  it.each([
    ['text_outside_safe_area', 'text_outside_safe_area'],
    ['painted_photoreal_text_only', 'photoreal_rejected'],
    ['photo_style_unread_text_only', 'photo_check_failed'],
    ['end_card_template_after_word_check', 'end_card_word_check'],
    ['photo_placed_in_template', 'kept_real_photo'],
    ['image_model_refused', 'safety_refusal'],
    ['something_new', 'unknown'],
  ])('%s → %s', (causeCode, cause) => {
    expect(htmlFallbackCause(causeCode, [{ error: 'references exceeded the image budget' }])).toBe(cause)
  })
  it('a failed render reads its LAST error: the references budget, any other timeout, else the model', () => {
    expect(failed('references exceeded the image budget')).toBe('references_budget')
    expect(failed('gpt-image-2.5-flare exceeded the image budget')).toBe('render_time_budget')
    expect(failed('The operation was aborted due to timeout')).toBe('render_time_budget')
    expect(failed('skipped: out of time budget')).toBe('render_time_budget')
    expect(failed('OpenRouter Image API error: 502')).toBe('model_error')
    expect(failed('upload failed: bucket unavailable')).toBe('model_error')
    expect(htmlFallbackCause('ai_reference_render_failed', [])).toBe('model_error')
  })
  it('ENG-2244 — both shapes of the references error map to references_budget', () => {
    // The one-model wrapper the older records carry (production, the 7 days to 23 Nov).
    const old = 'Selected image model gpt-image-2.5-flare failed: gpt-image-2.5-flare references exceeded the image budget'
    expect(isReferencesBudgetError(old)).toBe(true)
    expect(htmlFallbackCause('ai_reference_render_failed', [{ error: old }])).toBe('references_budget')
    expect(htmlFallbackCause('ai_reference_render_failed', [{ error: 'gpt-image-2.5-flare references exceeded the image budget' }])).toBe('references_budget')
    expect(isReferencesBudgetError('gpt-image-2.5-flare exceeded the image budget')).toBe(false)
    expect(isReferencesBudgetError('The operation was aborted due to timeout')).toBe(false)
  })
  it('ENG-2244 — references that used up the window, then rungs out of time after them: still the references', () => {
    const references = { error: 'gpt-image-2.5-flare references exceeded the image budget' }
    expect(htmlFallbackCause('ai_reference_render_failed', [references, { error: 'skipped: out of time budget' }])).toBe('references_budget')
    expect(htmlFallbackCause('ai_reference_render_failed', [references, { error: 'The operation was aborted due to timeout' }])).toBe('references_budget')
    // A later rung that failed for its own reason is that reason.
    expect(htmlFallbackCause('ai_reference_render_failed', [references, { error: 'OpenRouter Image API error: 502' }])).toBe('model_error')
    // A timeout with no references failure before it is the render's time.
    expect(htmlFallbackCause('ai_reference_render_failed', [{ error: 'OpenRouter Image API error: 502' }, { error: 'skipped: out of time budget' }])).toBe('render_time_budget')
  })
  it('review — a slide that painted and failed afterwards (OCR, sharp, the upload) is our pipeline, not the model', () => {
    expect(htmlFallbackCause('ai_reference_render_failed', [{ error: 'upload failed: bucket unavailable' }], { afterPaint: true })).toBe('pipeline_error')
    expect(htmlFallbackCause('ai_reference_render_failed', [{ error: 'The operation was aborted due to timeout' }], { afterPaint: true })).toBe('pipeline_error')
    // Every other cause is its own, painted or not.
    expect(htmlFallbackCause('text_outside_safe_area', [], { afterPaint: true })).toBe('text_outside_safe_area')
  })
})

describe('ENG-2446 — a likeness drawn from the person\'s real photo is not held, only when it shipped as that drawing', () => {
  const photo = { url: 'https://store.example/a.jpg', path: 'Graphic/r/likeness-photo-2.jpg', sourceUrl: 'https://news.example/sen', credit: 'Photo: news.example', candidateId: 'visual-search-image-google-2-1' }
  const slides = [{ asset: { assetType: 'ai_fallback', reasonCode: 'x', reasonCodes: ['ai_person_likeness'], personLikeness: { names: ['Rupa Biswas Sen'], depiction: 'drawn', photo } } }] as unknown as CarouselRenderSlide[]
  const painted = (extra: Record<string, unknown> = {}) => ({
    position: 1,
    status: 'needs_review',
    model: 'gpt-image-2',
    reason_codes: ['ai_generated_whole_slide', 'ai_person_likeness'],
    reference_manifest: { entries: [{ role: 'style', source_url: undefined }, { role: 'content', source_url: 'https://news.example/sen' }] },
    content_asset: { reason_code: 'ai_fallback', reason_codes: ['ai_person_likeness'] },
    style_media: { made_picture: { kind: 'artwork', reads_as_photo: false } },
    ...extra,
  })
  const run = (meta: Record<string, unknown>, drawn = new Set([0])) => {
    const records = [meta]
    liftDrawnFromPhotoHolds(records, slides, drawn)
    return records[0]
  }

  it('painted from the photo, as a drawing: the hold becomes the drawn-from-photo note, and the record names the photo', () => {
    const out = run(painted())
    expect(out.reason_codes).toEqual(['ai_generated_whole_slide', 'person_drawn_from_photo'])
    expect(out.content_asset).toEqual({ reason_code: 'photo_redrawn_in_style', reason_codes: ['person_drawn_from_photo'], redraw_source: { web_photo: true, credit: 'Photo: news.example', source_url: 'https://news.example/sen' } })
  })

  it('anything else keeps the hold: not drawn from the photo, repainted without it, read as a photo, photographic, the template, failed', () => {
    for (const meta of [
      painted({ reference_manifest: { entries: [{ role: 'content', source_url: 'https://elsewhere.example/x' }] } }),
      painted({ picture_repaint: { first: ['photoreal'], outcome: 'repainted' } }),
      painted({ reason_codes: ['ai_person_likeness', 'painted_artwork_reads_as_photo'] }),
      painted({ reason_codes: ['ai_person_likeness', 'painted_photoreal_people_or_signs'] }),
      painted({ picture_register: 'photographic' }),
      painted({ model: 'html', reason_codes: ['ai_person_likeness', 'html_fallback'] }),
      painted({ model: 'deck' }),
      painted({ status: 'failed' }),
      // Review of #2885 — its label could not be stamped; its picture check never answered, or read it unsure.
      painted({ reason_codes: ['ai_person_likeness', 'ai_image_label_failed'] }),
      painted({ style_media: { made_picture: { kind: 'artwork', reads_as_photo: null, unread: 'check_failed' } } }),
      painted({ style_media: undefined }),
    ]) {
      expect(run(meta).reason_codes).toContain('ai_person_likeness')
    }
    // A slide the painter did not draw from the photo (not in the set): untouched.
    expect(run(painted(), new Set()).reason_codes).toContain('ai_person_likeness')
  })
})
