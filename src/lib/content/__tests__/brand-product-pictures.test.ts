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
  kinds: vi.fn(),
  profile: { value: undefined as unknown },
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
  classifyCarouselEntities: async ({ phrases }: { phrases: string[] }) => {
    const { carouselEntityKey } = await import('@/lib/content/carousel-subject-requirement')
    return { status: 'classified', kinds: Object.fromEntries(phrases.map((phrase) => [carouselEntityKey(phrase), /amina rahman/i.test(phrase) ? mocks.kinds() ?? 'other' : 'other'])) }
  },
}))
vi.mock('@/lib/content/carousel-style-profile', async (original) => {
  const actual = await original<typeof import('@/lib/content/carousel-style-profile')>()
  return { ...actual, resolveCarouselStyleProfile: (...args: Parameters<typeof actual.resolveCarouselStyleProfile>) => (mocks.profile.value ? Promise.resolve(mocks.profile.value) : actual.resolveCarouselStyleProfile(...args)) }
})
vi.mock('@/lib/ai/seedream', async (original) => ({
  ...(await original<typeof import('@/lib/ai/seedream')>()),
  isSeedreamConfigured: () => false,
}))

import {
  BRAND_PRODUCT_CANDIDATE_ID,
  BRAND_PRODUCT_NOT_SHOWN_CODE,
  BRAND_PRODUCT_PHOTO_CODE,
  OTHER_PRODUCT_PHOTO_DROPPED_CODE,
  brandProductCallMs,
  brandProductDeckNote,
  brandProductIllustratedRules,
  brandProductNoProductNote,
  matchClosingProduct,
  brandProductPromptRules,
  checkFoundPhotosForOtherProducts,
  loadBrandProductPhotos,
  productPhotoUse,
  versionConflict,
  brandProductDrawNote,
  planBrandProductSlides,
  publicBrandName,
  saysSeveralVersions,
  sizesIn,
  unshownParts,
} from '@/lib/content/brand-product-pictures'
import { buildAiImagePrompt, loadHtmlCarouselContext } from '@/lib/content/render-html-carousel'
import { buildCarouselAiRawReferencePrompt, PRODUCT_MARKS_RULE } from '@/lib/content/carousel-ai-reference-prompt'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { slidePhotoReasons } from '@/lib/content/piece-review-sources'
import { aiPictureCaptionLines, webPhotoCreditLines } from '@/lib/content/photo-credits'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'
import { photoNoteFollowed } from '@/lib/content/carousel-slide-photo-request'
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
  photos?: Array<{ id: string; is_usable?: boolean | null; storage_path?: string }>
  formatIntent?: Record<string, unknown>
  calls?: string[]
  slides?: (slides: Array<Record<string, unknown>>) => Array<Record<string, unknown>>
  meaning?: Record<string, unknown>
}): SupabaseClient {
  const slides = params.deck.map((slide, index) => ({
    content: { headline: slide.headline, body: slide.body ?? '' },
    copy_policy: { archetype_role: slide.role ?? 'text_editorial', archetype_id: slide.role === 'cover' ? 'cover' : 'text-editorial' },
    position: index + 1,
  }))
  const rows: Record<string, unknown> = {
    content_outputs: { id: 'output-1', carousel_copy: { slides: params.slides ? params.slides(slides) : slides, ...(params.meaning ? { copy_meaning: params.meaning } : {}) } },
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

type Answers = {
  /** Slides the plan calls "exact" (photo 1). */
  own?: number[]
  /** Slides about the brand's product that the photo does not show. */
  other?: number[]
  names?: Record<number, string[]>
  range?: Array<{ name: string; kind: string; photos: number[] }>
  /** ENG-2421 — "none" slides whose topic the product must not be shown with (another company, a person). */
  noScene?: number[]
  always?: boolean
  wholeDeck?: string[]
  photo?: Record<string, unknown>
  /** The second look: what a slide says that the photo does not show. */
  missing?: Record<number, string[]>
  /** The found-photo check. */
  shows?: Record<number, string>
  check?: Record<string, unknown>
  /** The parts seen in the saved photo. */
  parts?: string[]
  fail?: 'plan' | 'verify' | 'check' | 'parts'
}
const CALL = { plan: 'which slides of a brand', verify: 'that each slide may show the product', check: 'photos a search found', parts: 'Each picture is a photo of one product' }
const kindOf = (system: string) => (Object.keys(CALL) as Array<keyof typeof CALL>).find((kind) => system.includes(CALL[kind]))!
function answerVision(params: Answers) {
  mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
    const kind = kindOf(system)
    if (params.fail === kind) throw new Error('vendor down')
    const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
    const content = kind === 'plan'
      ? {
          photos: [{ photo: 1, packshot: true, people: 'none', product: 'orange Kettle & Co cold brew can', version: '', flavour: '', label_words: ['KETTLE & CO', 'COLD BREW', '& CO'], ...params.photo }],
          range: params.range ?? [],
          always_this: params.always ? 1 : null,
          whole_deck: params.wholeDeck ?? [],
          slides: positions.map((position) => ({
            position, names: params.names?.[position] ?? [],
            match: params.own?.includes(position) ? 'exact' : params.other?.includes(position) ? 'other' : 'none', photo: 1, why: 'names the can',
            scene_ok: !(params.own?.includes(position) || params.other?.includes(position)) && !params.noScene?.includes(position),
          })),
        }
      : kind === 'verify'
        ? { slides: positions.map((position) => ({ position, missing: params.missing?.[position] ?? [] })) }
        : kind === 'parts' ? { photos: [{ photo: 1, parts: params.parts ?? [] }] }
        : { photos: positions.map((position) => ({ position, shows: params.shows?.[position] ?? 'other', company: 'Hydro Flask', mark: 'Hydro Flask logo', what: 'Hydro Flask bottles', ...params.check })) }
    return { content: JSON.stringify(content), finishReason: 'stop' }
  })
}
const visionCalls = (kind: keyof typeof CALL) => mocks.vision.mock.calls.filter((call) => kindOf(String(call[0])) === kind)

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.profile.value = undefined
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  canPng = await sharp({ create: { width: 900, height: 1600, channels: 3, background: '#f26a21' } }).png().toBuffer()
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
  it('Kettle & Co: the cover and the "drink from the can" slide carry the saved can as their content; ENG-2421: the rest show it in their own scene', async () => {
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    for (const position of [1, 5]) {
      const slide = context.input.slides[position - 1]
      expect(slide.asset).toMatchObject({
        assetType: 'real_photo',
        reasonCode: 'brand_product_photo',
        reasonCodes: [BRAND_PRODUCT_PHOTO_CODE],
        candidateId: BRAND_PRODUCT_CANDIDATE_ID,
        sourceUrl: `brand-kit-assets/${WORKSPACE}/kit/can.png`,
        brandProduct: { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can', labelWords: ['KETTLE & CO', 'COLD BREW'], use: 'reference' },
      })
      expect(slide.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
    }
    // ENG-2421 — the painter paints a picture on every slide of this deck: each shows the can, in that slide's own scene.
    for (const position of [2, 3, 4]) {
      expect(context.input.slides[position - 1].asset).toMatchObject({ reasonCode: 'brand_product_photo', brandProduct: { assetId: 'can', use: 'reference', scene: true } })
    }
    // No story picture is generated for the cover any more, and the plan is one call.
    expect(mocks.generateGraphicImage).not.toHaveBeenCalled()
    expect(visionCalls('plan')).toHaveLength(1)
    expect(visionCalls('check')).toHaveLength(0)
    // ENG-2421 — the slides the plan was sure of, and the scenes in a look of their own.
    expect(visionCalls('verify')).toHaveLength(2)
    expect(context.brandProduct!.brandName).toBe('Kettle & Co')
    expect(context.brandProduct!.record).toMatchObject({ plan: 'planned', saved_photos: ['can'], slides: [{ position: 1, assetId: 'can', why: 'names the can' }, { position: 2, scene: true }, { position: 3, scene: true }, { position: 4, scene: true }, { position: 5 }], found_photos: 'skipped' })
  })

  it('review of #2773 — the parts the photo plainly shows are read off the photo alone, and never an inside or underside; unread, there are none', async () => {
    const partsOf = async () => {
      const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
      return context.input.slides[0].asset!.brandProduct!.visibleParts
    }
    answerVision({ own: [1, 5], parts: ['Pull tab', 'front label', 'inner lining', 'bottom'] })
    expect(await partsOf()).toEqual(['pull tab', 'front label'])
    // Told nothing of the slides: their words named parts no photo showed.
    expect(String(visionCalls('parts')[0][2])).not.toContain('headline')
    answerVision({ own: [1, 5], parts: ['Pull tab'], fail: 'parts' })
    expect(await partsOf()).toBeUndefined()
  })

  it('a text layout keeps its layout: the photo is only the painter\'s reference', async () => {
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    answerVision({ own: [] })
    const plain = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    expect(context.input.slides[4].styleArchetypeId).toBe(plain.input.slides[4].styleArchetypeId)
  })

  it('the photo itself is signed again for an export; a picture painted from it is no placed photo (review 2)', async () => {
    const render = async (photoPolicy?: string) => {
      const client = fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }], ...(photoPolicy ? { formatIntent: { photoPolicy } } : {}) })
      const context = (await loadHtmlCarouselContext('run-1', client, WORKSPACE, { ...PAINTED, photoDesk: false }))!
      const stored = { semantic_image_assignments: { version: 1, assignments: JSON.parse(JSON.stringify(context.semanticAssignments)) } }
      const replay = (await loadHtmlCarouselContext('run-1', client, WORKSPACE, { assetResolution: 'stored_only', semanticAssignmentSource: stored }))!
      return { assignment: context.semanticAssignments[0], replayed: replay.input.slides[0].resolvedImageUrl }
    }
    const placed = await render('real_photos')
    expect(placed.assignment).toMatchObject({ assetType: 'real_photo', imageUrl: `brand-kit-assets/${WORKSPACE}/kit/can.png`, gate: { passed: true } })
    expect(placed.replayed).toBe(`https://signed.example/${WORKSPACE}/kit/can.png`)
    // So a redo, which keeps the other slides' placed photos off its own (`keptPhotoUrls`), is free to place it.
    const painted = await render()
    expect(painted.assignment).toMatchObject({ assetType: 'real_photo', reasonCode: 'brand_product_photo' })
    expect(painted.assignment.imageUrl).toBeUndefined()
    expect(painted.replayed).toBeUndefined()
  })

  it('the layered render (no painter) takes it only where its layout has a picture box', async () => {
    answerVision({ own: [1, 2, 3, 4, 5] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { contentAssetModel: 'gpt-image-2.5-flare' }))!
    expect(context.input.slides.map((slide) => slide.asset.reasonCode === 'brand_product_photo')).toEqual([true, false, false, false, false])
  })

  it.each(['plan', 'verify'] as const)('a failed %s call changes nothing: no slide takes a photo nobody matched to it, and no found photo is judged', async (fail) => {
    foundPhotoOn(1)
    answerVision({ own: [1, 5], fail })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    expect(context.input.slides.some((slide) => slide.asset.brandProduct)).toBe(false)
    expect(visionCalls('check')).toHaveLength(0)
    expect(context.brandProduct!.record).toMatchObject({ plan: 'failed', plan_error: 'vendor down' })
    expect(context.brandProduct!.guarded.size).toBe(0)
  })
})

