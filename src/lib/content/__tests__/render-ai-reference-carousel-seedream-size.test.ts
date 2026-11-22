/**
 * ENG-853 — the painted carousel's Seedream rung asked for 1080x1350 (1.46 MP), and Seedream 5.0
 * Lite refuses anything under 3,686,400 px: the last fallback on the ladder could never paint
 * (prod variant d626ef25, 17 Sept: "image size must be at least 3686400 pixels"). It now asks for
 * the slide's shape at twice its size, and the painted slide is scaled down to it. ENG-1591 — the slide
 * is 4:5 (1080x1350), so the size is 2160x2700.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const mocks = vi.hoisted(() => ({
  loadContext: vi.fn(),
  generate: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
}))

// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing.
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: vi.fn(async () => ({ status: 'skipped', bySlide: new Map() })) }))
vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
  composeHtmlFallbackSlide: vi.fn(),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
  GraphicModerationError: class GraphicModerationError extends Error {},
  GraphicLadderExhaustedError: class GraphicLadderExhaustedError extends Error {},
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

import { paintedTextSafeArea } from '@/lib/content/carousel-painted-text'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import {
  CAROUSEL_SEEDREAM_SIZE,
  HEIGHT,
  normalizePaintedSlide,
  renderAiReferenceCarouselForRun,
  WIDTH,
} from '@/lib/content/render-ai-reference-carousel'

/** Seedream 5.0 Lite's floor, from its own refusal. */
const SEEDREAM_LITE_MIN_PIXELS = 3_686_400

const seedreamPaint = () => sharp({ create: { width: 2160, height: 2700, channels: 3, background: '#224466' } }).png().toBuffer()

function deck() {
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-s', contentOutputId: 'output-s', width: 1080, height: 1350,
      theme: {
        background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#888888',
        accent: '#00aa88', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: [{
        position: 1, kind: 'cover', headline: 'Headline 1', body: 'Body copy.',
        asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' },
      } as unknown as CarouselRenderSlide],
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    subjectRequirements: [],
    semanticAssignments: [],
    imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createVariant.mockResolvedValue({ id: 'variant-s', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
    id: 'variant-s', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
  }))
})

describe('ENG-853 — the painted carousel asks Seedream for a size it accepts', () => {
  it('is the slide\'s 4:5 and at least Seedream 5.0 Lite\'s 3,686,400 px — 2160x2700, twice the slide', () => {
    expect(CAROUSEL_SEEDREAM_SIZE).toBe('2160x2700')
    const [width, height] = CAROUSEL_SEEDREAM_SIZE.split('x').map(Number)
    expect(width * height).toBeGreaterThanOrEqual(SEEDREAM_LITE_MIN_PIXELS)
    expect(width / height).toBe(WIDTH / HEIGHT)
  })

  it('every slide\'s ladder is handed that size, whichever rung reaches Seedream', async () => {
    deck()
    mocks.generate.mockResolvedValue({ bytes: await seedreamPaint(), model: 'seedream', fellBackFrom: [], referenceTrace: [] })
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }
    for (const imageModel of ['gpt-image-2.5-flare', 'nano-banana-pro', 'seedream', 'auto'] as const) {
      mocks.generate.mockClear()
      await renderAiReferenceCarouselForRun({
        runId: 'run-s',
        serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient,
        expectedWorkspaceId: 'workspace-s',
        referenceMode: 'raw',
        imageModel,
        deadlineAt: Date.now() + 600_000,
      })
      expect(mocks.generate.mock.calls[0][0]).toMatchObject({ seedreamSize: '2160x2700' })
    }
  }, 120_000)

  it('a 2160x2700 Seedream paint ships as a 1080x1350 slide — scaled down, nothing cropped', async () => {
    deck()
    mocks.generate.mockResolvedValue({ bytes: await seedreamPaint(), model: 'seedream', fellBackFrom: [], referenceTrace: [] })
    const uploaded = new Map<string, Buffer>()
    const storageApi = {
      upload: vi.fn().mockImplementation(async (path: string, bytes: Buffer) => {
        uploaded.set(path, bytes)
        return { error: null }
      }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn(),
    }

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-s',
      serviceClient: { storage: { from: () => storageApi } } as unknown as SupabaseClient,
      expectedWorkspaceId: 'workspace-s',
      referenceMode: 'raw',
      imageModel: 'seedream',
    })

    expect(result.ok).toBe(true)
    const slide = uploaded.get('CarouselVariants/run-s/variant-s/slide-1.png')!
    const meta = await sharp(slide).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
    const record = (mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: { slides: Array<Record<string, unknown>> } })
      .renderMetadata.slides[0]
    expect(record).toMatchObject({
      model: 'seedream',
      provider_aspect: '4:5',
      crop_px: 0,
      text_geometry: expect.objectContaining({ provider_px: { width: 1080, height: 1350 }, crop_offset_px: 0, crop_range_px: 0 }),
    })
  })

  it('the normaliser scales the 2160x2700 picture to exactly the slide', async () => {
    const out = await normalizePaintedSlide({
      bytes: await seedreamPaint(),
      ocr: null,
      contract: paintedTextSafeArea({ protectedRegions: [] }),
      brandTokens: new Set(),
    })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual([WIDTH, HEIGHT])
    expect(out.geometry).toMatchObject({ provider_px: { width: WIDTH, height: HEIGHT }, crop_offset_px: 0 })
  })
})
