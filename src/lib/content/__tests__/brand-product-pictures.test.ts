// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2326 — a product brand's carousel shows the brand's own saved product photo, never another company's product.
 * The decks are production's: Kettle & Co 9e3f3d34 (a plain silver can) and Everflask 26bbc079 (Hydro Flask bottles).
 */
const mocks = vi.hoisted(() => ({
  vision: vi.fn(),
  loadBrandIdentity: vi.fn(),
  matchCarouselImages: vi.fn(),
  discoverPerplexityVisualSources: vi.fn(),
  resolveSourceImageUrls: vi.fn(),
  fetchUsableSourcePhoto: vi.fn(),
  generateGraphicImage: vi.fn(),
}))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterVisionWithFinishReason: mocks.vision,
}))
vi.mock('@/lib/ai/generate-graphic-image', async (original) => ({
  ...(await original<typeof import('@/lib/ai/generate-graphic-image')>()),
  generateGraphicImage: mocks.generateGraphicImage,
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: async () => ({ base64: webPhoto.toString('base64'), mime: 'image/jpeg' }),
}))
vi.mock('@/lib/brand/brand-identity', async (original) => ({
  ...(await original<typeof import('@/lib/brand/brand-identity')>()),
  loadBrandIdentity: mocks.loadBrandIdentity,
}))
vi.mock('@/lib/brand/workspace-font', async (original) => ({
  ...(await original<typeof import('@/lib/brand/workspace-font')>()),
  loadWorkspaceFont: async () => null,
}))
vi.mock('@/lib/content/carousel-font-registry', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-font-registry')>()),
  loadApprovedCarouselFont: async () => { throw new Error('no fonts in this test') },
}))
vi.mock('@/lib/learning/lessons', async (original) => ({
  ...(await original<typeof import('@/lib/learning/lessons')>()),
  loadWorkspaceLessons: async () => ({ ok: true, lessons: [] }),
}))
vi.mock('@/lib/content/source-image', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-image')>()),
  resolveSourceImageUrls: mocks.resolveSourceImageUrls,
}))
vi.mock('@/lib/content/source-photo-validation', async (original) => ({
  ...(await original<typeof import('@/lib/content/source-photo-validation')>()),
  fetchUsableSourcePhoto: mocks.fetchUsableSourcePhoto,
}))
vi.mock('@/lib/content/carousel-image-matcher', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-image-matcher')>()),
  matchCarouselImages: mocks.matchCarouselImages,
  extendCarouselImageMatch: async ({ previous }: { previous: unknown }) => previous,
}))
vi.mock('@/lib/content/perplexity-visual-search', async (original) => ({
  ...(await original<typeof import('@/lib/content/perplexity-visual-search')>()),
  discoverPerplexityVisualSources: mocks.discoverPerplexityVisualSources,
}))
vi.mock('@/lib/content/carousel-entity-classifier', () => ({
  classifyCarouselEntities: async () => ({ status: 'classified', kinds: {} }),
}))
vi.mock('@/lib/ai/seedream', async (original) => ({
  ...(await original<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: () => false,
}))

import {
  BRAND_PRODUCT_CANDIDATE_ID,
  BRAND_PRODUCT_PHOTO_CODE,
  OTHER_PRODUCT_PHOTO_DROPPED_CODE,
  brandProductDeckNote,
  brandProductPromptRules,
  checkFoundPhotosForOtherProducts,
  loadBrandProductPhotos,
  planBrandProductSlides,
  publicBrandName,
} from '@/lib/content/brand-product-pictures'
import { buildAiImagePrompt, loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import { buildCarouselAiRawReferencePrompt } from '@/lib/content/carousel-ai-reference-prompt'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { slidePhotoReasons } from '@/lib/content/piece-review-sources'
import { aiPictureCaptionLines, webPhotoCreditLines } from '@/lib/content/photo-credits'
import { rescueSlidePicture } from '@/lib/content/carousel-rescue-picture'

const WORKSPACE = '1b56c5fa-7975-44c0-8a66-e61003871f2d'
let canPng: Buffer
let webPhoto: Buffer

type Deck = Array<{ headline: string; body?: string; role?: string }>
const KETTLE: Deck = [
  { headline: 'KETTLE & CO SIGNATURE', role: 'cover' },
  { headline: 'STEEPED IN COLD WATER FOR 24 HOURS.', body: 'Filtered and canned the same day.' },
  { headline: 'SIGNATURE: NOTES OF DARK CHOCOLATE.', body: 'Oat: creamy oat milk, the body of a latte.' },
  { headline: 'FIRESIDE BLEND, LIMITED EDITION:', body: 'washed Colombian and natural Ethiopian.' },
  { headline: 'POUR OVER ICE OR DRINK FROM THE CAN.', body: 'Keep it cold, finish it the same day.' },
]

/** A workspace as the loader reads it: its run, its copy, its origin and its saved brand photos. */
function fakeClient(params: {
  deck: Deck
  origin: 'chat' | 'mission_control'
  photos?: Array<{ id: string; is_usable?: boolean | null }>
  formatIntent?: Record<string, unknown>
  calls?: string[]
  slides?: (slides: Array<Record<string, unknown>>) => Array<Record<string, unknown>>
}): SupabaseClient {
  const slides = params.deck.map((slide, index) => ({
    content: { headline: slide.headline, body: slide.body ?? '' },
    copy_policy: { archetype_role: slide.role ?? 'text_editorial', archetype_id: slide.role === 'cover' ? 'cover' : 'text-editorial' },
    position: index + 1,
  }))
  const rows: Record<string, unknown> = {
    content_outputs: { id: 'output-1', carousel_copy: { slides: params.slides ? params.slides(slides) : slides } },
    runs: {
      client_workspace_id: WORKSPACE,
      metadata: { format_intent: { modality: 'carousel', description: 'A carousel', ...(params.formatIntent ?? {}) } },
      news: { title: 'The story', summary: 'A summary.', sources: [] },
    },
    client_workspaces: { origin: params.origin },
    brand_kit_assets: (params.photos ?? []).map((photo) => ({ storage_path: `${WORKSPACE}/kit/${photo.id}.png`, is_usable: true, ...photo })),
  }
  return {
    from: (table: string) => {
      params.calls?.push(table)
      const answer = async () => ({ data: rows[table] ?? null, error: null })
      const chain: Record<string, unknown> = { then: (resolve: (value: unknown) => unknown) => answer().then(resolve) }
      for (const name of ['select', 'eq', 'is', 'in', 'not', 'order', 'limit']) chain[name] = () => chain
      chain.single = answer
      chain.maybeSingle = answer
      return chain
    },
    storage: {
      from: (bucket: string) => ({
        download: async () => {
          params.calls?.push(`download:${bucket}`)
          return { data: new Blob([new Uint8Array(canPng)]), error: null }
        },
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null }),
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}` })), error: null }),
      }),
    },
  } as unknown as SupabaseClient
}

const PAINTED = { contentAssetModel: 'gpt-image-2.5-flare' as const, prewarmPainterReferences: { referenceMode: 'raw' as const }, photoDesk: true }

/** The plan call answers `own` for these slides; the photo check answers `shows` for the found photos. */
function answerVision(params: { own?: number[]; isProduct?: boolean; shows?: Record<number, string>; fail?: 'plan' | 'check' | 'both' }) {
  mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
    const plan = system.includes('which slides show')
    if (params.fail === 'both' || params.fail === (plan ? 'plan' : 'check')) throw new Error('vendor down')
    const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
    const content = plan
      ? {
          photos: [{ photo: 1, is_product: params.isProduct !== false, product: 'orange Kettle & Co cold brew can', label_words: ['KETTLE & CO', 'COLD BREW', '& CO'] }],
          slides: positions.map((position) => ({ position, shows: params.own?.includes(position) ? 'own_product' : 'no_product', photo: 1, why: 'names the can' })),
        }
      : { photos: positions.map((position) => ({ position, shows: params.shows?.[position] ?? 'other', what: 'Hydro Flask bottles' })) }
    return { content: JSON.stringify(content), finishReason: 'stop' }
  })
}
const visionCalls = (kind: 'plan' | 'check') => mocks.vision.mock.calls.filter((call) => String(call[0]).includes('which slides show') === (kind === 'plan'))

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  canPng = await sharp({ create: { width: 90, height: 160, channels: 3, background: '#f26a21' } }).png().toBuffer()
  webPhoto = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#2277aa' } }).jpeg().toBuffer()
  mocks.loadBrandIdentity.mockResolvedValue({
    name: 'Kettle & Co (MCP)', referenceImageUrls: ['https://signed.example/style-can.png'], adHocReferenceCount: 0, visualIdentity: null, palette: [], colors: null,
    paletteDirective: 'Orange.', lensVoiceBrief: null, logoPlacement: null,
  })
  mocks.resolveSourceImageUrls.mockResolvedValue([])
  mocks.discoverPerplexityVisualSources.mockResolvedValue({ provider: 'openrouter', model: 'test', status: 'skipped', requestedImages: 0, candidatePages: [] })
  mocks.matchCarouselImages.mockResolvedValue({ model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] })
  mocks.fetchUsableSourcePhoto.mockResolvedValue(webPhoto)
  mocks.generateGraphicImage.mockResolvedValue({ bytes: canPng, contentType: 'image/png', model: 'gpt-image-2.5-flare', referenceTrace: [], fellBackFrom: [] })
  answerVision({ own: [1, 5] })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

/** A photo the search found and the matcher placed on slide `position`. */
function foundPhotoOn(position: number) {
  mocks.resolveSourceImageUrls.mockResolvedValue([{ imageUrl: 'https://shop.example/bottle.jpg', sourceUrl: 'https://shop.example/product', sourceName: 'shop.example' }])
  mocks.matchCarouselImages.mockImplementation(async (slides: Array<{ position: number }>, candidates: Array<{ id: string }>) => {
    const candidate = candidates.find((entry) => entry.id === 'verified-source-image-1')
    const score = { slidePosition: position, candidateId: 'verified-source-image-1', candidate, semanticRelevance: 0.9, entityMatch: 0.9, sameEvent: true, totalScore: 0.9, rationale: 'Hydro Flask bottles', reasonCodes: [] }
    return {
      model: 'test', status: 'matched',
      analyses: [{ candidateId: 'verified-source-image-1', visualSummary: '', subjects: [], entities: [], depictsIdentifiablePeople: false, textDensity: 0, editorialPhoto: true, cropSuitability: 0.8, watermarked: false }],
      scores: candidate ? [score] : [],
      gateResults: candidate ? [{ slidePosition: position, candidateId: 'verified-source-image-1', kind: 'generic', passed: true, reasonCodes: ['generic_imagery_permitted'] }] : [],
      assignments: candidate ? [score] : [],
    }
  })
}

describe('ENG-2326 — a slide that shows the brand\'s own product uses its saved photo', () => {
  it('Kettle & Co: the cover and the "drink from the can" slide carry the saved can as their content; the rest are unchanged', async () => {
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    for (const position of [1, 5]) {
      const slide = context.input.slides[position - 1]
      expect(slide.asset).toMatchObject({
        assetType: 'real_photo',
        reasonCode: 'brand_product_photo',
        reasonCodes: [BRAND_PRODUCT_PHOTO_CODE],
        candidateId: BRAND_PRODUCT_CANDIDATE_ID,
        sourceUrl: `brand-kit-assets/${WORKSPACE}/kit/can.png`,
        brandProduct: { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can', labelWords: ['KETTLE & CO', 'COLD BREW'] },
      })
      expect(slide.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    }
    for (const position of [2, 3, 4]) {
      expect(context.input.slides[position - 1].asset).toEqual({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' })
      expect(context.input.slides[position - 1].resolvedImageUrl).toBeUndefined()
    }
    // No story picture is generated for the cover any more, and the plan is one call.
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(visionCalls('plan')).toHaveLength(1)
    expect(visionCalls('check')).toHaveLength(0)
    expect(context.brandProduct).toMatchObject({ brandName: 'Kettle & Co', product: 'orange Kettle & Co cold brew can' })
    expect(context.brandProduct!.record).toMatchObject({ plan: 'planned', saved_photos: ['can'], slides: [{ position: 1, assetId: 'can', why: 'names the can' }, { position: 5 }], found_photos: 'skipped' })
  })

  it('a text layout keeps its layout: the photo is only the painter\'s reference', async () => {
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    answerVision({ own: [] })
    const plain = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    expect(context.input.slides[4].styleArchetypeId).toBe(plain.input.slides[4].styleArchetypeId)
  })

  it('the record survives an export: the photo is signed again from its own storage ref', async () => {
    const client = fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] })
    const context = (await loadHtmlCarouselContext('run-1', client, WORKSPACE, PAINTED))!
    const stored = { semantic_image_assignments: { version: 1, assignments: JSON.parse(JSON.stringify(context.semanticAssignments)) } }
    expect(context.semanticAssignments[4]).toMatchObject({ assetType: 'real_photo', imageUrl: `brand-kit-assets/${WORKSPACE}/kit/can.png`, gate: { passed: true } })
    const replay = (await loadHtmlCarouselContext('run-1', client, WORKSPACE, { assetResolution: 'stored_only', semanticAssignmentSource: stored }))!
    expect(replay.input.slides[4].resolvedImageUrl).toBe(`https://signed.example/${WORKSPACE}/kit/can.png`)
  })

  it('the layered render (no painter) takes it only where its layout has a picture box', async () => {
    answerVision({ own: [1, 2, 3, 4, 5] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { contentAssetModel: 'gpt-image-2.5-flare' }))!
    expect(context.input.slides.map((slide) => slide.asset.reasonCode === 'brand_product_photo')).toEqual([true, false, false, false, false])
  })

  it('a failed plan falls back to the words: only the slide naming the brand takes the photo', async () => {
    answerVision({ fail: 'plan' })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    expect(context.input.slides.map((slide) => slide.asset.reasonCode === 'brand_product_photo')).toEqual([true, false, false, false, false])
    expect(context.brandProduct!.record).toMatchObject({ plan: 'failed', plan_error: 'vendor down' })
  })
})