describe('ENG-2326 — another company\'s product is never used as the brand\'s', () => {
  it('the found photo loses its slide to the brand\'s own (Everflask\'s cover took Hydro Flask bottles)', async () => {
    foundPhotoOn(1)
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset).toMatchObject({ reasonCode: 'brand_product_photo' })
    expect(visionCalls('check')).toHaveLength(0)
  })

  it('on a slide about the brand\'s product that does not take the saved photo, a found photo of another company\'s product is left off, and the AI picture is told why', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5], other: [1], shows: { 1: 'other' } })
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
    // ENG-2330 — on a painted deck it shows no product at all. It names no item no photo shows: not held for that.
    expect(String(call.prompt)).toContain('NO PRODUCT ON THIS SLIDE')
    expect(cover.asset.reasonCodes).not.toContain(BRAND_PRODUCT_NOT_SHOWN_CODE)
  })

  it.each([['none', true], ['unsure', true], ['own', true], ['other_named', true], ['other', false]])('a found photo that shows "%s" stays: %s', async (shows, stays) => {
    foundPhotoOn(1)
    answerVision({ own: [5], other: [1], shows: { 1: shows as string } })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset.reasonCode === 'verified_source_relevant_image').toBe(stays)
  })

  it.each([undefined, 'real_photos'])('review 2 — "other" with no mark to see, or the brand\'s own, keeps its photo; a visible other brand does not (photo ask: %s)', async (photoPolicy) => {
    const load = () => loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }], ...(photoPolicy ? { formatIntent: { photoPolicy } } : {}) }), WORKSPACE, { ...PAINTED, photoDesk: false })
    foundPhotoOn(1)
    for (const check of [{ mark: '' }, { mark: null, company: 'unknown' }, { company: 'Kettle & Co', mark: 'KETTLE & CO' }]) {
      answerVision({ other: [1], shows: { 1: 'other' }, check })
      expect((await load())!.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    }
    answerVision({ other: [1], shows: { 1: 'other' } })
    expect((await load())!.input.slides[0].asset.reasonCodes).toContain(OTHER_PRODUCT_PHOTO_DROPPED_CODE)
  })

  it('review 2 — a check that failed, had no time or left a photo out keeps today\'s photo, never as the brand\'s own', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5], other: [1], fail: 'check' })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset).toMatchObject({ reasonCode: 'verified_source_relevant_image' })
    expect(context.input.slides[0].asset.brandProduct).toBeUndefined()
    expect(context.brandProduct!.record).toMatchObject({ found_photos: 'failed', found_photos_error: 'vendor down' })
    const found = [{ position: 2, bytes: webPhoto, headline: 'x' }]
    expect((await checkFoundPhotosForOtherProducts({ brandName: 'B', product: 'can', photos: [], found, deadlineAt: Date.now() })).drop.size).toBe(0)
    mocks.vision.mockResolvedValue({ content: JSON.stringify({ photos: [] }), finishReason: 'stop' })
    expect((await checkFoundPhotosForOtherProducts({ brandName: 'B', product: 'can', photos: [], found })).drop.size).toBe(0)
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

  it('ENG-2418 review — the drawing note copies only the product: its label as printed, a setting of its own, no people', () => {
    const note = brandProductDrawNote({ product: 'orange Kettle & Co cold brew can', labelWords: ['KETTLE & CO'] })
    expect(note).toContain('orange Kettle & Co cold brew can')
    expect(note).toContain('"KETTLE & CO": spell it exactly so')
    expect(note).toContain('never a copy of the photo')
    expect(note).toContain('no people, faces or hands')
  })

  it('ENG-2418 — the rescue picture of a slide about exactly the product is drawn from its saved photo', async () => {
    const ai = vi.fn().mockResolvedValue({ resolvedImageUrl: 'data:image/png;base64,AA==', asset: { assetType: 'ai_fallback', reasonCode: 'no_eligible_real_image' } })
    const slide = { position: 2, kind: 'body', headline: 'Drink it from the can', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } } as never
    await rescueSlidePicture({ slide, total: 5, articleTitle: 'x', brandProductNote: 'NOTE', productPhoto: { url: 'data:image/png;base64,CAN', note: 'DRAW' }, deps: { stock: vi.fn(), ai } as never })
    expect(ai).toHaveBeenCalledWith(expect.objectContaining({ contentReferenceUrls: ['data:image/png;base64,CAN'], brandProductNote: 'NOTE DRAW' }))
    ai.mockClear()
    await rescueSlidePicture({ slide, total: 5, articleTitle: 'x', brandProductNote: 'NOTE', deps: { stock: vi.fn(), ai } as never })
    expect(ai.mock.calls[0]![0]).not.toHaveProperty('contentReferenceUrls')
    // ENG-2421 review — a slide drawn from the product photo never takes a stock photo, even with no deck note.
    const stock = vi.fn().mockResolvedValue({ resolvedImageUrl: 'data:image/png;base64,ST', asset: {} })
    await rescueSlidePicture({ slide, total: 5, articleTitle: 'x', productPhoto: { url: 'data:image/png;base64,CAN', note: 'DRAW' }, deps: { stock, ai } as never })
    expect(stock).not.toHaveBeenCalled()
  })
})

