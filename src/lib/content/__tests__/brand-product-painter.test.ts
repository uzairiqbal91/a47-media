// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

/** ENG-2326 — the painter's side: the brand's product photo is CONTENT, painted into a picture that is still checked. */
const mocks = vi.hoisted(() => ({ context: vi.fn(), paint: vi.fn(), complete: vi.fn(), probe: vi.fn(), words: vi.fn(), plan: vi.fn() }))
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: mocks.plan }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: mocks.probe,
  probeCarouselSlideMediaAt: async () => ({ status: 'none' }),
  findRepeatedCarouselPictures: async () => ({ status: 'checked', repeats: [], unrelated: [], pictures: [] }),
}))
vi.mock('@/lib/content/generated-figure-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: async () => ({ status: 'clear', confidence: 1 }),
}))
vi.mock('@/lib/content/render-html-carousel', async (original) => ({
  ...(await original<typeof import('@/lib/content/render-html-carousel')>()),
  loadHtmlCarouselContext: mocks.context,
  composeHtmlFallbackSlide: async () => { throw new Error('no template in this test') },
}))
vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.paint,
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: async () => ({ id: 'variant-1', status: 'rendering' }),
  completeCarouselRenderVariant: mocks.complete,
}))
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({ worker: { recognize: async () => ({ data: { blocks: null } }) }, warmUp: () => {}, terminate: async () => {} }),
}))
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: mocks.words,
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: async () => null,
}))