describe('ENG-2326 — another company\'s product is never used as the brand\'s', () => {
  it('the found photo loses its slide to the brand\'s own (Everflask\'s cover took Hydro Flask bottles)', async () => {
    foundPhotoOn(1)
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset).toMatchObject({ reasonCode: 'brand_product_photo' })
    expect(visionCalls('check')).toHaveLength(0)
  })

  it('on a slide that does not show the product, a found photo of another company\'s product is left off, and the AI picture is told why', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5], shows: { 1: 'other' } })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    const cover = context.input.slides[0]
    expect(cover.asset.assetType).not.toBe('real_photo')
    expect(cover.asset.reasonCodes).toContain(OTHER_PRODUCT_PHOTO_DROPPED_CODE)
    expect(cover.asset.sourceUrl).toBeUndefined()
    expect(context.brandProduct!.record).toMatchObject({ found_photos: 'checked', dropped: [{ position: 1, why: 'it shows Hydro Flask bottles' }] })
    // The dropped photo never comes back as the AI picture's content, and the picture is told the rule.
    const call = mocks.generateGraphicImage.mock.calls[0][0]
    expect(call.referenceLabels).toEqual(['style'])
    expect(String(call.prompt)).toContain('no other company\'s product, packaging, logo or name')
  })

  it.each([['none', true], ['own', true], ['other_named', true], ['other', false]])('a found photo that shows "%s" stays: %s', async (shows, stays) => {
    foundPhotoOn(1)
    answerVision({ own: [5], shows: { 1: shows as string } })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset.reasonCode === 'verified_source_relevant_image').toBe(stays)
  })

  it('fails safe: a check that could not run leaves every found photo off', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5], fail: 'check' })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset.assetType).not.toBe('real_photo')
    expect(context.brandProduct!.record).toMatchObject({ found_photos: 'failed' })
  })

  it('a photo the reply does not mention is left off too', async () => {
    mocks.vision.mockResolvedValue({ content: JSON.stringify({ photos: [] }), finishReason: 'stop' })
    const check = await checkFoundPhotosForOtherProducts({ brandName: 'Kettle & Co', product: 'can', photos: [], found: [{ position: 2, bytes: webPhoto, headline: 'x' }] })
    expect([...check.drop.keys()]).toEqual([2])
  })

  it('a rescue picture on such a deck is never an unchecked stock photo', async () => {
    const stock = vi.fn().mockResolvedValue(null)
    const ai = vi.fn().mockResolvedValue({ resolvedImageUrl: 'data:image/png;base64,AA==', asset: { assetType: 'ai_fallback', reasonCode: 'no_eligible_real_image' } })
    const slide = { position: 2, kind: 'body', headline: 'Roasted medium', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } } as never
    await rescueSlidePicture({ slide, total: 5, articleTitle: 'x', brandProductNote: 'NOTE', deps: { stock, ai } as never })
    expect(stock).not.toHaveBeenCalled()
    expect(ai).toHaveBeenCalledWith(expect.objectContaining({ brandProductNote: 'NOTE' }))
    await rescueSlidePicture({ slide, total: 5, articleTitle: 'x', deps: { stock, ai } as never })
    expect(stock).toHaveBeenCalledTimes(1)
  })
})