describe('ENG-2330 — the closing product slide', () => {
  const closing: Deck = [...KETTLE.slice(0, 4), { headline: 'Kettle & Co Cold Brew', role: 'close_cta' }]
  const CLOSING_PHOTO = { assetId: 'can', product: 'orange Kettle & Co cold brew can', why: 'names the can', labelWords: ['COLD BREW'] }
  const meaning = (kind?: string, photo: unknown = CLOSING_PHOTO) => ({ version: 1, totalSlides: 5, endCard: true, painted: true, topicTexts: [], closesOnCallToAction: true, ...(kind ? { closing: kind } : {}), ...(kind === 'product' ? { closingProduct: photo } : {}) })
  const load = async (kind: string | undefined, options: Record<string, unknown> = PAINTED, extra: { formatIntent?: Record<string, unknown>; photos?: Array<{ id: string }> } = {}) =>
    (await loadHtmlCarouselContext('run-1', fakeClient({ deck: closing, origin: 'chat', photos: extra.photos ?? [{ id: 'can' }], meaning: meaning(kind), ...(extra.formatIntent ? { formatIntent: extra.formatIntent } : {}) }), WORKSPACE, options))!

  it('shows the photo matched when the deck was written, and is never asked about again', async () => {
    answerVision({ own: [1] })
    const last = (await load('product')).input.slides[4]
    expect(last).toMatchObject({ endCard: true, productClose: true, styleArchetypeRole: 'photo_explainer', asset: { reasonCode: 'brand_product_photo', brandProduct: { ...CLOSING_PHOTO, use: 'reference' } } })
    expect(visionCalls('plan')[0][2]).not.toContain('"position":5')
  })

  it.each(['plan', 'verify'] as const)('a failed %s call at render changes nothing of it', async (fail) => {
    answerVision({ own: [1], fail })
    expect((await load('product')).input.slides[4].asset.brandProduct).toMatchObject({ assetId: 'can' })
  })

  it('the plain template lays it out with the photo itself, before any other slide takes it', async () => {
    canPng = await sharp({ create: { width: 1200, height: 1500, channels: 3, background: '#f26a21' } }).png().toBuffer()
    const slides = (await load('product', { contentAssetModel: 'gpt-image-2.5-flare' })).input.slides
    expect(slides[4]).toMatchObject({ styleArchetypeRole: 'photo_explainer', asset: { brandProduct: { use: 'photo' } } })
    expect(slides[0].asset.brandProduct).toBeUndefined()
  })

  it.each([['removed from the brand kit', { photos: [{ id: 'another' }] }], ['an illustrations-only deck', { formatIntent: { photoPolicy: 'illustrations_only' } }]] as const)('a photo it cannot use (%s) leaves no picture, held like any slide that came out with none', async (_name, extra) => {
    const last = (await load('product', PAINTED, extra as never)).input.slides[4]
    expect(last.productClose).toBe(true)
    expect(last.asset.brandProduct).toBeUndefined()
    expect(last.resolvedImageUrl).toBeUndefined()
    expect(last.asset.reasonCodes).toContain('style_text_only_slide')
  })

  it.each([undefined, 'follow'])('a follow card (closing: %s) never takes a photo', async (kind) => {
    const last = (await load(kind)).input.slides[4]
    expect(last).not.toHaveProperty('productClose')
    expect(last.asset.brandProduct).toBeUndefined()
    expect(last.asset.reasonCodes ?? []).not.toContain('style_text_only_slide')
  })
})

describe('ENG-2330 — the photo is matched when the deck is written', () => {
  const match = (answers: Parameters<typeof answerVision>[0], origin: 'chat' | 'mission_control' = 'chat', placesPhoto = false) => {
    answerVision(answers)
    return matchClosingProduct({
      client: fakeClient({ deck: KETTLE, origin, photos: [{ id: 'can' }] }), workspaceId: WORKSPACE, styleReferenceAssetIds: [], brandName: 'Kettle & Co',
      product: 'Kettle & Co cold brew', beats: ['Steeped for a day', 'Pour over ice'], articleTitle: 'In the can', brief: 'Kettle & Co cold brew.', placesPhoto,
    })
  }
  it('the one product, exactly', async () => {
    expect(await match({ own: [1] })).toMatchObject({ assetId: 'can', product: 'orange Kettle & Co cold brew can' })
  })
  it.each<[string, Parameters<typeof answerVision>[0]]>([
    ['another version than the photo shows', { other: [1] }],
    ['a deck with a slide about another of its products', { own: [1], other: [3] }],
    ['what the second look misses', { own: [1], missing: { 1: ['Oat'] } }],
    ['a failed plan', { own: [1], fail: 'plan' }],
    ['a failed second look', { own: [1], fail: 'verify' }],
  ])('%s is no match', async (_name, answers) => {
    expect(await match(answers)).toBeNull()
  })
  it('a photo too small to be the slide is none where photos are placed, and another brand makes no call', async () => {
    canPng = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#f26a21' } }).png().toBuffer()
    expect(await match({ own: [1] }, 'chat', true)).toBeNull()
    expect(await match({ own: [1] })).not.toBeNull()
    mocks.vision.mockClear()
    expect(await match({ own: [1] }, 'mission_control')).toBeNull()
    expect(mocks.vision).not.toHaveBeenCalled()
  })
})

describe('ENG-2326 — a redo picks the brand\'s photo up', () => {
  it('a slide redone alone takes it, whatever picture it had before; the kept slides are not asked about', async () => {
    answerVision({ own: [5] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, repaintOnly: [5] }))!
    expect(context.input.slides[4].asset.reasonCode).toBe('brand_product_photo')
    expect(String(visionCalls('plan')[0][2])).not.toContain('KETTLE & CO SIGNATURE')
  })

})

describe('ENG-2326 review 4 — what the operator chose always wins', () => {
  const withRequest = (request: Record<string, unknown>) => {
    const slides = KETTLE.map((slide, index) => ({
      position: index + 1,
      content: { headline: slide.headline, body: slide.body ?? '' },
      copy_policy: { archetype_role: slide.role ?? 'text_editorial' },
      ...(index === 0 ? { photo_request: request } : {}),
    }))
    mocks.matchCarouselImages.mockResolvedValue({ model: 'test', status: 'vision_unavailable', analyses: [], scores: [], gateResults: [], assignments: [] })
    return loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false, repaintOnly: [1], carouselCopyOverride: { slides } })
  }
  beforeEach(() => answerVision({ own: [1, 5] }))

  it.each([
    ['a chosen video still or kept photo', { kind: 'keep_photo', imageUrl: 'https://img.example/still.jpg', sourceUrl: 'https://youtu.be/v?t=4' }, 'web_search_relevant_image'],
    ['their own photo', { kind: 'operator_photo', ref: `brand-kit-assets/${WORKSPACE}/mine.png` }, 'operator_upload_selected'],
  ])('%s', async (_what, request, reason) => {
    const context = (await withRequest(request))!
    expect(context.input.slides[0].asset.reasonCode).toBe(reason)
    // The slide was not even asked about.
    expect(visionCalls('plan')).toHaveLength(0)
  })

  it('ENG-2385 — a kept portrait on an event slide is placed with its hold, and any other kept photo without one', async () => {
    const kept = (over: Record<string, unknown>) => withRequest({ kind: 'keep_photo', imageUrl: 'https://img.example/still.jpg', sourceUrl: 'https://page.example/a', ...over } as never)
    expect((await kept({ portrait: true }))!.input.slides[0].asset.reasonCodes).toEqual(expect.arrayContaining(['kept_for_new_words', 'named_person_portrait']))
    expect((await kept({}))!.input.slides[0].asset.reasonCodes).not.toContain('named_person_portrait')
    // ENG-2444 — and a kept portrait its page named, with its own hold.
    const page = (await kept({ pagePortrait: true }))!.input.slides[0].asset.reasonCodes
    expect(page).toEqual(expect.arrayContaining(['kept_for_new_words', 'named_person_page_portrait']))
    expect(page).not.toContain('named_person_portrait')
  })

  it('ENG-2402 — a kept photo found under a short form of the name is placed with its hold', async () => {
    const kept = (over: Record<string, unknown>) => withRequest({ kind: 'keep_photo', imageUrl: 'https://img.example/still.jpg', sourceUrl: 'https://page.example/a', ...over } as never)
    expect((await kept({ shortName: true }))!.input.slides[0].asset.reasonCodes).toEqual(expect.arrayContaining(['kept_for_new_words', 'person_named_by_short_name']))
    expect((await kept({}))!.input.slides[0].asset.reasonCodes).not.toContain('person_named_by_short_name')
  })

  it('a picture note or "find a photo": the search answers it, and the note is never reported as followed by the saved photo', async () => {
    const context = (await withRequest({ kind: 'search_again', subject: 'a glass on a terrace', excludePages: [], triedQueries: [] }))!
    expect(context.input.slides[0].asset.reasonCode).not.toBe('brand_product_photo')
    expect(photoNoteFollowed({ content_asset: { asset_type: 'real_photo', reason_code: 'brand_product_photo' } }, 'a glass on a terrace')).toBe(false)
    expect(photoNoteFollowed({ content_asset: { asset_type: 'real_photo', reason_code: 'web_search_relevant_image' } }, 'a glass on a terrace')).toBe(true)
  })

  it('artwork chosen for a slide, and an "illustrations only" deck', async () => {
    const chosen = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }], formatIntent: { photoPolicy: 'real_photos', noIllustrations: true } }), WORKSPACE, { ...PAINTED, photoDesk: false, repaintOnly: [1], noPhotoArtwork: { by: 'operator', positions: [1] } }))!
    expect(chosen.input.slides[0].asset.reasonCodes).toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
    const drawn = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }], formatIntent: { photoPolicy: 'illustrations_only' } }), WORKSPACE, PAINTED))!
    expect(drawn.input.slides.some((slide) => slide.asset.brandProduct)).toBe(false)
    expect(visionCalls('plan')).toHaveLength(0)
  })
})