import { copyWordsUnderLogo, renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { planPhotoSlides } from '@/lib/content/carousel-photo-window-render'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { AI_PICTURE_NAMED_SUBJECT_CODE } from '@/lib/content/no-photo-picture-subject'

const PRODUCT = { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can', labelWords: ['COLD BREW'], use: 'reference' as const }
const CLEAR = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: true, buildings: false, writing: false, ownMark: true }
let png: Buffer

function deck(withProduct: boolean, guarded: number[] = [2], last: Record<string, unknown> = {}) {
  const product = (position: number): Partial<CarouselRenderSlide> => ({
    resolvedImageUrl: `data:image/png;base64,${png.toString('base64')}`,
    asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo', reasonCodes: ['brand_product_photo'], candidateId: 'brand-product-photo', sourceUrl: 'brand-kit-assets/ws/can.png', rationale: `The brand's own product from its saved photo: ${PRODUCT.product}.`, brandProduct: PRODUCT },
    position,
  })
  const plain: Pick<CarouselRenderSlide, 'asset'> = { asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } }
  const slides = [1, 2, 3].map((position) => ({
    position,
    kind: position === 1 ? 'cover' : 'body',
    headline: `Headline ${position}`,
    body: `Body ${position}.`,
    styleArchetypeRole: position === 1 ? 'cover' : 'text_editorial',
    ...(withProduct && position !== 2 ? product(position) : plain),
    ...(position === 3 ? last : {}),
  }))
  return {
    input: {
      runId: 'run-1', contentOutputId: 'output-1', width: 1080, height: 1350,
      theme: { background: '#f26a21', surface: '#fff', foreground: '#000', muted: '#888', accent: '#a5401a', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Kettle & Co' },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, slides,
    },
    articleTitle: 'What is in the can', styleReferenceAssetIds: [], adHocStyleReferenceUrls: [], subjectRequirements: [], semanticAssignments: [],
    imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
    ...(withProduct ? { brandProduct: { brandName: 'Kettle & Co', guarded: new Set(guarded), record: { plan: 'planned', slides: [{ position: 1 }] } } } : {}),
  }
}

async function render(withProduct: boolean, guarded?: number[], last?: Record<string, unknown>) {
  mocks.context.mockResolvedValue(deck(withProduct, guarded, last))
  const storage = {
    upload: async () => ({ error: null }),
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null }),
  }
  await renderAiReferenceCarouselForRun({ runId: 'run-1', serviceClient: { storage: { from: () => storage } } as unknown as SupabaseClient, expectedWorkspaceId: 'ws', referenceMode: 'raw', deckAnchor: false })
  const metadata = mocks.complete.mock.calls.at(-1)![0].renderMetadata as { slides: Array<Record<string, unknown>>; brand_product_pictures?: unknown }
  const paints = mocks.paint.mock.calls.map((call) => ({ prompt: String(call[0].prompt('gpt-image-2.5-flare')), labels: call[0].referenceLabels as string[], closing: call[0].closingNote as string | undefined, tag: call[0].usageTag as string }))
  return { metadata, paints, on: (position: number) => paints.filter((paint) => paint.prompt.includes(`Slide position: ${position} of 3`)) }
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  png = await sharp({ create: { width: 60, height: 80, channels: 3, background: '#f26a21' } }).png().toBuffer()
  mocks.plan.mockResolvedValue({ status: 'skipped', bySlide: new Map() })
  mocks.probe.mockResolvedValue(CLEAR)
  mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
  mocks.complete.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-1', status: params.status, imageUrls: params.imageUrls }))
  mocks.paint.mockResolvedValue({ bytes: png, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
})

describe('ENG-2326 — painting a slide that shows the brand\'s own product', () => {
  it('its photo is the CONTENT reference, with the product\'s rules first and last', async () => {
    const { on, metadata } = await render(true)
    for (const position of [1, 3]) {
      const [paint] = on(position)
      expect(paint.labels).toContain('content')
      expect(paint.prompt).toContain('THE PICTURE SHOWS THE BRAND\'S OWN PRODUCT')
      expect(paint.closing).toContain('COPIED FROM THE CONTENT PHOTO: orange Kettle & Co cold brew can')
    }
    // Which picture and why, on the slide's record and the deck's.
    expect(metadata.slides[2]).toMatchObject({
      picture_register: 'photographic',
      content_asset: { asset_type: 'real_photo', reason_code: 'brand_product_photo', brand_product: { asset_id: 'can', product: PRODUCT.product, why: 'names the can', shown: 'painted' } },
    })
    expect(metadata.brand_product_pictures).toMatchObject({ plan: 'planned' })
    // It IS the brand's own mark: not the "AI picture of a named product, no real photo was found" note.
    expect(metadata.slides[2].reason_codes).not.toContain(AI_PICTURE_NAMED_SUBJECT_CODE)
  })

  it('a slide about nothing of the brand\'s is told nothing (review 3)', async () => {
    const { on } = await render(true, [])
    expect(on(2)[0].closing ?? '').not.toContain('OWN CAROUSEL')
  })

  it('a guarded slide is told to show no other company\'s product, and takes no product photo', async () => {
    const { on } = await render(true)
    const [paint] = on(2)
    expect(paint.labels).not.toContain('content')
    expect(paint.closing).toContain('KETTLE & CO\'S OWN CAROUSEL')
  })

  it('the picture plan knows which slides show the product, so no other slide plans it again', async () => {
    mocks.context.mockClear()
    await render(true)
    const asked = mocks.plan.mock.calls[0][0] as { plan: number[]; shown: Array<{ position: number; shows: string }> }
    expect(asked.plan).toEqual([2])
    expect(asked.shown).toEqual([1, 3].map((position) => ({ position, shows: `The brand's own product from its saved photo: ${PRODUCT.product}.` })))
  })

  it('a paint showing people is repainted WITH the product still in front of the painter', async () => {
    // The first paint of every slide shows people; every repaint reads clear.
    mocks.probe.mockResolvedValueOnce({ ...CLEAR, people: true }).mockResolvedValueOnce({ ...CLEAR, people: true }).mockResolvedValueOnce({ ...CLEAR, people: true }).mockResolvedValue(CLEAR)
    const { paints } = await render(true)
    const repaints = paints.filter((paint) => paint.tag === 'carousel.photographic-repaint' && paint.prompt.includes('BRAND\'S OWN PRODUCT'))
    expect(repaints).toHaveLength(2)
    for (const repaint of repaints) expect(repaint.labels).toContain('content')
  })

  it('the lettering printed on the product is not invented writing, and is allowed by the word check', async () => {
    mocks.probe.mockResolvedValue({ ...CLEAR, writing: true })
    const { paints } = await render(true)
    const productPaints = paints.filter((paint) => paint.prompt.includes('BRAND\'S OWN PRODUCT'))
    expect(productPaints).toHaveLength(2)
    expect(mocks.words.mock.calls.filter((call) => (call[1].allowed as string[]).includes('COLD BREW'))).toHaveLength(2)
  })

  it('review 5 — a painted product is never a window or template page; the photo ITSELF keeps its real pixels', () => {
    const manifests = [1, 2, 3].map((slidePosition) => ({ version: 1 as const, slidePosition, entries: [] }))
    const planned = (use: 'reference' | 'photo') => {
      const input = deck(true).input
      for (const { asset } of input.slides) if (asset?.brandProduct) asset.brandProduct = { ...asset.brandProduct, use }
      return planPhotoSlides({ input: input as never, manifests, analyses: [], requirements: [], photoAsk: true })
    }
    expect(planned('reference')[0]).toEqual({ mode: 'standard', reason: 'brand_product_photo' })
    expect(planned('photo')[0]).toMatchObject({ mode: 'template', keepReal: true })
  })

  it('review 8 — every illustrated repaint, the flat icon too, still draws the product', async () => {
    // Every paint and repaint shows people: the ladder runs to its last round.
    mocks.probe.mockResolvedValue({ ...CLEAR, people: true })
    const { paints } = await render(true)
    const drawn = paints.filter((paint) => paint.tag === 'carousel.illustrated-repaint' && paint.prompt.includes('Slide position: 3 of 3'))
    expect(drawn.length).toBeGreaterThan(0)
    for (const paint of drawn) {
      expect(paint.labels).toContain('content')
      expect(paint.prompt).toContain('CONTENT is the brand\'s own photo of the product this slide shows')
      expect(paint.prompt).toContain('The one thing drawn is the product in CONTENT')
      expect(paint.closing).toContain('never another product')
    }
  })

  it('ENG-2330 — the closing product slide is painted as the product with its name, and nothing to follow', async () => {
    const { on } = await render(true, [2], { kind: 'close', endCard: true, productClose: true, headline: 'Kettle & Co Cold Brew', body: '' })
    const [paint] = on(3)
    expect(paint.labels).toContain('content')
    expect(paint.prompt).toContain('KEEP WHAT IS PRINTED ON IT')
    expect(paint.closing).toContain('THIS IS THE DECK\'S CLOSING SLIDE: the product in CONTENT (orange Kettle & Co cold brew can), whole, large and alone')
    expect(paint.closing).not.toContain('END CARD')
  })

  it('ENG-2330 — with no photo that shows exactly it, the closing slide is its name and no picture at all', async () => {
    const { on } = await render(true, [2, 3], { kind: 'close', endCard: true, productClose: true, headline: 'Forest Trail Bottle', body: '', resolvedImageUrl: undefined, asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } })
    const [paint] = on(3)
    expect(paint.labels).not.toContain('content')
    expect(paint.closing).toContain('IT HAS NO PICTURE')
    expect(paint.closing).not.toContain('OWN CAROUSEL')
  })

  it('ENG-2330 — a follow card is told what it was told before', async () => {
    const { on } = await render(true, [2], { kind: 'close', endCard: true, headline: 'Follow Kettle & Co for more', body: '', resolvedImageUrl: undefined, asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } })
    expect(on(3)[0].closing).toContain('THIS IS THE DECK\'S END CARD')
  })

  it('ENG-2330 — a word of the slide\'s copy under the logo is found; anything else there never moves it', async () => {
    const slide = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#f26a21' } }).png().toBuffer()
    const box = { x: 0.82, y: 0.0733, width: 0.14, height: 0.12 }
    const under = (text: string) => copyWordsUnderLogo({
      png: slide, box, copy: 'HOOK THE CARRY-LOOP CAP TO YOUR PACK',
      ocr: { recognize: async () => ({ data: { blocks: [{ paragraphs: [{ lines: [{ words: [{ text, confidence: 90, bbox: { x0: 500, y0: 120, x1: 700, y1: 220 } }] }] }] }] } }) } as never,
    })
    expect(await under('PACK')).toHaveLength(1)
    expect(await under('EVERFLASK')).toEqual([])
    expect(await under('PA')).toEqual([])
    expect(await copyWordsUnderLogo({ png: slide, box, copy: 'PACK', ocr: null })).toEqual([])
    expect(await copyWordsUnderLogo({ png: slide, box, copy: 'PACK', ocr: { recognize: async () => { throw new Error('gone') } } as never })).toEqual([])
  })

  it('a deck with no product photo is painted exactly as before: no note, no rules, no record', async () => {
    const { paints, metadata } = await render(false)
    expect(paints).not.toHaveLength(0)
    for (const paint of paints) {
      expect(paint.prompt).not.toContain('BRAND\'S OWN PRODUCT')
      expect(paint.closing ?? '').not.toContain('OWN CAROUSEL')
    }
    expect(metadata).not.toHaveProperty('brand_product_pictures')
    expect(JSON.stringify(metadata)).not.toContain('brand_product')
  })
})