describe('ENG-2326 — a redo picks the brand\'s photo up', () => {
  it('a slide redone alone takes it, whatever picture it had before; the kept slides are not asked about', async () => {
    answerVision({ own: [5] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, repaintOnly: [5] }))!
    expect(context.input.slides[4].asset.reasonCode).toBe('brand_product_photo')
    expect(String(visionCalls('plan')[0][2])).not.toContain('KETTLE & CO SIGNATURE')
  })

  it('a web photo kept from the earlier render gives way to it; the operator\'s own photo does not', async () => {
    const withRequest = (request: Record<string, unknown>) => {
      const client = fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] })
      const slides = KETTLE.map((slide, index) => ({
        position: index + 1,
        content: { headline: slide.headline, body: slide.body ?? '' },
        copy_policy: { archetype_role: slide.role ?? 'text_editorial' },
        ...(index === 0 ? { photo_request: request } : {}),
      }))
      return loadHtmlCarouselContext('run-1', client, WORKSPACE, { ...PAINTED, photoDesk: false, repaintOnly: [1], carouselCopyOverride: { slides } })
    }
    answerVision({ own: [1] })
    mocks.matchCarouselImages.mockResolvedValue({ model: 'test', status: 'vision_unavailable', analyses: [], scores: [], gateResults: [], assignments: [] })
    const kept = (await withRequest({ kind: 'keep_photo', imageUrl: 'https://shop.example/bottle.jpg', sourceUrl: 'https://shop.example/product' }))!
    expect(kept.input.slides[0].asset.reasonCode).toBe('brand_product_photo')
    const operators = (await withRequest({ kind: 'operator_photo', ref: `brand-kit-assets/${WORKSPACE}/mine.png` }))!
    expect(operators.input.slides[0].asset.reasonCode).toBe('operator_upload_selected')
    expect(operators.brandProduct!.record).toMatchObject({ left_to_operator_or_person: [1], slides: [] })
  })
})