describe('ENG-2326 review 1 — the product AND its version must match', () => {
  const plan = (params: { answers: Answers; slides: Array<{ position: number; headline: string; body?: string }>; brief?: string }) => {
    answerVision(params.answers)
    return planBrandProductSlides({ brandName: 'B', photos: [{ assetId: 'p', ref: 'r', png: canPng, width: 900, height: 1600 }], articleTitle: 't', slides: params.slides, ...(params.brief ? { brief: params.brief } : {}) })
  }
  const TUNA = { product: 'yellow Lick & Purr box', version: 'tuna', flavour: 'tuna', label_words: ['LICK & PURR', 'TUNA'] }
  const FLAVOURS = [{ name: 'chicken', kind: 'flavour', photos: [] }, { name: 'tuna', kind: 'flavour', photos: [1] }, { name: 'chicken and salmon', kind: 'flavour', photos: [] }]

  it('Lick & Purr d69813a2: only the tuna slide takes the tuna box, whatever the plan said', async () => {
    const result = await plan({
      answers: { own: [1, 2, 3, 4], range: FLAVOURS, photo: TUNA },
      slides: [
        { position: 1, headline: 'Three flavours your kitty will love.' },
        { position: 2, headline: 'Smooth chicken purée in a squeeze stick.' },
        { position: 3, headline: 'Tuna for the fish fans.' },
        { position: 4, headline: 'Chicken and salmon blended into one purée.' },
      ],
    })
    expect([...result.bySlide.keys()]).toEqual([3])
    expect([...result.ownOther.keys()]).toEqual([1, 2, 4])
    expect(result.ownOther.get(2)).toBe('it names chicken, which the saved photo does not show')
    // "TUNA" is an allowed label word on the tuna slide alone.
    expect(result.bySlide.get(3)!.slide.labelWords).toContain('TUNA')
  })

  it('a slide that names no flavour does not take one of several', async () => {
    const result = await plan({ answers: { own: [1], range: FLAVOURS, photo: TUNA }, slides: [{ position: 1, headline: 'Keep a pouch by the carrier' }] })
    expect(result.bySlide.size).toBe(0)
  })

  it('Everflask: the Camp Mug, the chug lid and the straw lid never get the carry-loop bottle; its own cap does', async () => {
    const result = await plan({
      answers: {
        own: [1, 2, 3, 4],
        photo: { product: 'green Everflask bottle', version: 'forest green, carry-loop cap' },
        range: [{ name: 'carry-loop cap', kind: 'part', photos: [1] }, { name: 'chug lid', kind: 'part', photos: [] }, { name: 'straw lid', kind: 'part', photos: [] }, { name: 'Camp Mug', kind: 'product', photos: [] }],
      },
      slides: [{ position: 1, headline: 'CARRY-LOOP CAP' }, { position: 2, headline: 'CHUG LID' }, { position: 3, headline: 'STRAW LID' }, { position: 4, headline: 'BRING OUT THE CAMP MUG' }],
    })
    expect([...result.bySlide.keys()]).toEqual([1])
  })

  it('several versions at once never take a photo of one', async () => {
    const result = await plan({ answers: { own: [1], photo: { version: 'carry-loop cap' } }, slides: [{ position: 1, headline: 'PICK YOUR LID', body: 'Three lids fit the same mouth' }] })
    expect(result.bySlide.size).toBe(0)
    for (const said of ['Three flavours', 'Which colours?', 'pick your lid', 'two new blends', 'All sizes']) expect(saysSeveralVersions(said), said).toBe(true)
    for (const said of ['Steeped for 24 hours', 'One thumb opens it', 'Keep your bottle close']) expect(saysSeveralVersions(said), said).toBe(false)
    // ENG-2421 — when the painter draws the product, colours are not versions that keep it off.
    expect(saysSeveralVersions('Which colours?', { coloursDrawn: true })).toBe(false)
  })

  it('a can with no flavour printed, which the brief says always looks like this, may stand for its blends (Kettle & Co)', async () => {
    const answers: Answers = { own: [1], range: [{ name: 'Signature', kind: 'flavour', photos: [] }] }
    const slides = [{ position: 1, headline: 'KETTLE & CO SIGNATURE' }]
    expect((await plan({ answers: { ...answers, always: true }, slides })).bySlide.size).toBe(1)
    expect((await plan({ answers, slides })).bySlide.size).toBe(0)
    // Never over a flavour the pack prints.
    expect((await plan({ answers: { ...answers, always: true, photo: TUNA }, slides })).bySlide.size).toBe(0)
  })

  it('review 2 — a size the photo does not print is refused, unless the brief gives just that size', async () => {
    const slides = [{ position: 1, headline: 'The 330 ml can' }]
    expect((await plan({ answers: { own: [1] }, slides })).bySlide.size).toBe(0)
    expect((await plan({ answers: { own: [1], range: [{ name: '330 ml', kind: 'size', photos: [1] }] }, slides })).bySlide.size).toBe(0)
    expect((await plan({ answers: { own: [1], photo: { label_words: ['COLD BREW', '330ML'] } }, slides })).bySlide.size).toBe(1)
    expect((await plan({ answers: { own: [1], range: [{ name: '330 ml can', kind: 'size', photos: [] }] }, slides, brief: 'Our 330ml can.' })).bySlide.size).toBe(1)
    expect((await plan({ answers: { own: [1] }, slides, brief: '330 ml and 500 ml cans.' })).bySlide.size).toBe(0)
    expect((await plan({ answers: { own: [1] }, slides: [{ position: 1, headline: 'The large bottle' }] })).bySlide.size).toBe(0)
    for (const [said, sizes] of [['a 12-oz can', ['12 oz']], ['0,5 litres', ['0.5 l']], ['a 4-pack', ['4 pack']], ['Family size', ['family']], ['Steeped for 24 hours', []], ['Three lids', []], ['Roasted medium', []]] as const) expect(sizesIn(said), said).toEqual(sizes)
  })

  it('the second look refuses what the first missed, and a slide it leaves out', async () => {
    const slides = [{ position: 1, headline: 'Oat' }, { position: 2, headline: 'Straight from the can' }]
    expect([...(await plan({ answers: { own: [1, 2], missing: { 1: ['oat milk'] } }, slides })).bySlide.keys()]).toEqual([2])
  })

  it('a name the plan gives a slide but never matched to a photo is refused', async () => {
    expect((await plan({ answers: { own: [1], names: { 1: ['Blush'] } }, slides: [{ position: 1, headline: 'One patch' }] })).bySlide.size).toBe(0)
  })
})

describe('ENG-2326 review 2 — only a clear photo of one product counts', () => {
  it.each([
    ['two people in branded tees', { packshot: false, people: 'subject', product: 'A47 tee' }],
    ['a product worn by a person', { packshot: true, people: 'subject', product: 'black tee' }],
    ['a photo the plan could not name', { packshot: true, people: 'none', product: '' }],
  ])('%s: the deck is exactly as before', async (_what, photo) => {
    foundPhotoOn(1)
    answerVision({ own: [1, 5], photo })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'people' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.brandProduct).toBeUndefined()
    expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
  })
  it('a hand holding it is fine', async () => {
    answerVision({ own: [5], photo: { people: 'hand' } })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, PAINTED))!
    expect(context.input.slides[4].asset.reasonCode).toBe('brand_product_photo')
  })
})

