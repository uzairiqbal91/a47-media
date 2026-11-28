// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

/** ENG-2326 — the painter's side: the brand's product photo is CONTENT, painted into a picture that is still checked. */
const mocks = vi.hoisted(() => ({ context: vi.fn(), paint: vi.fn(), complete: vi.fn(), probe: vi.fn(), words: vi.fn(), plan: vi.fn(), repeats: vi.fn(), download: vi.fn() }))
// ENG-2444 — the picture brief is a model call: these renders run without one.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: async () => ({ status: 'skipped', briefs: [] }),
}))
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: mocks.plan }))
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMedia: mocks.probe,
  probeCarouselSlideMediaAt: async () => ({ status: 'none' }),
  findRepeatedCarouselPictures: mocks.repeats,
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
  downloadImageAsBase64: mocks.download,
}))

import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { planPhotoSlides } from '@/lib/content/carousel-photo-window-render'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { AI_PICTURE_NAMED_SUBJECT_CODE } from '@/lib/content/no-photo-picture-subject'

const PRODUCT = { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can', labelWords: ['COLD BREW'], use: 'reference' as const }
const CLEAR = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: true, buildings: false, writing: false, ownMark: true }
let png: Buffer
/** What one test changes of the deck, or redoes of a stored one. */
let tweak: { change?: (slides: CarouselRenderSlide[]) => void; product?: Record<string, unknown>; theme?: Record<string, unknown>; redo?: { positions: number[]; source: unknown; avoidRedonePhotos?: unknown } } = {}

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
  const made = deck(withProduct, guarded, last)
  if (tweak.product && made.brandProduct) Object.assign(made.brandProduct, tweak.product)
  if (tweak.theme) Object.assign(made.input.theme, tweak.theme)
  mocks.context.mockResolvedValue(made)
  const storage = {
    upload: async () => ({ error: null }),
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } }),
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null }),
  }
  const { change, redo } = tweak
  change?.((await mocks.context()).input.slides)
  const query: Record<string, unknown> = { maybeSingle: async () => ({ data: redo?.source ?? null, error: null }) }
  for (const step of ['select', 'eq', 'in']) query[step] = () => query
  await renderAiReferenceCarouselForRun({
    runId: 'run-1', serviceClient: { storage: { from: () => storage }, from: () => query } as unknown as SupabaseClient, expectedWorkspaceId: 'ws', referenceMode: 'raw', deckAnchor: false,
    ...(redo ? { repaint: { sourceVariantId: 'variant-0', positions: redo.positions, ...(redo.avoidRedonePhotos ? { avoidRedonePhotos: redo.avoidRedonePhotos } : {}) } as never } : {}),
  })
  const metadata = mocks.complete.mock.calls.at(-1)![0].renderMetadata as { slides: Array<Record<string, unknown>>; brand_product_pictures?: unknown; picture_plan?: unknown; picture_repeats?: { repainted?: unknown[] } }
  const paints = mocks.paint.mock.calls.map((call) => ({ prompt: String(call[0].prompt('gpt-image-2.5-flare')), labels: call[0].referenceLabels as string[], closing: call[0].closingNote as string | undefined, tag: call[0].usageTag as string }))
  return { metadata, paints, on: (position: number) => paints.filter((paint) => paint.prompt.includes(`Slide position: ${position} of 3`)) }
}