describe('ENG-2326 — every other deck is exactly as before', () => {
  const load = (params: Partial<Parameters<typeof fakeClient>[0]> & { origin: 'chat' | 'mission_control' }) =>
    loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, ...params }), WORKSPACE, { ...PAINTED, photoDesk: false })

  it('a newsroom client with saved photos: no call, no photo read, the found photo stays', async () => {
    foundPhotoOn(1)
    const calls: string[] = []
    const context = (await load({ origin: 'mission_control', photos: [{ id: 'style-1' }, { id: 'style-2' }], calls }))!
    expect(mocks.vision).not.toHaveBeenCalled()
    // `brand_kit_assets` is still read for the logo; no saved photo is downloaded.
    expect(calls.filter((call) => call.startsWith('download:'))).toEqual([])
    expect(context.brandProduct).toBeUndefined()
    expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    expect(JSON.stringify(context.input.slides)).not.toContain('brandProduct')
  })

  it('a chat brand with no saved photo, or only one switched off (Sole Press): the same', async () => {
    foundPhotoOn(1)
    for (const photos of [[], [{ id: 'can', is_usable: false }]]) {
      const context = (await load({ origin: 'chat', photos }))!
      expect(mocks.vision).not.toHaveBeenCalled()
      expect(context.brandProduct).toBeUndefined()
      expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    }
  })

  it('a chat brand whose saved photo shows no product (a mood picture): the same', async () => {
    foundPhotoOn(1)
    answerVision({ own: [1], isProduct: false })
    const context = (await load({ origin: 'chat', photos: [{ id: 'mood' }] }))!
    expect(context.brandProduct).toBeUndefined()
    expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
  })

  it('an unreadable workspace or photo list is no product brand', async () => {
    const broken = { from: () => { throw new Error('down') } } as unknown as SupabaseClient
    expect(await loadBrandProductPhotos(broken, WORKSPACE)).toBeNull()
    expect(await loadBrandProductPhotos(fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'set' }] }), WORKSPACE, ['set'])).toBeNull()
  })

  it('the AI picture prompt without the note is unchanged', () => {
    const params = { position: 1, total: 3, articleTitle: 'T', headline: 'H', body: 'B', brandContext: 'C' }
    expect(buildAiImagePrompt({ ...params, brandProductNote: undefined })).toBe(buildAiImagePrompt(params))
  })
})