describe('ENG-2326 review 3 — only a photo about to stand for the brand\'s product is judged', () => {
  it('ENG-2421 — a picture slide not about the product shows the product anyway, in its own scene, never the found photo', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.input.slides[0].asset).toMatchObject({ reasonCode: 'brand_product_photo', brandProduct: { assetId: 'can', use: 'reference', scene: true } })
    // The painter paints every slide of this deck a picture, so each shows the product in its own scene.
    expect(context.input.slides.slice(1, 4).every((slide) => slide.asset.brandProduct?.scene === true)).toBe(true)
    expect(context.input.slides[4].asset.brandProduct).toMatchObject({ use: 'reference' })
    expect(context.input.slides[4].asset.brandProduct).not.toHaveProperty('scene')
  })

  it('ENG-2421 review — a slide about another company or a person, or on a deck asked for real photos, is left as it was', async () => {
    foundPhotoOn(1)
    answerVision({ own: [5], noScene: [1] })
    const other = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(other.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    // Even with the found-photo check failing, a slide that is not about the product keeps its found photo.
    answerVision({ own: [5], noScene: [1], fail: 'check' })
    const failing = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(failing.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
    answerVision({ own: [5] })
    const real = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }], formatIntent: { photoPolicy: 'real_photos' } }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(real.input.slides.some((slide) => slide.asset.brandProduct?.scene)).toBe(false)
  })
  it('a real person\'s photo is never judged or replaced', async () => {
    foundPhotoOn(1)
    mocks.kinds.mockReturnValue('person')
    const deck: Deck = [{ headline: 'Amina Rahman drinks our cold brew', role: 'cover' }, ...KETTLE.slice(1)]
    for (const answers of [{ own: [1] }, { other: [1] }]) {
      answerVision({ ...answers, shows: { 1: 'other' } })
      const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
      expect(context.subjectRequirements[0].personEntities).not.toEqual([])
      expect(context.input.slides[0].asset.reasonCode).not.toBe('brand_product_photo')
      expect(context.input.slides[0].asset.reasonCodes ?? []).not.toContain(OTHER_PRODUCT_PHOTO_DROPPED_CODE)
    }
    expect(visionCalls('check')).toHaveLength(0)
  })
})

describe('ENG-2326 review 5 and 6 — the photo itself: real pixels, once, and only big enough', () => {
  const realDeck = (photos = [{ id: 'can' }], keptPhotoUrls?: string[]) => loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos, formatIntent: { photoPolicy: 'real_photos' } }), WORKSPACE, { ...PAINTED, photoDesk: false, ...(keptPhotoUrls ? { keptPhotoUrls } : {}) })
  beforeEach(() => answerVision({ own: [1, 2, 3, 4, 5] }))

  it('a real-photo deck places the photo itself, on a picture layout only', async () => {
    const context = (await realDeck())!
    expect(context.input.slides[0].asset.brandProduct).toMatchObject({ use: 'photo' })
    expect(context.input.slides.slice(1).some((slide) => slide.asset.brandProduct)).toBe(false)
  })
  it('one slide of the deck: another picture slide is as before, and so is a redo while a kept slide shows it', async () => {
    mocks.profile.value = { ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) => (archetype.role === 'text_editorial' ? { ...archetype, mediaMode: 'inset_card' as const } : archetype)) }
    const context = (await realDeck())!
    expect(context.input.slides.map((slide) => Boolean(slide.asset.brandProduct))).toEqual([true, false, false, false, false])
    expect(context.brandProduct!.record).toMatchObject({ not_used: [2, 3, 4, 5].map((position) => ({ position, why: 'the photo is on another slide' })) })
    // ENG-2418 — a picture made for those slides is drawn from the saved photo, never a generic product.
    expect([...context.brandProduct!.drawFrom!.keys()].sort()).toEqual([2, 3, 4, 5])
    expect(context.brandProduct!.drawFrom!.get(2)).toMatchObject({ url: expect.stringMatching(/^data:image\/png;base64,/), note: expect.stringContaining('orange Kettle & Co cold brew can') })
    // One encoding of the photo, shared by every slide that draws from it.
    expect(context.brandProduct!.drawFrom!.get(2)!.url).toBe(context.brandProduct!.drawFrom!.get(5)!.url)
    expect(context.brandProduct!.record).toMatchObject({ drawn_from_photo: [2, 3, 4, 5] })
    expect(context.brandProduct!.record).not.toHaveProperty('product_scenes')
    const redo = (await realDeck([{ id: 'can' }], [`brand-kit-assets/${WORKSPACE}/kit/can.png`]))!
    expect(redo.input.slides.some((slide) => slide.asset.brandProduct)).toBe(false)
  })
  it('a photo too small for the slide is not placed', async () => {
    canPng = await sharp({ create: { width: 300, height: 500, channels: 3, background: '#f26a21' } }).png().toBuffer()
    const context = (await realDeck())!
    expect(context.input.slides.some((slide) => slide.asset.brandProduct)).toBe(false)
    expect(context.brandProduct!.record).toMatchObject({ not_used: [{ position: 1, why: 'the photo is too small for this slide' }] })
  })
})

describe('ENG-2412 — where the photo itself cannot go, a painted slide paints the product from it', () => {
  it('one slide takes the photo; a painted slide it cannot go on paints from it; a real-photo or template deck gets nothing', () => {
    const base = { painted: true, realPhotosAsked: false }
    expect(productPhotoUse({ ...base, itself: true, problem: null })).toBe('photo')
    expect(productPhotoUse({ ...base, itself: false, problem: null })).toBe('reference')
    for (const problem of ['the photo is on another slide', 'the photo is too small for this slide']) {
      expect(productPhotoUse({ ...base, itself: true, problem })).toBe('reference')
      expect(productPhotoUse({ ...base, itself: true, problem, realPhotosAsked: true })).toBe('none')
      expect(productPhotoUse({ ...base, itself: true, problem, painted: false })).toBe('none')
    }
  })
})