beforeEach(async () => {
  vi.clearAllMocks()
  tweak = {}
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  png = await sharp({ create: { width: 60, height: 80, channels: 3, background: '#f26a21' } }).png().toBuffer()
  mocks.plan.mockResolvedValue({ status: 'skipped', bySlide: new Map() })
  mocks.repeats.mockResolvedValue({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
  mocks.probe.mockResolvedValue(CLEAR)
  mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
  mocks.complete.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-1', status: params.status, imageUrls: params.imageUrls }))
  mocks.paint.mockResolvedValue({ bytes: png, contentType: 'image/png', model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] })
  mocks.download.mockResolvedValue(null)
})

describe('ENG-2326 — painting a slide that shows the brand\'s own product', () => {
  it('its photo is the CONTENT reference, with the product\'s rules first and last', async () => {
    const { on, metadata } = await render(true)
    for (const position of [1, 3]) {
      const [paint] = on(position)
      expect(paint.labels).toContain('content')
      expect(paint.prompt).toContain('THE PICTURE SHOWS THE BRAND\'S OWN PRODUCT')
      expect(paint.closing).toContain('ANCHORED ON THE CONTENT PHOTO: orange Kettle & Co cold brew can')
      // ENG-2424 — any angle or part fits; never held to the photo's own side.
      expect(paint.prompt).toContain('ANY ANGLE THAT FITS')
      // ENG-2421 — always the whole product, logo in view: never a close-up of a part.
      expect(paint.prompt).toContain('ALWAYS THE WHOLE PRODUCT')
      expect(paint.prompt).not.toContain('SEEN FROM CONTENT\'S OWN SIDE')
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

  it('ENG-2330 — on a painted product deck, a slide not painted from the photo is told to show no product at all', async () => {
    tweak.product = { products: 'orange Kettle & Co cold brew can', withoutProduct: new Set([2]) }
    const { on } = await render(true)
    const [paint] = on(2)
    expect(paint.labels).not.toContain('content')
    expect(paint.closing).toContain('NO PRODUCT ON THIS SLIDE')
    expect(paint.closing).not.toContain('OWN CAROUSEL')
  })

  it('ENG-2424 review — a scene slide\'s last word turns the product to its words; ENG-2421 — a lid slide shows the whole product toward the lid', async () => {
    tweak.change = (slides) => {
      slides[0].asset = { ...slides[0].asset, brandProduct: { ...PRODUCT, scene: true } }
      slides[2].asset = { ...slides[2].asset, brandProduct: { ...PRODUCT, focus: 'chug lid' } }
    }
    const { on } = await render(true)
    expect(on(1)[0].closing).toContain('THE PRODUCT IN THIS SCENE IS TURNED TO SHOW WHAT THE WORDS ARE ABOUT')
    expect(on(3)[0].closing).not.toContain('THE PRODUCT IN THIS SCENE')
    expect(on(3)[0].prompt).toContain('ARE ABOUT ITS CHUG LID')
    expect(on(3)[0].closing).toContain('framed toward its chug lid')
  })

  it('one slide showing the product: the picture plan knows it, so no other slide plans it again, and it gets no view of its own', async () => {
    tweak.change = (slides) => { delete slides[0].resolvedImageUrl; slides[0].asset = slides[1].asset }
    const { on, metadata } = await render(true)
    expect(mocks.plan.mock.calls[0][0]).toMatchObject({ plan: [2], shown: [{ position: 3, shows: `The brand's own product from its saved photo: ${PRODUCT.product}.` }] })
    expect(mocks.plan.mock.calls[0][0]).not.toHaveProperty('products')
    expect(on(3)[0].closing).not.toContain('OWN VIEW OF THE PRODUCT')
    expect(metadata.slides[2]).not.toHaveProperty('planned_picture')
    expect(mocks.repeats.mock.calls[0][1]).not.toHaveProperty('sameProduct')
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

  it('ENG-2330 — a closing slide whose photo is gone has its words and no picture at all', async () => {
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

  it('a deck with no product photo is painted exactly as before: no note, no rules, no record', async () => {
    const { paints, metadata } = await render(false)
    expect(paints).not.toHaveLength(0)
    for (const paint of paints) {
      expect(paint.prompt).not.toContain('BRAND\'S OWN PRODUCT')
      expect(paint.closing ?? '').not.toContain('OWN CAROUSEL')
    }
    expect(metadata).not.toHaveProperty('brand_product_pictures')
    expect(JSON.stringify(metadata)).not.toContain('brand_product')
    for (const [, options] of mocks.repeats.mock.calls) expect(options).not.toHaveProperty('sameProduct')
    for (const [asked] of mocks.plan.mock.calls) expect(asked).not.toHaveProperty('products')
  })
})

// Staging 25 Nov, variant 6c4593d8: five slides of one shoe came out as one picture; nothing planned or redrew them.
describe('ENG-2326 / ENG-2241 — every slide showing the product shows it in a view of its own', () => {
  const views = new Map([[1, 'the whole can at a three-quarter angle on a cafe counter'], [2, 'roasted coffee beans'], [3, 'a close-up of the can\'s pull tab']])
  const repeatOf = (positions: number[]) => ({ status: 'checked', repeats: [{ positions, subject: 'the same can on a counter' }], unrelated: [], pictures: positions.map((position) => ({ position, shows: `can on a counter ${position}` })) })
  const clear = { status: 'checked', repeats: [], unrelated: [], pictures: [] }

  it('the product slides are planned with the deck\'s other pictures, and each is held to its own view as its last word', async () => {
    mocks.plan.mockResolvedValue({ status: 'planned', bySlide: views })
    const { on, metadata } = await render(true)
    expect(mocks.plan).toHaveBeenCalledTimes(1)
    expect(mocks.plan.mock.calls[0][0]).toMatchObject({ plan: [1, 2, 3], shown: [], products: [{ position: 1, product: PRODUCT.product }, { position: 3, product: PRODUCT.product }] })
    for (const [position, other] of [[1, 3], [3, 1]] as const) {
      const [paint] = on(position)
      expect(paint.closing).toContain(`THIS SLIDE'S OWN VIEW OF THE PRODUCT: ${views.get(position)!.replace(/"/g, '')}`)
      expect(paint.closing).toContain(`The other slides show: `)
      expect(paint.closing).toContain(views.get(other)!)
      // Still the exact product, from its photo.
      expect(paint.closing).toContain('ANCHORED ON THE CONTENT PHOTO: orange Kettle & Co cold brew can')
      expect(paint.labels).toContain('content')
      expect(metadata.slides[position - 1].planned_picture).toBe(views.get(position))
    }
    expect(on(2)[0].closing).toContain('it shows roasted coffee beans')
    expect(metadata.picture_plan).toMatchObject({ asked: [1, 2, 3], products: [1, 3] })
  })

  it('a plan that failed still gives each its own view', async () => {
    mocks.plan.mockResolvedValue({ status: 'failed', bySlide: new Map(), error: 'timeout' })
    tweak.change = (slides) => { slides[1] = { ...slides[2], position: 2, headline: 'Headline 2', body: 'Body 2.' } }
    const { on } = await render(true)
    const given = [1, 2, 3].map((position) => /OWN VIEW OF THE PRODUCT: ([^.]+)/.exec(on(position)[0].closing ?? '')?.[1])
    expect(given.every(Boolean)).toBe(true)
    expect(new Set(given).size).toBe(3)
  })

  it('a product slide found repeating is repainted in another view of the same product; the cover keeps its own', async () => {
    mocks.repeats.mockResolvedValueOnce(repeatOf([1, 3])).mockResolvedValue(clear)
    mocks.plan.mockResolvedValueOnce({ status: 'planned', bySlide: views }).mockResolvedValue({ status: 'planned', bySlide: new Map([[3, 'the can small on a park bench']]) })
    const { on, metadata } = await render(true)
    expect(mocks.repeats.mock.calls[0][1]).toMatchObject({ sameProduct: [1, 3] })
    expect(mocks.plan.mock.calls[1][0]).toMatchObject({ plan: [3], products: [{ position: 3, product: PRODUCT.product }], tried: [{ position: 3, showed: 'can on a counter 3' }] })
    expect(on(1)).toHaveLength(1)
    const [, repaint] = on(3)
    expect(repaint.labels).toContain('content')
    expect(repaint.closing).toContain('ANCHORED ON THE CONTENT PHOTO: orange Kettle & Co cold brew can')
    expect(repaint.closing).toContain('OWN VIEW OF THE PRODUCT: the can small on a park bench')
    expect(repaint.closing).toContain('Never again, or close to it: can on a counter 1')
    expect(metadata.picture_repeats!.repainted).toEqual([{ position: 3, status: 'kept', target: 'the can small on a park bench' }])
    expect(metadata.slides[2].reason_codes).not.toContain('artwork_repeats_cover_subject')
    expect(metadata.slides[2].planned_picture).toBe('the can small on a park bench')
  })

  it('one that still repeats after its redraws is recorded and flagged, never hidden', async () => {
    mocks.repeats.mockResolvedValue(repeatOf([1, 3]))
    const { on, metadata } = await render(true)
    expect(on(3)).toHaveLength(3)
    const asked = on(3).map((paint) => /OWN VIEW OF THE PRODUCT: ([^.]+)/.exec(paint.closing ?? '')?.[1])
    expect(new Set(asked).size).toBe(3)
    expect(metadata.slides[2].reason_codes).toContain('artwork_repeats_cover_subject')
    expect(metadata.picture_repeats!.repainted).toEqual([expect.objectContaining({ position: 3, status: 'still_repeats', repeats: [1] }), expect.objectContaining({ position: 3, round: 2, status: 'still_repeats' })])
    // A slide showing nothing of the product is never blamed for it.
    expect(on(2)).toHaveLength(1)
  })

  it('a slide redone alone keeps its view, clear of the kept slides\'; one flagged as a repeat takes another', async () => {
    const kept = (position: number, codes: string[] = []) => ({ position, reason_codes: codes, planned_picture: views.get(position), content_asset: { brand_product: { asset_id: 'can', shown: 'painted' } } })
    const source = (codes: string[] = []) => ({ id: 'variant-0', image_urls: [1, 2, 3].map((n) => `https://storage.example/${n}.png`), render_metadata: { width: 1080, height: 1350, slides: [kept(1), { position: 2 }, kept(3, codes)] } })
    const redone = async (codes?: string[]) => {
      mocks.paint.mockClear()
      tweak.redo = { positions: [3], source: source(codes) }
      const { on } = await render(true)
      expect(mocks.plan).not.toHaveBeenCalled()
      return on(3)[0].closing
    }
    const again = await redone()
    expect(again).toContain(`OWN VIEW OF THE PRODUCT: ${views.get(3)}`)
    expect(again).toContain(`The other slides show: ${views.get(1)}`)
    const flagged = await redone(['artwork_repeats_cover_subject'])
    expect(flagged).toContain('OWN VIEW OF THE PRODUCT: ')
    expect(flagged).not.toContain(`OWN VIEW OF THE PRODUCT: ${views.get(3)}`)
  })

  it('review 3, 4 — "a different picture" never keeps the old view, however often it is asked; the check is told the kept slides show the product too', async () => {
    let view = views.get(3)!
    const had = [view]
    for (const avoidRedonePhotos of [true, [3]]) {
      tweak.redo = { positions: [3], avoidRedonePhotos, source: { id: 'variant-0', image_urls: [1, 2, 3].map((n) => `https://storage.example/${n}.png`), render_metadata: { width: 1080, height: 1350, slides: [
        { position: 1, planned_picture: views.get(1), content_asset: { brand_product: { asset_id: 'can', shown: 'painted' } } }, { position: 2 },
        { position: 3, planned_picture: view, content_asset: { brand_product: { asset_id: 'can', shown: 'painted' } } },
      ] } } }
      mocks.paint.mockClear()
      mocks.repeats.mockClear()
      const { on, metadata } = await render(true)
      view = metadata.slides[2].planned_picture as string
      expect(had).not.toContain(view)
      had.push(view)
      expect(on(3)[0].closing).toContain('Never again, or close to it: ')
      for (const [, options] of mocks.repeats.mock.calls) expect(options).toMatchObject({ sameProduct: [1, 3] })
    }
  })

  it('the photo itself, placed once, is never planned or redrawn', async () => {
    mocks.repeats.mockResolvedValue(repeatOf([1, 3]))
    tweak.change = (slides) => { for (const { asset } of slides) if (asset?.brandProduct) asset.brandProduct = { ...asset.brandProduct, use: 'photo' } }
    const { on } = await render(true)
    expect((mocks.plan.mock.calls[0]?.[0] as { products?: unknown } | undefined)?.products).toBeUndefined()
    for (const position of [1, 3]) for (const paint of on(position)) expect(paint.closing ?? '').not.toContain('OWN VIEW OF THE PRODUCT')
  })
})

describe('ENG-2440 — the stamped logo keeps off the product painted on the slide', () => {
  const logo = (stamp: unknown) => stamp as { box: { x: number; y: number; width: number; height: number }; words_check?: { status: string; places: Array<{ result: string }>; product?: unknown } }
  beforeEach(async () => {
    const red = await sharp({ create: { width: 200, height: 200, channels: 4, background: '#ff0000' } }).png().toBuffer()
    mocks.download.mockResolvedValue({ base64: red.toString('base64'), mimeType: 'image/png' })
    tweak = { theme: { brandMarkUrl: 'https://storage.example/logo.png', logoPlacement: { position: 'bottom-left', size: 'small' } } }
  })

  it('the probe reads the can under the logo\'s place: the logo moves to a place clear of it, and nothing is held', async () => {
    // The can stands in the bottom-left of every painted slide (production Kettle & Co: the foot of the can under the badge).
    mocks.probe.mockResolvedValue({ ...CLEAR, productBox: { x: 0.02, y: 0.55, width: 0.3, height: 0.43 } })
    const { metadata } = await render(true)
    // Asked about the product by name, in the picture check's own call.
    expect(mocks.probe.mock.calls.some((call) => call[1]?.product === PRODUCT.product)).toBe(true)
    const cover = metadata.slides[0]
    const stamp = logo(cover.logo_stamp)
    expect(stamp.words_check).toMatchObject({ status: 'moved', places: [{ left: 43, top: 1188, result: 'on_product' }, { left: 486, top: 1188, result: 'no_words_read' }], product: { left: 22, top: 743, width: 324, height: 581 } })
    expect(stamp.box.x).toBeGreaterThan(0.32)
    expect(cover.reason_codes).not.toContain('logo_over_product')
    // A slide that is not the product's keeps its logo where the brand put it.
    expect(logo(metadata.slides[1].logo_stamp).words_check?.product).toBeUndefined()
  })

  it('no box read, or a close-up filling the slide: the logo stays where the brand put it', async () => {
    mocks.probe.mockResolvedValue(CLEAR)
    const { metadata } = await render(true)
    expect(logo(metadata.slides[0].logo_stamp).box.x).toBeLessThan(0.1)
    mocks.probe.mockResolvedValue({ ...CLEAR, productBox: { x: 0, y: 0.05, width: 1, height: 0.9 } })
    const closeUp = await render(true)
    expect(logo(closeUp.metadata.slides[0].logo_stamp)).toMatchObject({ words_check: { product: { fills_slide: true } } })
    expect(logo(closeUp.metadata.slides[0].logo_stamp).box.x).toBeLessThan(0.1)
    expect(closeUp.metadata.slides[0].reason_codes).not.toContain('logo_over_product')
  })
})