describe('ENG-2326 — what the painter is told', () => {
  const product = { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can' }
  const rules = brandProductPromptRules(product, 'photographic')

  it('CONTENT is the product to copy, in a setting of its own, and no other product is painted', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: { runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, slides: [{ position: 1 }], styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, theme: { brandName: 'Kettle & Co', background: '#f26a21', foreground: '#000', accent: '#a5401a', headingFont: 'sans', bodyFont: 'sans' } } as never,
      slide: { position: 1, kind: 'cover', headline: 'KETTLE & CO SIGNATURE', body: '', asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo', brandProduct: product } } as never,
      manifest: { version: 1, slidePosition: 1, entries: [{ role: 'content', url: 'https://signed.example/can.png' }] },
      photoRules: rules,
      pictureRegister: 'photographic',
    })
    expect(prompt).toContain('Reference 1: CONTENT')
    expect(prompt).toContain('CONTENT is the brand\'s own photo of the product this slide shows: orange Kettle & Co cold brew can')
    expect(prompt).toContain('THE PICTURE SHOWS THE BRAND\'S OWN PRODUCT')
    expect(prompt).toContain('Never another company\'s product')
    // The old CONTENT rule would copy the studio backdrop; and no "no real photograph" rule beside it.
    expect(prompt).not.toContain('Preserve its real subject, scene')
    expect(prompt).not.toContain('NO CONTENT REFERENCE IS AVAILABLE')
  })

  it('says nothing about removing what is printed on the product (ENG-2330 decides that)', () => {
    const said = Object.values(rules).join(' ')
    expect(said).not.toMatch(/(?:remove|without|no) (?:the |its )?(?:logo|label|wordmark)\b(?! or)/i)
    expect(rules.closingNote).toContain('surface design')
  })

  it('a drawn deck draws it', () => {
    expect(brandProductPromptRules(product, 'illustration').picture).toContain('drawn in STYLE\'s own illustration treatment')
  })

  it('the other slides are told whose carousel it is', () => {
    expect(brandProductDeckNote({ brandName: 'Kettle & Co', product: 'orange can' })).toContain('KETTLE & CO\'S OWN CAROUSEL')
    expect(publicBrandName('Kettle & Co (MCP)')).toBe('Kettle & Co')
  })
})

