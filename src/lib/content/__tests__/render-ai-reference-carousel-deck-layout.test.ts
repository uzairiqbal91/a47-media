// @vitest-environment node
/**
 * ENG-2229 — the deck layout ("option 2"): the AI supplies only each slide's picture, never its words. Every word
 * on every slide is set by the compositor at one headline size and one body size, and each slide is saved as
 * editable layers beside its text-free picture.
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
import { DECK_HEADLINE_SHORTENED_CODE, DECK_NO_PICTURE_CODE } from '@/lib/content/carousel-deck-layout'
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

describe('ENG-2229 — a deck-layout render paints no words', () => {
  it('a real photo, a text-free AI picture and a rescued picture: no painter call, one size, every slide saved as layers', async () => {
    await deck([
      { position: 1, resolvedImageUrl: await dataUrl('#335577'), asset: { assetType: 'real_photo', reasonCode: 'source_image_relevant' } as never },
      { position: 2, resolvedImageUrl: await dataUrl('#775533'), asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic' } as never },
      { position: 3 },
    ])
    mocks.rescue.mockResolvedValue({ kind: 'ai', resolvedImageUrl: await dataUrl('#557733'), asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } })
    const { uploaded, client } = storage()

    const result = await render(client)

    expect(result.ok).toBe(true)
    expect(mocks.generate).not.toHaveBeenCalled()
    // Only the slide with no picture asks for one, and the picture keeps the words' band calm.
    expect(mocks.rescue).toHaveBeenCalledTimes(1)
    expect(mocks.rescue.mock.calls[0][0]).toMatchObject({ slide: expect.objectContaining({ position: 3 }), textBand: { top: 45, bottom: 95 } })
    for (const n of [1, 2, 3]) {
      const slide = uploaded.get(`CarouselVariants/run-d/variant-d/slide-${n}.png`)!
      expect(await sharp(slide).metadata()).toMatchObject({ width: 1080, height: 1350 })
      expect(uploaded.has(`CarouselVariants/run-d/variant-d/slide-${n}-bg.png`)).toBe(true)
      expect(uploaded.has(`CarouselVariants/run-d/variant-d/slide-${n}-picture.png`)).toBe(true)
    }
    const done = completed()
    expect(done.model).toBe('deck')
    expect(done.qaSnapshot.reasonCodes).toContain('compositor_words')
    expect(done.qaSnapshot.reasonCodes).not.toContain('ai_generated_whole_slide')
    expect(done.renderMetadata.expected_count).toBe(3)
    expect(done.renderMetadata.layout).toBe('deck')
    expect(done.renderMetadata.provider_ladder).toBeUndefined()
    const record = readDeckLayoutRecord(done.renderMetadata)!
    expect(record.slides.map((slide) => slide.position)).toEqual([1, 2, 3])
    // One headline size and one body size on every slide.
    const sizes = done.renderMetadata.slides.map((slide) => [slide.headline_font_px, slide.body_font_px])
    expect(new Set(sizes.map((pair) => pair.join('/'))).size).toBe(1)
    expect(sizes[0]).toEqual([record.headline_px, record.body_px])
    expect(done.renderMetadata.slides.every((slide) => slide.model === 'deck')).toBe(true)
    // The editable export finds the layers without any preparation, and every slide has a text-free background.
    for (const n of [1, 2, 3]) {
      const manifest = seedreamCanvaManifestFor(done.renderMetadata, n)!
      expect(manifest.elements.find((element) => element.id === `headline-${n}`)).toMatchObject({ type: 'text', fontSizePx: record.headline_px })
      expect(record.slides[n - 1].picture_url).toBe(`https://storage.example/CarouselVariants/run-d/variant-d/slide-${n}-picture.png`)
    }
    expect(done.renderMetadata.layout_metrics).toEqual(expect.arrayContaining([
      expect.objectContaining({ position: 1, textBackdropPainted: true, backgroundUrl: 'https://storage.example/CarouselVariants/run-d/variant-d/slide-1-bg.png' }),
    ]))
  }, 120_000)

  it('a "no illustrations" slide with no photo stays text only, as asked: no picture is drawn and nothing is held', async () => {
    await deck([{ position: 1, asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [NO_REAL_PHOTO_TEXT_ONLY_CODE] } as never }])
    const { client } = storage()
    await render(client)
    expect(mocks.rescue).not.toHaveBeenCalled()
    expect(completed().qaSnapshot.reasonCodes).not.toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)

  it('a slide that should have a picture and got none is named, so an unattended publish waits for a person', async () => {
    await deck([{ position: 1 }, { position: 2 }])
    const { client } = storage()
    await render(client)
    const done = completed()
    expect(done.qaSnapshot.reasonCodes).toContain(DECK_NO_PICTURE_CODE)
    expect(done.renderMetadata.slides[0].reason_codes).toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)

  it('a headline too long for 2 lines gets one shorter rewrite, aimed at the deck\'s room; the slide shows it, the copy keeps the writer\'s', async () => {
    await deck([{ position: 1, headline: 'Kohli retires' }, { position: 2, headline: LONG_HEADLINE }])
    mocks.rewrite.mockResolvedValue({ headline: 'Kohli ends his Test career', body: 'A short line of body copy for the slide.' })
    const { client } = storage()
    await render(client)
    expect(mocks.rewrite).toHaveBeenCalledTimes(1)
    expect(mocks.rewrite.mock.calls[0][1]).toMatchObject({
      reasons: ['headline_overfilled'],
      headlineCapacity: expect.objectContaining({ maxLines: 2 }),
      slide: expect.objectContaining({ position: 2, headline: LONG_HEADLINE }),
    })
    const slide = completed().renderMetadata.slides[1]
    expect(slide.reason_codes).toContain(DECK_HEADLINE_SHORTENED_CODE)
    expect(slide.drawn_copy).toEqual({ headline: 'Kohli ends his Test career' })
    expect((slide.deck_lines as { headline: number }).headline).toBeLessThanOrEqual(2)
  }, 60_000)

  it('a Fix-slides redo of a deck version stays in the deck layout at its sizes, keeping the other slides and their layers', async () => {
    await deck([{ position: 1 }, { position: 2 }])
    const first = storage()
    await render(first.client)
    const source = completed()
    const sourceRecord = readDeckLayoutRecord(source.renderMetadata)!
    mocks.completeVariant.mockClear()
    mocks.createVariant.mockResolvedValue({ id: 'variant-redo', status: 'rendering' })
    // The redo reads its source version back from the database.
    const row = { id: 'variant-d', image_urls: source.imageUrls, render_metadata: source.renderMetadata }
    const chain: Record<string, unknown> = {}
    for (const method of ['select', 'eq', 'in']) chain[method] = () => chain
    chain.maybeSingle = async () => ({ data: row, error: null })
    const redo = storage()
    const client = { ...redo.client, from: () => chain } as unknown as SupabaseClient
    await deck([{ position: 1 }, { position: 2, headline: 'Headline 2, said again' }])

    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-d', serviceClient: client, expectedWorkspaceId: 'workspace-d', referenceMode: 'raw', deadlineAt: Date.now() + 600_000,
      repaint: { sourceVariantId: 'variant-d', positions: [2], artwork: false },
    })

    expect(result.ok).toBe(true)
    expect(mocks.generate).not.toHaveBeenCalled()
    const done = completed()
    expect(done.imageUrls[0]).toBe(source.imageUrls[0])
    expect(done.imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-d/variant-redo/slide-2.png')
    const record = readDeckLayoutRecord(done.renderMetadata)!
    expect([record.headline_px, record.body_px]).toEqual([sourceRecord.headline_px, sourceRecord.body_px])
    expect(record.slides.map((slide) => slide.position)).toEqual([1, 2])
    expect(record.slides[0].manifest).toEqual(sourceRecord.slides[0].manifest)
    expect(done.renderMetadata.slides[1]).toMatchObject({ model: 'deck', headline_font_px: sourceRecord.headline_px })
  }, 120_000)

  it('review — a picture that cannot be read costs that slide its picture, never the deck', async () => {
    await deck([
      { position: 1 },
      { position: 2, resolvedImageUrl: `data:image/png;base64,${Buffer.from('not a png').toString('base64')}`, asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } as never },
    ])
    mocks.rescue.mockResolvedValue({ kind: 'ai', resolvedImageUrl: await dataUrl('#557733'), asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } })
    const { client } = storage()
    const result = await render(client)
    expect(result.ok).toBe(true)
    const done = completed()
    expect(done.imageUrls.every(Boolean)).toBe(true)
    expect(done.renderMetadata.slides[1].reason_codes).toContain(DECK_NO_PICTURE_CODE)
    expect(done.renderMetadata.slides[0].reason_codes).not.toContain(DECK_NO_PICTURE_CODE)
  }, 60_000)

  it('review — a shorter headline that drops a figure is refused: the slide keeps its words on more lines', async () => {
    await deck([{ position: 1, headline: 'Kohli retires' }, { position: 2, headline: LONG_HEADLINE }])
    mocks.rewrite.mockResolvedValue({ headline: 'Kohli ends his Test career', body: 'A short line of body copy for the slide.', droppedFigures: ['eighteen'] })
    const { client } = storage()
    await render(client)
    const slide = completed().renderMetadata.slides[1]
    expect(slide.drawn_copy).toBeUndefined()
    expect(slide.reason_codes).toContain('deck_headline_overflow')
  }, 60_000)

  it('staging 21 Nov — a shorter headline that fits 2 lines only at a smaller size is kept, and the whole deck settles lower', async () => {
    await deck([{ position: 1, headline: 'Kohli retires' }, { position: 2, headline: LONG_HEADLINE }])
    mocks.rewrite.mockResolvedValue({ headline: 'Kohli ends his Test career after eighteen seasons', body: 'A short line of body copy for the slide.' })
    const { client } = storage()
    await render(client)
    const done = completed()
    const record = readDeckLayoutRecord(done.renderMetadata)!
    const slide = done.renderMetadata.slides[1]
    expect(slide.drawn_copy).toEqual({ headline: 'Kohli ends his Test career after eighteen seasons' })
    expect(slide.reason_codes).not.toContain('deck_headline_overflow')
    expect((slide.deck_lines as { headline: number }).headline).toBeLessThanOrEqual(2)
    expect(record.headline_px).toBeLessThan(88)
    expect(done.renderMetadata.slides.every((entry) => entry.headline_font_px === record.headline_px)).toBe(true)
  }, 60_000)
})