describe('ENG-2326 review 8 — time, and photos', () => {
  it('no call is started without its time, and the deck is as before', async () => {
    expect(brandProductCallMs(undefined)).toBe(15_000)
    expect(brandProductCallMs(1_000_000, 1_000_000 - 130_000)).toBe(10_000)
    expect(brandProductCallMs(1_000_000, 1_000_000 - 121_000)).toBe(0)
    foundPhotoOn(1)
    answerVision({ own: [5], other: [1] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false, deadlineAt: Date.now() + 60_000 }))!
    expect(mocks.vision).not.toHaveBeenCalled()
    expect(context.input.slides[0].asset.reasonCode).toBe('verified_source_relevant_image')
  })
  it('looks at up to eight saved photos, not three', async () => {
    const photos = Array.from({ length: 11 }, (_, index) => ({ id: `p${index}` }))
    expect(await loadBrandProductPhotos(fakeClient({ deck: KETTLE, origin: 'chat', photos }), WORKSPACE)).toHaveLength(8)
  })
  it('ENG-2411: a style round\'s painted slides are never the product photo, however new', async () => {
    const painted = Array.from({ length: 17 }, (_, index) => ({ id: `painted-${index}`, storage_path: `${WORKSPACE}/kit/style-sets/f7ecf9e1-c628-4686-91af-76ff868231c7/${'ABCDE'[index % 5]}/v1/${index}.png` }))
    const photos = await loadBrandProductPhotos(fakeClient({ deck: KETTLE, origin: 'chat', photos: [...painted, { id: 'bottle' }] }), WORKSPACE)
    expect(photos?.map((photo) => photo.assetId)).toEqual(['bottle'])
    expect(await loadBrandProductPhotos(fakeClient({ deck: KETTLE, origin: 'chat', photos: painted }), WORKSPACE)).toBeNull()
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
    answerVision({ own: [1], photo: { packshot: false } })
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

  it('ENG-2330 — what is printed on it stays on it, spelled as printed; a product with none gets none', () => {
    const printed = brandProductPromptRules({ ...product, labelWords: ['KETTLE & CO', 'COLD BREW'] }, 'photographic')
    for (const said of [printed.picture, printed.closingNote]) expect(said).toContain('"KETTLE & CO", "COLD BREW"')
    expect(printed.picture).toContain('KEEP WHAT IS PRINTED ON IT')
    expect(printed.picture).toContain('Where CONTENT shows no logo, name or label on the product, it has none here either')
    // No words read on the photo: none are named.
    expect(rules.picture).not.toContain('Its print reads')
    expect(brandProductIllustratedRules({ ...product, labelWords: ['COLD BREW'] }, rules).picture).toContain('"COLD BREW"')
  })

  it('ENG-2330 — the rules against logos are about the rest of the slide, on a product slide only', () => {
    const prompt = (photoRules?: typeof rules) => buildCarouselAiRawReferencePrompt({
      input: { runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, slides: [{ position: 1 }], styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, theme: { brandName: 'Kettle & Co', background: '#f26a21', foreground: '#000', accent: '#a5401a', headingFont: 'sans', bodyFont: 'sans', brandMarkUrl: 'https://x/logo.png', logoPlacement: { position: 'top_right', size: 'small' } } } as never,
      slide: { position: 1, kind: 'cover', headline: 'KETTLE & CO SIGNATURE', body: '', asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo' } } as never,
      manifest: { version: 1, slidePosition: 1, logoStamped: true, entries: [{ role: 'content', url: 'https://signed.example/can.png' }] },
      ...(photoRules ? { photoRules } : {}),
    })
    expect(prompt(rules)).toContain('Do not paint any logo')
    expect(prompt(rules)).toContain(PRODUCT_MARKS_RULE)
    expect(prompt()).not.toContain('THE PRINT ON THE PRODUCT')
  })

  it('ENG-2424 — a scene slide turns the product to show what its words are about', () => {
    expect(brandProductPromptRules({ ...product, scene: true }, 'photographic').picture).toContain('its sole facing the camera when they are about the sole')
    expect(brandProductPromptRules(product, 'photographic').picture).not.toContain('its sole facing the camera')
  })

  it('a drawn deck draws it', () => {
    expect(brandProductPromptRules(product, 'illustration').picture).toContain('drawn in STYLE\'s own illustration treatment')
  })

  it('the other slides are told whose carousel it is', () => {
    const note = brandProductDeckNote({ brandName: 'Kettle & Co' })
    expect(note).toContain('KETTLE & CO\'S OWN CAROUSEL')
    // It never names the saved photo's product: this slide is about another version of it.
    expect(note).not.toContain('it is')
    expect(publicBrandName('Kettle & Co (MCP)')).toBe('Kettle & Co')
  })
})

describe('ENG-2326 — the record staff and the caption read', () => {
  const copy = (slide: Record<string, unknown>) => ({ render_metadata: { qa_snapshot: { slides: [{ position: 1, ...slide }] } } })
  const asset = { asset_type: 'real_photo', reason_code: 'brand_product_photo', source_url: `brand-kit-assets/${WORKSPACE}/kit/can.png`, reason_codes: [BRAND_PRODUCT_PHOTO_CODE], brand_product: { asset_id: 'can', product: 'orange can', why: 'names the can', shown: 'photo' } }

  it('says which picture and why, and that AI painted it', () => {
    const [reason] = slidePhotoReasons(copy({ content_asset: asset, picture_register: 'photographic', reason_codes: [] }))
    expect(reason).toMatchObject({ position: 1, outcome: 'ai_photo_style' })
    expect(reason.why).toBe('The brand’s own product, from its saved brand photo. It shows: orange can. Why this slide: names the can. AI painted the picture from that photo, and the caption says some images are AI-generated.')
  })

  it('a template slide carrying the photo itself is a photo; one with no room for it says so', () => {
    expect(slidePhotoReasons(copy({ content_asset: asset, reason_codes: [] }))[0]).toMatchObject({ outcome: 'photo' })
    expect(slidePhotoReasons(copy({ content_asset: { ...asset, rendered: false }, reason_codes: [] }))[0]).toMatchObject({ outcome: 'no_picture_by_design' })
  })

  it('review 7 — a slide AI drew from the photo is never called a photo; nor is one whose record does not say', () => {
    for (const shown of ['drawn', undefined]) {
      const [reason] = slidePhotoReasons(copy({ content_asset: { ...asset, brand_product: { ...asset.brand_product, shown } }, reason_codes: [] }))
      expect(reason.outcome).toBe('no_photo')
      expect(reason.why).toContain('AI drew the picture from that photo')
    }
    expect(slidePhotoReasons(copy({ content_asset: { ...asset, brand_product: { ...asset.brand_product, shown: 'painted' } }, reason_codes: [] }))[0].outcome).toBe('ai_photo_style')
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
  const photos = () => [{ assetId: 'can', ref: 'brand-kit/x', png: canPng, width: 900, height: 1600 }]
  it('a photo number that does not exist is no photo, and a slide it was not asked about is ignored', async () => {
    mocks.vision.mockResolvedValue({ finishReason: 'stop', content: JSON.stringify({ photos: [{ photo: 1, packshot: true, people: 'none', product: 'can' }], range: [], slides: [{ position: 1, match: 'exact', photo: 9 }, { position: 7, match: 'exact', photo: 1 }] }) })
    const plan = await planBrandProductSlides({ brandName: 'B', photos: photos(), articleTitle: 't', slides: [{ position: 1, headline: 'h' }] })
    expect(plan.bySlide.size).toBe(0)
    expect([...plan.ownOther.keys()]).toEqual([1])
  })
  it('an unfinished reply, or one with no range, plans nothing', async () => {
    for (const reply of [{ finishReason: 'length', content: '{"photos":[' }, { finishReason: 'stop', content: JSON.stringify({ photos: [{ photo: 1, packshot: true, people: 'none', product: 'can' }], slides: [{ position: 1, match: 'exact', photo: 1 }] }) }]) {
      mocks.vision.mockResolvedValue(reply)
      const plan = await planBrandProductSlides({ brandName: 'Kettle & Co', photos: photos(), articleTitle: 't', slides: [{ position: 1, headline: 'Kettle & Co cans' }] })
      expect(plan.status).toBe('failed')
      expect(plan.bySlide.size).toBe(0)
    }
  })
})

describe('ENG-2421 — a colour never keeps the product off a slide', () => {
  const range = [
    { name: 'dark green', kind: 'colour' as const, photos: [1] },
    { name: 'sand', kind: 'colour' as const, photos: [] },
  ]
  const photo = { number: 1, version: 'dark green', flavour: '', always: false }
  it('a slide that names no colour, a colour no photo shows, or several colours, still takes the saved photo', () => {
    for (const said of ['Hand wash your Trail Bottle.', 'Now in sand.', 'Available in four colours.']) {
      expect(versionConflict({ said, names: said.includes('sand') ? ['sand'] : [], range, photo, coloursDrawn: true }), said).toBeNull()
    }
    // A deck that places the photo itself keeps the colour checks: the photo's colour is the one shown.
    expect(versionConflict({ said: 'Now in sand.', names: ['sand'], range, photo })).toContain('sand')
    expect(versionConflict({ said: 'Hand wash your Trail Bottle.', names: [], range, photo })).toContain('colour')
  })
  it('review — a colour another saved photo shows is that photo\'s', () => {
    const withSand = [range[0], { name: 'sand', kind: 'colour' as const, photos: [2] }]
    expect(versionConflict({ said: 'Now in sand.', names: ['sand'], range: withSand, photo, coloursDrawn: true })).toContain('sand')
  })
  it('a flavour or size the photo does not show still does', () => {
    expect(versionConflict({ said: 'Try the tuna one', names: ['tuna'], range: [{ name: 'tuna', kind: 'flavour', photos: [] }], photo })).toContain('tuna')
    expect(versionConflict({ said: 'The 1 l bottle', names: [], range: [], photo })).toContain('1 l')
  })
})

describe('ENG-2421 review — scenes are extra: they never change how the rest of the plan stands', () => {
  const photo = (assetId: string) => ({ assetId, ref: `r/${assetId}`, png: canPng, width: 900, height: 1600 })
  const slides = [{ position: 1, headline: 'Meet our Camp Mug' }, { position: 2, headline: 'Rinse it after the hike' }]
  const reply = (scene2: Record<string, unknown> = {}) => ({
    photos: [{ photo: 1, packshot: true, people: 'none', product: 'dark green Everflask bottle', version: '', flavour: '', label_words: [] }, { photo: 2, packshot: true, people: 'none', product: 'sand Everflask bottle', version: '', flavour: '', label_words: [] }],
    range: [{ name: 'dark green', kind: 'colour', photos: [1] }, { name: 'sand', kind: 'colour', photos: [2] }, { name: 'Camp Mug', kind: 'product', photos: [] }],
    always_this: null, whole_deck: [],
    slides: [{ position: 1, names: ['Camp Mug'], match: 'other', photo: 1, why: 'another item' }, { position: 2, names: [], match: 'none', scene_ok: true, photo: 1, why: 'care', ...scene2 }],
  })
  const answer = (plan: unknown, verify: () => unknown) => mocks.vision.mockImplementation(async (system: string) => {
    if (kindOf(system) === 'verify') return verify()
    return { finishReason: 'stop', content: JSON.stringify(kindOf(system) === 'parts' ? { photos: [] } : plan) }
  })
  const run = (said = slides) => planBrandProductSlides({ brandName: 'Everflask', photos: [photo('green'), photo('sand')], articleTitle: 't', slides: said, fillScenes: true })

  it('a scene the second look turns down, or a second look that fails, leaves the slide as it was and the guards in place', async () => {
    answer(reply(), () => ({ finishReason: 'stop', content: JSON.stringify({ slides: [{ position: 2, missing: ['gasket'] }] }) }))
    const turnedDown = await run()
    expect(turnedDown.bySlide.size).toBe(0)
    expect([...turnedDown.ownOther.keys()]).toEqual([1])
    answer(reply(), () => { throw new Error('vendor down') })
    const failed = await run()
    expect(failed.status).toBe('planned')
    expect(failed.bySlide.size).toBe(0)
    expect([...failed.ownOther.keys()]).toEqual([1])
  })

  it('a scene that names a colour another saved photo shows takes that photo', async () => {
    answer(reply({ names: ['sand'] }), () => ({ finishReason: 'stop', content: JSON.stringify({ slides: [{ position: 2, missing: [] }] }) }))
    const result = await run([slides[0], { position: 2, headline: 'Now in sand: rinse it after the hike' }])
    expect(result.bySlide.get(2)?.slide).toMatchObject({ assetId: 'sand', scene: true })
  })
})

describe('ENG-2421 / ENG-2330 (Andre, 27 Nov) — a lid slide shows the WHOLE saved bottle, never a made-up part', () => {
  const photo = () => ({ assetId: 'bottle', ref: 'r/bottle', png: canPng, width: 900, height: 1600 })
  // Production fd03634f ("Pick your lid") and 2a9a10d9 (day-hike tips), as the plan answered them.
  const slides = [
    { position: 1, headline: 'Pick your lid', body: 'Three lids, one bottle.' },
    { position: 2, headline: 'Carry-loop cap', body: 'Hook it on your pack.' },
    { position: 3, headline: 'Chug lid', body: 'Fast sips on the climb.' },
    { position: 4, headline: 'Straw lid', body: 'Sip without stopping.' },
    { position: 5, headline: 'Carry it on every trail', body: 'Clip it on and go.' },
    { position: 6, headline: 'Meet the Camp Mug', body: 'Our new mug for the fire.' },
    { position: 7, headline: 'Meet the Trail Cap', body: 'A hat for sunny climbs.' },
    { position: 8, headline: 'Top picks for the weekend', body: 'Our favourite gear.' },
  ]
  const plan = {
    photos: [{ photo: 1, packshot: true, people: 'none', product: 'green bottle with handle cap Everflask', version: '', flavour: '', label_words: ['EVERFLASK'] }],
    range: [
      { name: 'carry-loop cap', kind: 'part', photos: [1] },
      { name: 'chug lid', kind: 'part', photos: [] },
      { name: 'straw lid', kind: 'part', photos: [] },
      { name: 'Camp Mug', kind: 'product', photos: [] },
      { name: 'Trail Cap', kind: 'product', photos: [] },
    ],
    always_this: null, whole_deck: [],
    slides: [
      { position: 1, names: [], match: 'other', photo: 1, why: 'Names multiple interchangeable lids' },
      { position: 2, names: ['carry-loop cap'], match: 'exact', photo: 1, why: 'Focuses on carry-loop cap shown in photo 1' },
      { position: 3, names: ['chug lid'], match: 'other', photo: 1, why: 'Names chug lid not in photo 1' },
      { position: 4, names: ['straw lid'], match: 'other', photo: 1, why: 'Names straw lid not in photo 1' },
      { position: 5, names: [], match: 'unsure', photo: null, why: 'refers to carrying it but product is not explicitly named' },
      { position: 6, names: ['Camp Mug'], match: 'other', photo: 1, why: 'another item of the brand' },
      { position: 7, names: ['Trail Cap'], match: 'other', photo: 1, why: 'a hat, another item' },
      { position: 8, names: [], match: 'other', photo: 1, why: 'several items' },
    ],
  }
  beforeEach(() => { mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
    const kind = kindOf(system)
    const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
    const content = kind === 'plan' ? plan
      : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: [] })) }
      : { photos: [{ photo: 1, parts: ['cap', 'handle', 'body', 'logo'] }] }
    return { finishReason: 'stop', content: JSON.stringify(content) }
  }) })
  const run = (fillScenes: boolean) => planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Pick your lid', slides, fillScenes })

  it('on a painted deck every lid slide and the "carry it" slide are drawn from the saved photo, with the part in focus; another item is not', async () => {
    const result = await run(true)
    expect([...result.bySlide.keys()].sort()).toEqual([1, 2, 3, 4, 5])
    expect(result.bySlide.get(1)!.slide.focus).toBe('lid')
    expect(result.bySlide.get(2)!.slide.focus).toBeUndefined()
    expect(result.bySlide.get(3)!.slide.focus).toBe('chug lid')
    expect(result.bySlide.get(4)!.slide.focus).toBe('straw lid')
    expect(result.bySlide.get(5)!.slide).toMatchObject({ assetId: 'bottle' })
    expect(result.bySlide.get(5)!.slide.focus).toBeUndefined()
    // Another item (the mug; a "Trail Cap" the plan lists as a product, not a part), or "other" naming nothing that is
    // not about several of a part ("Top picks"), keeps the photo off. Only the named items no photo shows are held.
    expect([...result.ownOther.keys()]).toEqual([6, 7, 8])
    expect([...result.notShown]).toEqual([[6, ['Camp Mug']], [7, ['Trail Cap']]])
    // The plan is told a lid is never another product; the second look that a lid is never missing.
    expect(String(visionCalls('plan')[0][0])).toContain('PARTS, for this carousel only (ENG-2421)')
    expect(String(visionCalls('verify')[0][0])).toContain('a lid, cap, straw, strap or other part of it')
  })

  it('a deck that places the photo itself is checked exactly as before: a lid it does not show keeps the photo off', async () => {
    const result = await run(false)
    expect([...result.bySlide.keys()]).toEqual([2])
    expect([...result.ownOther.keys()].sort()).toEqual([1, 3, 4, 5, 6, 7, 8])
    expect(result.withoutProduct.size).toBe(0)
  })

  it('the lid is only a focus: parts never count as another version on a painted deck', () => {
    const range = plan.range as Parameters<typeof versionConflict>[0]['range']
    const bottle = { number: 1, version: 'loop cap', flavour: '', always: false }
    expect(versionConflict({ said: 'Chug lid', names: ['chug lid'], range, photo: bottle, coloursDrawn: true, partsDrawn: true })).toBeNull()
    expect(versionConflict({ said: 'Pick your lid', names: [], range, photo: bottle, coloursDrawn: true, partsDrawn: true })).toBeNull()
    expect(versionConflict({ said: 'Chug lid', names: ['chug lid'], range, photo: bottle })).toContain('chug lid')
    expect(versionConflict({ said: 'Meet the Camp Mug', names: ['Camp Mug'], range, photo: bottle, coloursDrawn: true, partsDrawn: true })).toContain('Camp Mug')
    expect(unshownParts({ said: 'Chug lid', names: ['chug lid'], range, photo: 1 })).toEqual(['chug lid'])
    expect(unshownParts({ said: 'Carry-loop cap', names: ['carry-loop cap'], range, photo: 1 })).toEqual([])
    // Review — "twist your cap" is one cap, the photo's: never a focus, so its close-up stays.
    expect(unshownParts({ said: 'Twist your cap tight', names: [], range, photo: 1 })).toEqual([])
    expect(unshownParts({ said: 'Pick your lid', names: [], range, photo: 1 })).toEqual(['lid'])
  })

  it('the painter shows the whole product toward the part, and keeps the words off the product', () => {
    const rules = brandProductPromptRules({ product: 'green Everflask bottle', focus: 'chug lid' }, 'photographic')
    expect(rules.picture).toContain('THE SLIDE\'S WORDS ARE ABOUT ITS CHUG LID')
    expect(rules.picture).toContain('Never that part on its own, and never a separate or made-up part')
    expect(rules.picture).toContain('THE WORDS NEVER SIT ON THE PRODUCT')
    expect(rules.closingNote).toContain('framed toward its chug lid')
    expect(rules.closingNote).toContain('No word of the copy sits on it.')
    expect(brandProductPromptRules({ product: 'green Everflask bottle' }, 'photographic').picture).not.toContain('ARE ABOUT ITS')
    expect(brandProductDrawNote({ product: 'green Everflask bottle', focus: 'chug lid' })).toContain('show the WHOLE product, framed toward that part')
  })

  it('ENG-2424 review — the AI-picture fallback of a scene slide turns the product too', () => {
    expect(brandProductDrawNote({ product: 'green Everflask bottle', scene: true })).toContain('Turn the product to show what the words are about')
    expect(brandProductDrawNote({ product: 'green Everflask bottle' })).not.toContain('Turn the product')
  })
})

