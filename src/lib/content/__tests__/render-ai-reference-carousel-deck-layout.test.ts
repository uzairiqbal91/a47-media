// @vitest-environment node
/**
 * ENG-2229 — the deck layout (Andre, 20–21 Nov): the AI supplies only each slide's picture, never its words. Every slide
 * is set in its own style-set template by the compositor, inside slides at one headline and body size and the cover at
 * its own, and each slide is saved as editable layers beside its picture.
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
  rescue: vi.fn(),
  rewrite: vi.fn(),
}))

// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing.
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: vi.fn(async () => ({ status: 'skipped', bySlide: new Map() })) }))
vi.mock('@/lib/content/render-html-carousel', async (original) => ({
  ...(await original<typeof import('@/lib/content/render-html-carousel')>()),
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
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
vi.mock('@/lib/content/carousel-rescue-picture', () => ({
  rescueSlidePicture: (...args: unknown[]) => mocks.rescue(...args),
}))
vi.mock('@/lib/content/carousel-copy-fit', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-copy-fit')>()),
  rewriteCarouselCopyRemembering: (...args: unknown[]) => mocks.rewrite(...args),
}))
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({ worker: null, warmUp: () => {}, terminate: async () => {} }),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: async () => null,
}))

import { NO_REAL_PHOTO_TEXT_ONLY_CODE } from '@/lib/content/carousel-qa-snapshot'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { readDeckLayoutRecord } from '@/lib/content/carousel-deck-layout-record'
import { DECK_HEADLINE_OVERFLOW_CODE, DECK_HEADLINE_SHORTENED_CODE, DECK_NO_PICTURE_CODE, DECK_TYPE_LIMITS } from '@/lib/content/carousel-deck-layout'
import { seedreamCanvaManifestFor } from '@/lib/content/carousel-seedream-canva'
import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'

const dataUrl = async (color: string, width = 1600, height = 1200) =>
  `data:image/png;base64,${(await sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer()).toString('base64')}`

const LONG_HEADLINE = 'Kohli retires from Test cricket after eighteen seasons, three hundred innings and a record nobody may ever match again'

async function deck(slides: Array<Partial<CarouselRenderSlide> & { position: number }>) {
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-d', contentOutputId: 'output-d', width: 1080, height: 1350,
      theme: {
        background: '#101418', surface: '#1b2026', foreground: '#ffffff', muted: '#888888',
        accent: '#f2c230', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: slides.map((slide) => ({
        kind: slide.position === 1 ? 'cover' : 'news',
        headline: `Headline ${slide.position}`,
        body: 'A short line of body copy for the slide.',
        asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' },
        ...slide,
      })) as unknown as CarouselRenderSlide[],
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    subjectRequirements: [],
    semanticAssignments: [],
    articleTitle: 'Kohli retires',
    articleSummary: 'Virat Kohli has retired from Test cricket.',
    brandVoiceBrief: null,
    carouselCopy: { slides: [] },
    imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
  })
}

function storage() {
  const uploaded = new Map<string, Buffer>()
  const api = {
    upload: vi.fn().mockImplementation(async (path: string, bytes: Buffer) => {
      uploaded.set(path, bytes)
      return { error: null }
    }),
    getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
    createSignedUrl: vi.fn(),
  }
  return { uploaded, client: { storage: { from: () => api } } as unknown as SupabaseClient }
}

const render = (client: SupabaseClient) => renderAiReferenceCarouselForRun({
  runId: 'run-d',
  serviceClient: client,
  expectedWorkspaceId: 'workspace-d',
  referenceMode: 'raw',
  deadlineAt: Date.now() + 600_000,
  layout: 'deck',
})

type Completed = {
  status: string
  imageUrls: string[]
  model: string | null
  qaSnapshot: { reasonCodes: string[]; slides: Array<Record<string, unknown>> }
  renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>>; layout_metrics?: Array<Record<string, unknown>> }
}
const completed = () => mocks.completeVariant.mock.calls.at(-1)![0] as Completed

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createVariant.mockResolvedValue({ id: 'variant-d', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
    id: 'variant-d', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
  }))
  mocks.rescue.mockResolvedValue(null)
  mocks.rewrite.mockResolvedValue(null)
})

const photoSlide = async (position: number, colour: string, extra: Partial<CarouselRenderSlide> = {}) => ({
  position, resolvedImageUrl: await dataUrl(colour), asset: { assetType: 'real_photo', reasonCode: 'source_image_relevant' } as never, ...extra,
})

describe('ENG-2229 — a deck-layout render paints no words and keeps each slide\'s template', () => {
  it('no painter call; inside slides share one size, the cover has its own; every slide saved as layers', async () => {
    await deck([
      await photoSlide(1, '#335577'),
      await photoSlide(2, '#775533', { asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic' } as never }),
      { position: 3, headline: 'What comes next', body: 'Selectors meet on Monday to name a new number four.' },
      await photoSlide(4, '#557733', { headline: 'A longer inside headline about the tour', body: 'Two more lines of body copy for this slide.' }),
    ])
    const { uploaded, client } = storage()

    const result = await render(client)

    expect(result.ok).toBe(true)
    expect(mocks.generate).not.toHaveBeenCalled()
    // Slide 3's template (a text card) holds no picture: none is asked for.
    expect(mocks.rescue).not.toHaveBeenCalled()
    for (const n of [1, 2, 3, 4]) {
      expect(await sharp(uploaded.get(`CarouselVariants/run-d/variant-d/slide-${n}.png`)!).metadata()).toMatchObject({ width: 1080, height: 1350 })
      expect(uploaded.has(`CarouselVariants/run-d/variant-d/slide-${n}-bg.png`)).toBe(true)
    }
    expect(uploaded.has('CarouselVariants/run-d/variant-d/slide-1-picture.jpg')).toBe(true)
    const done = completed()
    expect(done.model).toBe('deck')
    expect(done.qaSnapshot.reasonCodes).toContain('compositor_words')
    const record = readDeckLayoutRecord(done.renderMetadata)!
    expect(record.version).toBe(3)
    expect(record.slides.map((slide) => slide.position)).toEqual([1, 2, 3, 4])
    const slides = done.renderMetadata.slides
    expect(slides[0]).toMatchObject({ deck_group: 'cover', headline_font_px: record.cover_headline_px })
    const inside = slides.slice(1)
    expect(inside.every((slide) => slide.deck_group === 'inside')).toBe(true)
    expect(new Set(inside.map((slide) => slide.headline_font_px))).toEqual(new Set([record.headline_px]))
    expect(new Set(inside.filter((slide) => slide.body_font_px !== null).map((slide) => slide.body_font_px))).toEqual(new Set([record.body_px]))
    for (const size of [record.headline_px, record.cover_headline_px!]) expect(size).toBeGreaterThanOrEqual(DECK_TYPE_LIMITS.headlineFloorPx)
    expect(record.body_px).toBeGreaterThanOrEqual(DECK_TYPE_LIMITS.bodyFloorPx)
    for (const n of [1, 2, 3, 4]) {
      const manifest = seedreamCanvaManifestFor(done.renderMetadata, n)!
      expect(manifest.elements.some((element) => element.id === `headline-${n}`)).toBe(true)
    }
  }, 120_000)

  it('a "no illustrations" slide with no photo stays text only, as asked: no picture is drawn and nothing is held', async () => {
    await deck([{ position: 1, kind: 'cover', asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY_CODE] } as never }])
    const { client } = storage()
    await render(client)
    expect(mocks.rescue).not.toHaveBeenCalled()
    expect(completed().qaSnapshot.reasonCodes).not.toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)

  it('a slide whose template holds a picture and that got none is named, so an unattended publish waits for a person', async () => {
    await deck([{ position: 1, kind: 'cover' }, { position: 2 }])
    const { client } = storage()
    await render(client)
    expect(mocks.rescue).toHaveBeenCalledTimes(1)
    expect(completed().renderMetadata.slides[0].reason_codes).toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)

  it('a picture that cannot be read costs that slide its picture, never the deck', async () => {
    await deck([
      { position: 1, kind: 'cover', resolvedImageUrl: `data:image/png;base64,${Buffer.from('not a png').toString('base64')}`, asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } as never },
      { position: 2 },
    ])
    const { client } = storage()
    const result = await render(client)
    expect(result.ok).toBe(true)
    expect(completed().imageUrls.every(Boolean)).toBe(true)
    expect(completed().renderMetadata.slides[0].reason_codes).toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)
})

describe('ENG-2229 — a headline too long for its template box', () => {
  it('gets one rewrite aimed at its own box; the slide shows it, the copy keeps the writer\'s', async () => {
    await deck([{ position: 1, kind: 'cover', headline: 'Kohli retires' }, { position: 2, headline: LONG_HEADLINE }])
    mocks.rewrite.mockResolvedValue({ headline: 'Kohli ends his Test career', body: 'A short line of body copy for the slide.' })
    const { client } = storage()
    await render(client)
    expect(mocks.rewrite).toHaveBeenCalledTimes(1)
    expect(mocks.rewrite.mock.calls[0][1]).toMatchObject({
      reasons: ['headline_overfilled'],
      headlineCapacity: expect.objectContaining({ maxCharacters: expect.any(Number) }),
      slide: expect.objectContaining({ position: 2, headline: LONG_HEADLINE }),
    })
    const slide = completed().renderMetadata.slides[1]
    expect(slide.reason_codes).toContain(DECK_HEADLINE_SHORTENED_CODE)
    expect(slide.drawn_copy).toEqual({ headline: 'Kohli ends his Test career' })
  }, 60_000)

  it('a shorter headline that drops a figure is refused: the slide keeps its words and the template makes room', async () => {
    await deck([{ position: 1, kind: 'cover', headline: 'Kohli retires' }, { position: 2, headline: LONG_HEADLINE }])
    mocks.rewrite.mockResolvedValue({ headline: 'Kohli ends his Test career', body: 'A short line of body copy for the slide.', droppedFigures: ['eighteen'] })
    const { client } = storage()
    await render(client)
    const slide = completed().renderMetadata.slides[1]
    expect(slide.drawn_copy).toBeUndefined()
    expect(slide.reason_codes).toContain(DECK_HEADLINE_OVERFLOW_CODE)
    expect(slide.reason_codes).not.toContain('deck_words_cut')
  }, 60_000)
})

describe('ENG-2229 — a redo of a deck-layout version', () => {
  const sourceClient = (row: Record<string, unknown>, redo: ReturnType<typeof storage>) => {
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in']) chain[method] = () => chain
    chain.maybeSingle = async () => ({ data: row, error: null })
    return { ...redo.client, from: () => chain } as unknown as SupabaseClient
  }

  it('stays in the deck layout at its sizes, keeping the other slides and their layers', async () => {
    await deck([await photoSlide(1, '#335577'), { position: 2 }])
    await render(storage().client)
    const source = completed()
    const sourceRecord = readDeckLayoutRecord(source.renderMetadata)!
    mocks.completeVariant.mockClear()
    mocks.createVariant.mockResolvedValue({ id: 'variant-redo', status: 'rendering' })
    const redo = storage()
    await deck([await photoSlide(1, '#335577'), { position: 2, headline: 'Headline 2, said again' }])
    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-d', serviceClient: sourceClient({ id: 'variant-d', image_urls: source.imageUrls, render_metadata: source.renderMetadata }, redo),
      expectedWorkspaceId: 'workspace-d', referenceMode: 'raw', deadlineAt: Date.now() + 600_000,
      repaint: { sourceVariantId: 'variant-d', positions: [2], artwork: false },
    })
    expect(result.ok).toBe(true)
    expect(mocks.generate).not.toHaveBeenCalled()
    const done = completed()
    expect(done.imageUrls[0]).toBe(source.imageUrls[0])
    const record = readDeckLayoutRecord(done.renderMetadata)!
    expect([record.headline_px, record.body_px]).toEqual([sourceRecord.headline_px, sourceRecord.body_px])
    expect(record.slides[0].manifest).toEqual(sourceRecord.slides[0].manifest)
    expect(done.renderMetadata.slides[1]).toMatchObject({ model: 'deck', headline_font_px: sourceRecord.headline_px })
  }, 120_000)

  it('of a deck from the earlier test layout asks for a full render instead of mixing two looks', async () => {
    await deck([{ position: 1, kind: 'cover' }, { position: 2 }])
    const oldRecord = { deck_layout: { version: 2, headline_px: 70, body_px: 40, slides: [] }, width: 1080, height: 1350, slides: [{ position: 1 }, { position: 2 }] }
    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-d', serviceClient: sourceClient({ id: 'variant-old', image_urls: ['https://a/1.png', 'https://a/2.png'], render_metadata: oldRecord }, storage()),
      expectedWorkspaceId: 'workspace-d', referenceMode: 'raw', deadlineAt: Date.now() + 600_000,
      repaint: { sourceVariantId: 'variant-old', positions: [2], artwork: false },
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/earlier test layout/)
    expect(mocks.generate).not.toHaveBeenCalled()
  }, 60_000)
})