describe('ENG-2326 — the record staff and the caption read', () => {
  const copy = (slide: Record<string, unknown>) => ({ render_metadata: { qa_snapshot: { slides: [{ position: 1, ...slide }] } } })
  const asset = { asset_type: 'real_photo', reason_code: 'brand_product_photo', source_url: `brand-kit-assets/${WORKSPACE}/kit/can.png`, reason_codes: [BRAND_PRODUCT_PHOTO_CODE], brand_product: { asset_id: 'can', product: 'orange can', why: 'names the can' } }

  it('says which picture and why, and that AI painted it', () => {
    const [reason] = slidePhotoReasons(copy({ content_asset: asset, picture_register: 'photographic', reason_codes: [] }))
    expect(reason).toMatchObject({ position: 1, outcome: 'ai_photo_style' })
    expect(reason.why).toBe('The brand’s own product, from its saved brand photo. It shows: orange can. Why this slide: names the can. AI painted the picture from that photo, and the caption says some images are AI-generated.')
  })

  it('a template slide carrying the photo itself is a photo; one with no room for it says so', () => {
    expect(slidePhotoReasons(copy({ content_asset: asset, reason_codes: [] }))[0]).toMatchObject({ outcome: 'photo' })
    expect(slidePhotoReasons(copy({ content_asset: { ...asset, rendered: false }, reason_codes: [] }))[0]).toMatchObject({ outcome: 'no_picture_by_design' })
  })

  it('a dropped photo is named', () => {
    const [reason] = slidePhotoReasons(copy({ content_asset: { asset_type: 'ai_fallback', reason_code: 'no_semantic_image_match', reason_codes: [OTHER_PRODUCT_PHOTO_DROPPED_CODE] }, reason_codes: [] }))
    expect(reason.why).toContain('another company’s product')
  })

  it('is never credited to anyone, and the AI line stays', () => {
    const carouselCopy = copy({ content_asset: asset, picture_register: 'photographic', reason_codes: [] })
    expect(webPhotoCreditLines(carouselCopy)).toEqual([])
    expect(aiPictureCaptionLines(carouselCopy)).toEqual(['Some images are AI-generated.'])
  })
})