describe('ENG-2330 (Andre, 27 Nov) — a painted product deck never paints a blank look-alike', () => {
  it('a picture slide not drawn from the photo is told to show no product; one about a product no photo shows is held', async () => {
    // Slide 2: about another company (no scene); slide 3: another product of the brand.
    answerVision({ own: [1], other: [3], noScene: [2], names: { 3: ['Camp Mug'] }, range: [{ name: 'Camp Mug', kind: 'product', photos: [] }] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect([...context.brandProduct!.withoutProduct!].sort()).toEqual([2, 3])
    expect(context.brandProduct!.record).toMatchObject({ no_product_painted: [2, 3] })
    expect(context.input.slides[2].asset.reasonCodes).toContain(BRAND_PRODUCT_NOT_SHOWN_CODE)
    expect(context.input.slides[1].asset.reasonCodes ?? []).not.toContain(BRAND_PRODUCT_NOT_SHOWN_CODE)
  })

  it('review — a slide the plan was only unsure of shows no product, but is not held', async () => {
    mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
      const kind = kindOf(system)
      const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
      const photos = [1, 2].map((photo) => ({ photo, packshot: true, people: 'none', product: `can ${photo}`, version: `flavour ${photo}`, flavour: `flavour ${photo}`, label_words: [] }))
      const content = kind === 'plan'
        ? { photos, range: [{ name: 'flavour 1', kind: 'flavour', photos: [1] }, { name: 'flavour 2', kind: 'flavour', photos: [2] }], always_this: null, whole_deck: [], slides: positions.map((position) => ({ position, names: [], match: position === 3 ? 'unsure' : 'none', photo: null, scene_ok: false, why: 'perfect for mornings' })) }
        : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: [] })) }
        : { photos: [] }
      return { finishReason: 'stop', content: JSON.stringify(content) }
    })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }, { id: 'can-2' }] }), WORKSPACE, { ...PAINTED, photoDesk: false }))!
    expect(context.brandProduct!.withoutProduct!.has(3)).toBe(true)
    expect(context.input.slides[2].asset.reasonCodes ?? []).not.toContain(BRAND_PRODUCT_NOT_SHOWN_CODE)
  })

  it('a deck that places real photos is left as it was', async () => {
    answerVision({ own: [1], other: [3], noScene: [2], names: { 3: ['Camp Mug'] }, range: [{ name: 'Camp Mug', kind: 'product', photos: [] }] })
    const context = (await loadHtmlCarouselContext('run-1', fakeClient({ deck: KETTLE, origin: 'chat', photos: [{ id: 'can' }] }), WORKSPACE, { photoDesk: false }))!
    expect(context.brandProduct?.withoutProduct).toBeUndefined()
    expect(context.input.slides[2].asset.reasonCodes ?? []).not.toContain(BRAND_PRODUCT_NOT_SHOWN_CODE)
  })
})