describe('ENG-2326 — the plan call', () => {
  const photos = () => [{ assetId: 'can', ref: 'brand-kit/x', png: canPng }]
  it('ignores slides it was not asked about and a photo number that does not exist', async () => {
    mocks.vision.mockResolvedValue({ finishReason: 'stop', content: JSON.stringify({ photos: [{ photo: 1, is_product: true, product: 'can' }, { photo: 9, is_product: true, product: 'ghost' }], slides: [{ position: 1, shows: 'own_product', photo: 9 }, { position: 7, shows: 'own_product' }] }) })
    const plan = await planBrandProductSlides({ brandName: 'B', photos: photos(), articleTitle: 't', slides: [{ position: 1, headline: 'h' }] })
    expect([...plan.bySlide.keys()]).toEqual([1])
    expect(plan.bySlide.get(1)!.slide.product).toBe('can')
  })
  it('an unfinished reply is a failure, never a plan', async () => {
    mocks.vision.mockResolvedValue({ finishReason: 'length', content: '{"photos":[' })
    const plan = await planBrandProductSlides({ brandName: 'Kettle & Co', photos: photos(), articleTitle: 't', slides: [{ position: 1, headline: 'Kettle & Co cans' }, { position: 2, headline: 'Beans' }] })
    expect(plan.status).toBe('failed')
    expect([...plan.bySlide.keys()]).toEqual([1])
  })
})