describe('ENG-2330 (Andre, 27 Nov, production e07510cd) — a slide naming the bottle and a mug shows only the real bottle', () => {
  const photo = () => ({ assetId: 'bottle', ref: 'r/bottle', png: canPng, width: 900, height: 1600 })
  const slides = [
    { position: 1, headline: 'Caring for steel after the trail', body: 'Hand wash your Trail Bottle and Camp Mug.' },
    { position: 2, headline: 'The Camp Mug', body: 'Rinse it after every fire.' },
  ]
  const plan = {
    photos: [{ photo: 1, packshot: true, people: 'none', product: 'dark green steel bottle by Everflask', version: '', flavour: '', label_words: ['EVERFLASK'] }],
    range: [{ name: 'Trail Bottle', kind: 'product', photos: [1] }, { name: 'Camp Mug', kind: 'product', photos: [] }],
    always_this: null, whole_deck: [],
    slides: [
      { position: 1, names: ['Trail Bottle', 'Camp Mug'], match: 'other', photo: 1, why: 'names Trail Bottle and Camp Mug together' },
      { position: 2, names: ['Camp Mug'], match: 'other', photo: 1, why: 'another item' },
    ],
  }
  const verifyPrompts: string[] = []
  beforeEach(() => {
    verifyPrompts.length = 0
    mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
      const kind = kindOf(system)
      if (kind === 'verify') verifyPrompts.push(prompt)
      const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
      const content = kind === 'plan' ? plan : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: [] })) } : { photos: [{ photo: 1, parts: ['lid', 'body', 'logo'] }] }
      return { finishReason: 'stop', content: JSON.stringify(content) }
    })
  })

  it('the cover is drawn from the saved photo with the mug left out; the mug-only slide shows no product and is held', async () => {
    const result = await planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Steel care', slides, fillScenes: true })
    expect(result.bySlide.get(1)!.slide).toMatchObject({ assetId: 'bottle', without: ['Camp Mug'] })
    expect([...result.notShown]).toEqual([[2, ['Camp Mug']]])
    // The second look is told the mug is left out, so it does not refuse the cover for it.
    expect(verifyPrompts[0]).toContain('"left_out":["Camp Mug"]')
    const off = await planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Steel care', slides })
    expect(off.bySlide.size).toBe(0)
  })

  it('review — the mug\'s own lid never pairs with the bottle; a pairing the second look refuses is held for the mug', async () => {
    const lidPlan = { ...plan, slides: [{ position: 1, names: ['Camp Mug', 'lid'], match: 'other', photo: 1, why: 'the mug lid' }, plan.slides[1]] }
    mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
      const kind = kindOf(system)
      const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
      const content = kind === 'plan' ? lidPlan : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: [] })) } : { photos: [] }
      return { finishReason: 'stop', content: JSON.stringify(content) }
    })
    const lid = await planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Mug care', slides: [{ position: 1, headline: 'The Camp Mug\'s new lid' }, slides[1]], fillScenes: true })
    expect(lid.bySlide.has(1)).toBe(false)
    expect(lid.notShown.get(1)).toEqual(['Camp Mug'])

    mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
      const kind = kindOf(system)
      const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
      const content = kind === 'plan' ? plan : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: ['Camp Mug'] })) } : { photos: [] }
      return { finishReason: 'stop', content: JSON.stringify(content) }
    })
    const refused = await planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Steel care', slides, fillScenes: true })
    expect(refused.bySlide.has(1)).toBe(false)
    expect(refused.notShown.get(1)).toEqual(['Camp Mug'])
  })

  it('review — a range without the bottle still pairs on the photo\'s own words ("Trail Bottle" for a steel bottle), never on a part word', async () => {
    const bare = { ...plan, range: [plan.range[1]] }
    mocks.vision.mockImplementation(async (system: string, _images: unknown, prompt: string) => {
      const kind = kindOf(system)
      const positions = [...prompt.matchAll(/"position":(\d+)/g)].map((match) => Number(match[1]))
      const content = kind === 'plan' ? bare : kind === 'verify' ? { slides: positions.map((position) => ({ position, missing: [] })) } : { photos: [] }
      return { finishReason: 'stop', content: JSON.stringify(content) }
    })
    const result = await planBrandProductSlides({ brandName: 'Everflask', photos: [photo()], articleTitle: 'Steel care', slides, fillScenes: true })
    expect(result.bySlide.get(1)?.slide.without).toEqual(['Camp Mug'])
  })

  it('the painter is told the mug is not in the picture, nor any stand-in; a no-product slide is told what it must not paint', () => {
    const rules = brandProductPromptRules({ product: 'dark green steel bottle', without: ['Camp Mug'] }, 'photographic')
    expect(rules.picture).toContain('ONLY THIS PRODUCT (ENG-2330): the copy also names Camp Mug')
    expect(rules.closingNote).toContain('Not Camp Mug, nor anything standing in for it')
    expect(brandProductDrawNote({ product: 'bottle', without: ['Camp Mug'] })).toContain('leave it out')
    expect(brandProductNoProductNote({ brandName: 'Everflask', products: 'bottle' }, ['Camp Mug'])).toContain('The words name Camp Mug: never paint it')
  })
})
