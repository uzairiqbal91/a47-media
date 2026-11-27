/**
 * ENG-891 (Andre, 29 Sep) — a photo ask is PAINTED: the painter paints the designed slide with a flat
 * key window where the style set shows its photo, and the untouched photo is composited in. Per slide:
 *  - a window slide paints against its pre-keyed STYLE reference, with no CONTENT reference;
 *  - its fallback chain is: repaint with the other key → hard composite → the photo as a CONTENT
 *    reference, each on the record with its reason code;
 *  - a set with no photo spot, or a cut-out set, redraws the photo in its own medium; a named
 *    person's photo is never redrawn;
 *  - a slide no photo passed the desk for paints the set's picture as artwork.
 */
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const serviceStorage = vi.hoisted(() => ({ download: vi.fn(), from: vi.fn() }))
// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing
// unless a test says otherwise.
const planMocks = vi.hoisted(() => ({ plan: vi.fn(), settle: vi.fn() }))
// ENG-2444 — the picture brief is a model call: these renders run without one.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: async () => ({ status: 'skipped', briefs: [] }),
}))
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: (...args: unknown[]) => planMocks.plan(...args) }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ storage: { from: serviceStorage.from } }) }))

const mocks = vi.hoisted(() => ({
  /** ENG-1889 — the face scan of a placed photo the matcher saw people in. */
  detectFaces: vi.fn(async (..._args: unknown[]): Promise<Array<{ x: number; y: number; width: number; height: number }>> => []),
  coverReadable: vi.fn(async (..._args: unknown[]): Promise<{ status: 'checked'; looked: string[]; hardToRead: string[]; unmeasured: string[] } | { status: 'unavailable'; reason: string }> => ({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })),
  repeats: vi.fn(async (..._args: unknown[]): Promise<{ status: 'checked'; repeats: Array<{ positions: number[]; subject?: string }>; unrelated: Array<{ position: number; picture?: string }>; pictures: Array<{ position: number; shows: string }> } | { status: 'unavailable'; reason: string }> => ({ status: 'checked', repeats: [], unrelated: [], pictures: [] })),
  describe: vi.fn(async (..._args: unknown[]) => ({ summary: '', palette: [] as string[], typography: '', composition: '', treatment: '', excludedSubjects: [] as string[] })),
  loadContext: vi.fn(),
  generate: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
  composeFallback: vi.fn(),
  composeAtSize: vi.fn(),
  recognize: vi.fn(),
  probeAt: vi.fn(),
  probe: vi.fn(),
  figure: vi.fn(),
  download: vi.fn(),
  words: vi.fn(),
  /** ENG-2376 — true: the logo of the paint being stamped is said to be on words, with no place to move it to. */
  logoOverWords: vi.fn((): boolean => false),
}))

vi.mock('@/lib/content/logo-over-words', async (original) => {
  const actual = await original<typeof import('@/lib/content/logo-over-words')>()
  return {
    ...actual,
    placeLogoOffWords: async (params: Parameters<typeof actual.placeLogoOffWords>[0]) => mocks.logoOverWords()
      ? { overlay: params.chosen, overWords: true, record: { status: 'held', unread: 1, places: [], ms: 1 } }
      : actual.placeLogoOffWords(params),
  }
})
vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
  composeHtmlFallbackSlide: (...args: unknown[]) => mocks.composeFallback(...args),
  composeHtmlFallbackSlideAtHeadlineSize: (...args: unknown[]) => mocks.composeAtSize(...args),
  underTintFallbackLayout: (layout?: { photoSpots?: Array<{ pixelReading?: { underTint?: boolean } }> }) => layout?.photoSpots?.[0]?.pixelReading?.underTint ? layout : null,
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
  createReferencePrewarm: () => ({ warm: () => {}, take: () => undefined, snapshot: () => ({ references: 0, startedAt: null, finishedAt: null }) }),
  GraphicModerationError: class GraphicModerationError extends Error {},
  GraphicLadderExhaustedError: class GraphicLadderExhaustedError extends Error {},
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  createCarouselRenderVariant: (...args: unknown[]) => mocks.createVariant(...args),
  completeCarouselRenderVariant: (...args: unknown[]) => mocks.completeVariant(...args),
}))
vi.mock('@/lib/content/eval/carousel-ocr-worker', () => ({
  createLazyCarouselOcrSession: () => ({
    worker: { recognize: (...args: unknown[]) => mocks.recognize(...args) },
    warmUp: () => {},
    terminate: async () => {},
  }),
}))
vi.mock('@/lib/net/safe-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/net/safe-fetch')>()),
  downloadImageAsBase64: (...args: unknown[]) => mocks.download(...args),
}))
// ENG-1804 — the cover's readability look: no model call in this file.
vi.mock('@/lib/content/carousel-cover-readability', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-cover-readability')>()),
  coverWordsHardToRead: (...args: unknown[]) => mocks.coverReadable(...args),
}))
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMediaAt: (...args: unknown[]) => mocks.probeAt(...args),
  probeCarouselSlideMedia: (...args: unknown[]) => mocks.probe(...args),
  findRepeatedCarouselPictures: (...args: unknown[]) => mocks.repeats(...args),
  settleDisputedPictureRepeats: (...args: unknown[]) => planMocks.settle(...args),
}))
// Item 16 — the cover's picture subject, read once off the anchor: no model call in this file.
vi.mock('@/lib/ai/describe-style-reference', async (original) => ({
  ...(await original<typeof import('@/lib/ai/describe-style-reference')>()),
  describeStyleReference: (...args: unknown[]) => mocks.describe(...args),
}))
// ENG-916 — the window reference's retry masks faces locally: no detector in this file.
vi.mock('@/lib/ai/mask-reference-faces', async (original) => ({
  ...(await original<typeof import('@/lib/ai/mask-reference-faces')>()),
  maskReferenceFaces: async (bytes: Buffer, mimeType: string) => ({ bytes, mimeType, facesDetected: 0, facesMasked: 0 }),
  detectReferenceFaces: mocks.detectFaces,
}))
vi.mock('@/lib/content/generated-figure-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: (...args: unknown[]) => mocks.figure(...args),
}))
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: (...args: unknown[]) => mocks.words(...args),
}))

import { DEFAULT_CAROUSEL_STYLE_PROFILE, type CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import {
  ARTWORK_REPEATS_COVER_SUBJECT_CODE,
  ARTWORK_REPEATS_OTHER_SLIDE_CODE,
  TYPEFACE_DIFFERS_FROM_COVER_CODE,
  ARTWORK_OFF_COPY_CODE,
  CAROUSEL_COPY_REPAINT_USAGE_TAG,
  PAINTED_ARTWORK_READS_AS_PHOTO_CODE,
  preferPaint,
  PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG,
  PHOTO_WINDOW_REPAINT_USAGE_TAG,
  PAINTED_TYPE_TOO_SMALL_CODE,
  paintedTypeTooSmall,
  loadRepaintSource,
  renderAiReferenceCarouselForRun,
  styleSetHeadlineForcedForTests,
} from '@/lib/content/render-ai-reference-carousel'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'
import { COVER_WORDS_HARD_TO_READ_CODE, SLIDE_WORDS_HARD_TO_READ_CODE } from '@/lib/content/carousel-cover-readability'
import { PHOTO_DESK_ARTWORK_CLOSING_NOTE, PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE, PHOTO_DESK_PHOTOGRAPHIC_RULE } from '@/lib/content/carousel-photo-window'
import { DECK_ANCHOR_DRAWN_SLIDE_RULE, NO_PICTURE_CLOSING_NOTE } from '@/lib/content/carousel-ai-reference-prompt'
import { photoWindowFit, withPixelReadPhotoSpots } from '@/lib/content/carousel-photo-window-render'

const STYLE_URL = 'https://storage.example/style-set-1.png'
const LOGO_URL = 'https://storage.example/brand-logo.png'
/** The brand's mark: a solid pure-red square, so it is unmistakable wherever it lands. */
const LOGO = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer()
const CONTENT_URL = 'https://storage.example/signed/slide-1-content.png'
const MAGENTA: [number, number, number] = [243, 3, 235]
const GREEN: [number, number, number] = [10, 234, 110]
/** The spot the set's reference shows its photo in: the top 60%, full width. */
const SPOT = { x: 0, y: 0, width: 1, height: 0.6 }

async function png(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(paint(x, y), (y * width + x) * 3)
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer()
}
/** A natural-colour photo (four colours: no tint the treatment step would read as a duotone). */
const PHOTO = await png(1200, 800, (x, y) => (x < 600 ? (y < 400 ? [200, 60, 50] : [40, 160, 70]) : (y < 400 ? [50, 70, 190] : [220, 190, 40])))
const REFERENCE = await png(540, 675, (x, y) => (y < 405 ? (x < 270 ? [180, 90, 60] : [60, 120, 170]) : [18, 18, 22]))
/** GPT paints 1080x1440, the slide itself (ENG-1591); the window is asked for from the top edge to 864 px (60%). */
// ENG-2307 — the same key and edge always paint the same 1080x1440 PNG, so it is drawn once per worker instead of
// pixel by pixel on every fake paint (that redraw was about half of this file's CPU time).
const windowPaints = new Map<string, Promise<Buffer>>()
const windowPaint = (key: [number, number, number], bottom = 864): Promise<Buffer> => {
  const id = `${key.join(',')}:${bottom}`
  let painted = windowPaints.get(id)
  if (!painted) {
    painted = png(1080, 1440, (_x, y) => (y < bottom ? key : [18, 18, 22]))
    windowPaints.set(id, painted)
    // A paint that failed is drawn again next time, so one failure never spreads to later tests.
    painted.catch(() => windowPaints.delete(id))
  }
  return painted
}
const plainPaint = await png(1080, 1440, () => [18, 18, 22])

const profileWithSpots = (spots: typeof SPOT[], options: { mediaBox?: false } = {}): CarouselStyleProfile => ({
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceCount: 1,
  referenceSequence: [{
    position: 1,
    archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
    slideClass: 'cover',
    layout: {
      ...(options.mediaBox === false ? {} : { mediaBox: SPOT }),
      photoSpots: spots.map((box) => ({ box, overlayRoles: ['headline'] })),
      source: 'reconciled_component_analysis',
      confidence: 0.9,
      warnings: [],
    },
  }],
})

interface PaintOptions {
  prompt: (model: string) => string
  model: string
  referenceImageUrls: string[]
  referenceLabels: string[]
  usageTag?: string
}
const optionsOf = (call: unknown[]) => call[0] as PaintOptions
const promptOf = (call: unknown[]) => optionsOf(call).prompt(optionsOf(call).model)

function setup(options: {
  profile?: CarouselStyleProfile
  treatment?: string
  cover?: 'photo' | 'photo_named_person'
  /** ENG-2036 — `photo`: slide 2 carries a real photo too, in its own window (never a painted picture). */
  second?: 'artwork' | 'story' | 'photo'
  /** The artwork slide names a CONFIRMED person: ENG-889's figure ban, set by the context load. */
  secondFigureBan?: true
  /** The brand's logo is stamped (ENG-803): a mark and a placement. */
  logo?: true
  /** A deck with no photo ask (the desk ran for its photo-spot slides only). */
  noAsk?: true
  /**
   * ENG-1358 — with `noAsk`, the operator asked for illustrations only: the register that keeps the
   * desk's artwork illustrated (without it, a no-ask deck's artwork slide is photographic).
   */
  illustrationsOnly?: true
  /** The operator attached their own photos (no policy): the loader reads that as a photo ask. */
  operatorAsk?: true
  /** The cover photo's credit (a Commons CC BY-SA photo, say). */
  coverCredit?: string
  /** ENG-2233 PR B — slide 2's generated story picture is a requested sketch of the person it names. */
  secondSketch?: true
  /** ENG-2241 — what the photo desk said the cover's photo shows. */
  coverRationale?: string
  /** ENG-2241 — the cover's photo is the operator's own (its rationale is stock words). */
  coverOperatorPhoto?: true
  /** The STYLE reference's pixels (default: a two-colour photo on the top 60% over a flat panel). */
  reference?: Buffer
  /** More than one style reference: each routed to its own slide. */
  styleUrls?: string[]
  /** The brand has a mark and has NOT placed it (no `logo_placement`): the painter places it. */
  logoUnplaced?: true
  /** ENG-979 — the logo is one the operator attached for this piece (no brand placement). */
  operatorLogo?: true
  /** ENG-916 — the STYLE reference's shared preparation never became ready (prod, 30 Sep). */
  referenceNotReady?: true
  /** ENG-917 — further reason codes on the artwork slide 2 (why it may be artwork on a "no illustrations" deck). */
  secondCodes?: string[]
  /** ENG-2231 — the artwork slide 2 shows a real person's likeness, decided photo-real before the set was read. */
  secondLikeness?: string[]
  /** ENG-1579 — more artwork slides after slide 2 (positions 3, 4, …), each headed "Story point N". */
  moreArtwork?: number
  /** ENG-2241 — the last of those is the deck's closing slide ("Follow us for more"). */
  lastIsEndCard?: true
  /** ENG-1877 — the cover shows a headline only, no body text (prod, 4 Nov, piece b03121a3). */
  coverNoBody?: true
  /** ENG-1893 — the cover's further panel photos (the desk's `extraPhotos`), as PNG bytes. */
  coverExtras?: Buffer[]
}) {
  const photoData = `data:image/png;base64,${PHOTO.toString('base64')}`
  const slides = [
    {
      position: 1, kind: 'cover', headline: 'Blue Line opens', body: options.coverNoBody ? '' : 'The 30 km line links Mirdif and Al Warqa.',
      resolvedImageUrl: photoData,
      ...(options.coverExtras ? { extraResolvedImageUrls: options.coverExtras.map((bytes) => `data:image/png;base64,${bytes.toString('base64')}`) } : {}),
      asset: {
        assetType: 'real_photo', reasonCode: 'web_search_relevant_image', sourceUrl: 'https://news.example/blue-line', credit: options.coverCredit ?? 'Photo: news.example',
        candidateId: 'visual-search-image-1', reasonCodes: options.coverOperatorPhoto ? ['operator_supplied_photo'] : ['web_photo_placed'],
        ...(options.coverRationale ? { rationale: options.coverRationale } : {}),
        ...(options.coverExtras
          ? { extraPhotos: options.coverExtras.map((_, index) => ({ imageUrl: `https://cdn.example/still-${index + 1}.jpg`, sourceUrl: `https://youtu.be/v?t=${index + 1}`, credit: 'Still from Aurum Story (YouTube)', candidateId: `video-still-${index + 1}` })) }
          : {}),
        photoDesk: { outcome: 'placed', candidate_id: 'visual-search-image-1', source_url: 'https://news.example/blue-line', scores: { total: 0.9, semantic: 0.9, entity: 0.2, same_event: true }, checks: {}, checks_passed: ['size', 'sharpness'] },
      },
    },
    {
      position: 2, kind: 'body', headline: 'Built for riders', body: 'Body copy for slide 2.',
      // ENG-1501 — a story picture the content step GENERATED (no real photo), handed over as CONTENT.
      ...(options.second === 'story' || options.second === 'photo' ? { resolvedImageUrl: photoData } : {}),
      asset: options.second === 'photo'
        ? {
            assetType: 'real_photo', reasonCode: 'web_search_relevant_image', sourceUrl: 'https://news.example/blue-line-2', credit: 'Photo: news.example',
            candidateId: 'visual-search-image-2', reasonCodes: ['web_photo_placed'],
            photoDesk: { outcome: 'placed', candidate_id: 'visual-search-image-2', source_url: 'https://news.example/blue-line-2', scores: { total: 0.9, semantic: 0.9, entity: 0.2, same_event: true }, checks: {}, checks_passed: ['size', 'sharpness'] },
          }
        : options.second === 'story'
        ? { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration', ...(options.secondSketch ? { reasonCodes: ['illustrations_by_request', 'requested_person_sketch'] } : {}) }
        : options.second === 'artwork'
        ? { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK, ...(options.secondCodes ?? []), ...(options.secondLikeness ? ['ai_person_likeness'] : [])], ...(options.secondFigureBan ? { figureBan: 'slide' } : {}), ...(options.secondLikeness ? { personLikeness: { names: options.secondLikeness, depiction: 'photo_real' } } : {}) }
        : { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' },
    },
    ...Array.from({ length: options.moreArtwork ?? 0 }, (_, offset) => ({
      position: offset + 3, kind: 'body', headline: `Story point ${offset + 3}`, body: `Body copy for slide ${offset + 3}.`,
      ...(options.lastIsEndCard && offset + 1 === options.moreArtwork ? { endCard: true } : {}),
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK] },
    })),
  ] as unknown as CarouselRenderSlide[]
  const styleUrls = options.styleUrls ?? [STYLE_URL]
  const prepared = {
    image: { base64: (options.reference ?? REFERENCE).toString('base64'), mimeType: 'image/png' },
    trace: { index: 0, label: 'style', host: 'storage.example', status: 'loaded', facesDetected: 0, facesMasked: 0 },
    styleSummary: `STYLE, DESCRIBED — this is what to take from the STYLE reference:\n- Palette: #111111, #ffffff, #b45a3c\n- Typography: heavy serif\n- Composition: picture on top\n- Treatment: ${options.treatment ?? 'photographic, full colour'}`,
  }
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-w', contentOutputId: 'output-w', width: 1080, height: 1350,
      theme: {
        background: '#111111', surface: '#1a1a1a', foreground: '#ffffff', muted: '#888888', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter', brandName: 'A47',
        ...(options.logo ? { brandMarkUrl: LOGO_URL, logoPlacement: { position: 'top-left', size: 'large' } } : {}),
        ...(options.logoUnplaced ? { brandMarkUrl: LOGO_URL } : {}),
        ...(options.operatorLogo ? { brandMarkUrl: LOGO_URL, operatorLogo: true } : {}),
      },
      styleProfile: options.profile ?? profileWithSpots([SPOT]),
      slides,
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    adHocStyleReferenceUrls: styleUrls,
    // ENG-889 — `personEntities` is the CONFIRMED person (the figure ban); `identityEntities` the
    // photo gate's wider set, which also holds a name the classifier could not rule out.
    subjectRequirements: options.cover === 'photo_named_person'
      ? [{ position: 1, kind: 'named_person', protectedEntities: ['Mattar Al Tayer'], personEntities: ['Mattar Al Tayer'], identityEntities: ['Mattar Al Tayer'], storyEntities: [], requiresExactEvent: false, reasonCodes: [] }]
      : [],
    semanticAssignments: [],
    imageMatch: {
      model: 'test', status: 'matched', scores: [], gateResults: [], assignments: [],
      analyses: [{ candidateId: 'visual-search-image-1', visualSummary: '', subjects: [], entities: [], depictsIdentifiablePeople: options.cover === 'photo_named_person', textDensity: 0, editorialPhoto: true, cropSuitability: 1 }],
    },
    ...(options.noAsk ? (options.illustrationsOnly ? { photoPolicy: 'illustrations_only' } : {}) : { photoPolicy: 'real_photos', noIllustrations: true }),
    // The loader's one reading of the ask (`carouselPhotoAsk`): the operator's own photos count too.
    ...(options.operatorAsk ? { photoAsk: true } : {}),
    photoDesk: { scope: options.noAsk ? 'photo_spots' : 'photo_ask', desk_slides: options.second === 'photo' ? [1, 2] : [1], windows: {}, candidates: 3, measured: 3, web_searches: [], commons: { status: 'completed', queries: [], photos: 1 }, pairs_checked: 3, pairs_passed: 1, duplicate_groups: 0, subject_repeat_penalties: [] },
    referencePrewarm: {
      warm: () => {},
      take: (url: string) => (styleUrls.includes(url) && !options.referenceNotReady ? Promise.resolve(prepared) : undefined),
      snapshot: () => ({ references: 1, startedAt: null, finishedAt: null }),
    },
  })
}

async function render(options: { deckAnchor?: boolean; referenceMode?: 'raw' | 'structured'; deadlineAt?: number; failUpload?: string; redoCoverOf?: Record<string, unknown> } = {}) {
  const storageApi = {
    upload: vi.fn().mockImplementation(async (path: string) => ({ error: options.failUpload && path.endsWith(`/${options.failUpload}`) ? { message: 'storage down' } : null })),
    getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
    createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: CONTENT_URL }, error: null }),
  }
  // A redo of slide 1 alone: the source render's row (its other slides are kept as they were).
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'in']) chain[method] = () => chain
  chain.maybeSingle = async () => ({ data: options.redoCoverOf, error: null })
  const serviceClient = { storage: { from: () => storageApi }, ...(options.redoCoverOf ? { from: () => chain } : {}) } as unknown as SupabaseClient
  await renderAiReferenceCarouselForRun({ ...(options.redoCoverOf ? { repaint: { sourceVariantId: 'variant-source', positions: [1], artwork: false } } : {}), runId: 'run-w', serviceClient, expectedWorkspaceId: 'workspace-w', referenceMode: options.referenceMode ?? 'raw', deckAnchor: options.deckAnchor ?? false, ...(options.deadlineAt ? { deadlineAt: options.deadlineAt } : {}) })
  const completed = mocks.completeVariant.mock.calls.at(-1)![0] as {
    qaSnapshot: { reasonCodes: string[] }
    renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> }
  }
  const uploaded = (index: number) => storageApi.upload.mock.calls.find((call) => call[0] === `CarouselVariants/run-w/variant-w/slide-${index + 1}.png`)?.[1] as Buffer | undefined
  const anchorUploads = () => storageApi.upload.mock.calls.filter((call) => call[0] === 'CarouselVariants/run-w/variant-w/references/deck-anchor.png').map((call) => call[1] as Buffer)
  const uploadedAt = (name: string) => storageApi.upload.mock.calls.find((call) => call[0] === `CarouselVariants/run-w/variant-w/${name}`)?.[1] as Buffer | undefined
  const lastUploadedAt = (name: string) => storageApi.upload.mock.calls.findLast((call) => call[0] === `CarouselVariants/run-w/variant-w/${name}`)?.[1] as Buffer | undefined
  const uploadedNames = () => storageApi.upload.mock.calls.map((call) => String(call[0]).replace('CarouselVariants/run-w/variant-w/', ''))
  return { completed, slides: completed.renderMetadata.slides, uploaded, uploadedAt, lastUploadedAt, uploadedNames, anchorUploads }
}

/** OCR reads the cover's words inside the window's box: a hard composite there would cover the copy. */
const wordsInWindow = () => {
  const words = ['Blue', 'Line', 'opens', 'The', '30', 'km', 'line', 'links', 'Mirdif', 'and', 'Al', 'Warqa.'].map((text, index) => ({
    text, confidence: 95, bbox: { x0: 120 + (index % 6) * 140, y0: 300 + Math.floor(index / 6) * 60, x1: 240 + (index % 6) * 140, y1: 340 + Math.floor(index / 6) * 60 },
  }))
  return { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } }
}
const MISSING_ANCHOR_VARIANT = '90000000-0000-4000-8000-0000000000ff'
const coverCalls = () => mocks.generate.mock.calls.filter((call) => promptOf(call).includes('Blue Line opens'))
const keyOf = (prompt: string): [number, number, number] => (prompt.includes('flat solid colour, #00FF66') ? GREEN : MAGENTA)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.logoOverWords.mockReset().mockReturnValue(false)
  // ENG-889 — the painted words are read (it needs a key) and pass their check, unless a test says
  // otherwise: an unread paint never beats the paint standing (review, 1 Oct).
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
  planMocks.plan.mockReset()
  planMocks.plan.mockResolvedValue({ status: 'skipped', bySlide: new Map() })
  // ENG-2241 — no third look unless a test says otherwise: the flag stands.
  planMocks.settle.mockReset()
  planMocks.settle.mockResolvedValue({ status: 'unavailable', reason: 'not in this test' })
  mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
  // ENG-2307 — clearAllMocks keeps a test's own implementation, so the describer one test left hanging
  // (review round 3, "never answers") held every later slide for the full 2 s cover-subject wait. Back to the
  // instant default here; a test that wants a slow or different describer sets it after setup.
  mocks.describe.mockReset()
  // A once-value a failed test left queued never reaches the next one.
  mocks.composeFallback.mockReset()
  mocks.composeAtSize.mockReset()
  mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint })
  mocks.recognize.mockResolvedValue({ data: { blocks: null } })
  mocks.probeAt.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
  // ENG-1358 — a clean read by default (a made picture, no people, signs or buildings): an unread
  // photographic paint never ships, so the tests that need one say so.
  mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: false, signage: false, buildings: false, writing: false })
  mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
  // ENG-976 — a stored deck anchor (a repaint's anchor) is there to read; nothing else is.
  mocks.download.mockImplementation(async (url: string) => (url === LOGO_URL
    ? { base64: LOGO.toString('base64'), mime: 'image/png' }
    : url.endsWith('/references/deck-anchor.png') && !url.includes(MISSING_ANCHOR_VARIANT) ? { base64: PHOTO.toString('base64'), mime: 'image/png' } : null))
  // Every window paint puts the window where it was asked for, in the key the prompt names.
  mocks.generate.mockImplementation(async (options: PaintOptions) => {
    const prompt = options.prompt(options.model)
    const bytes = prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(prompt)) : plainPaint
    return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
  })
})

// The key never leaks into the next test file in this worker (review, 1 Oct).
afterEach(() => vi.unstubAllEnvs())

async function pixel(image: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const p = (y * info.width + x) * 3
  return [data[p], data[p + 1], data[p + 2]]
}

describe('ENG-891 — a photo ask is painted with a photo window', () => {
  it('paints against the pre-keyed STYLE with no CONTENT reference, and composites the untouched photo into the window', async () => {
    setup({})
    const { completed, slides, uploaded } = await render()
    const [first] = coverCalls()
    const options = optionsOf(first)
    expect(options.referenceLabels).not.toContain('content')
    expect(options.referenceImageUrls[0]).toMatch(/^https:\/\/photo-window\.invalid\/slide-1-(magenta|green)\.png$/)
    const prompt = promptOf(first)
    expect(prompt).toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(prompt).toContain('x 0 to 1080 px and y 0 to 855 px of your 1080 x 1440 canvas')
    expect(prompt).toContain('already shows the window as a flat')
    expect(prompt).toContain('The PHOTO WINDOW is the only picture on this slide.')
    expect(prompt).not.toContain('NO CONTENT REFERENCE IS AVAILABLE')

    expect(slides[0].reason_codes).toContain('photo_window')
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', outcome: 'window', prekeyed: true, photo_pixels_untouched: true, key_source: 'style_description' })
    expect(slides[0].photo_desk).toMatchObject({ outcome: 'placed', candidate_id: 'visual-search-image-1' })
    // The caption still credits the photo (it is on the slide, untouched).
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
    // The uploaded slide shows the photo in the window (no key left), and the painted panel below.
    const shipped = uploaded(0)!
    const inWindow = await pixel(shipped, 200, 200)
    expect(inWindow[1]).toBeGreaterThan(20)
    expect(Math.abs(inWindow[0] - inWindow[2])).toBeGreaterThan(20)
    expect(await pixel(shipped, 540, 1200)).toEqual([18, 18, 22])
    expect(completed.renderMetadata.photo_windows).toMatchObject({ cutout_set: false, set_has_photo_spot: true })
    expect(completed.renderMetadata.photo_desk).toMatchObject({ candidates: 3 })
  })

  it('ENG-1938 — the painter drew a photo-like person outside the window: the paint is refused, the template places the real photo', async () => {
    setup({})
    // What the painter drew around our photo (our photo greyed out) reads as a photo of people.
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.4, photoreal: true, people: true, signage: false, buildings: false, writing: false })
    const { slides } = await render()
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template', 'photo_window_painted_people']))
    expect(slides[0].reason_codes).not.toContain('photo_window_gate_failed')
    // ENG-2133 — the template keeps the real photo, and says why the window could not.
    expect(slides[0]).toMatchObject({ fallback_cause: 'kept_real_photo', photo_window: { outcome: 'template' } })
    // The probe read the composite with OUR photo masked flat grey: the window is not what it judged.
    const probed = mocks.probe.mock.calls.at(-1)?.[0] as Buffer
    expect(await pixel(probed, 200, 200)).toEqual([128, 128, 128])
    expect(await pixel(probed, 540, 1200)).toEqual([18, 18, 22])
  })

  it('ENG-1938 — no person outside the window (or a probe that says photo-like and no people, or none read): the window ships', async () => {
    setup({})
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.4, photoreal: true, people: false })
    const clean = await render()
    expect(clean.slides[0].photo_window).toMatchObject({ outcome: 'window', painted_people: { invented: false } })
    expect(clean.slides[0].reason_codes).not.toContain('photo_window_painted_people')
    // Photo-like with people unsaid: the figure check decides.
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.4, photoreal: true })
    mocks.figure.mockResolvedValue({ status: 'figure', what: 'a woman in glasses', confidence: 0.9 })
    const figured = await render()
    expect(figured.slides[0].reason_codes).toContain('photo_window_painted_people')
    // An unread probe never costs the slide.
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'media detector reply could not be read' })
    const unread = await render()
    expect(unread.slides[0].photo_window).toMatchObject({ outcome: 'window', painted_people: { invented: null } })
  })

  it('a deck with no photo ask paints the photo window too, where the set shows a photograph', async () => {
    setup({ noAsk: true })
    const { completed, slides } = await render()
    expect(promptOf(coverCalls()[0])).toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', outcome: 'window', photo_pixels_untouched: true })
    expect(completed.renderMetadata.photo_desk).toMatchObject({ scope: 'photo_spots' })
    expect(completed.renderMetadata.photo_policy).toBeNull()
  })

  it('the brand logo is stamped last, on top of the composited photo (ENG-803)', async () => {
    setup({ logo: true })
    const { slides, uploaded } = await render()
    // The painter is told to leave the logo's corner clear, and is not handed the logo.
    const [first] = coverCalls()
    expect(promptOf(first)).toContain('LOGO AREA — HARD CONSTRAINT')
    expect(optionsOf(first).referenceLabels).not.toContain('logo')
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window', photo_pixels_untouched: true })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'workspace_logo_stamped']))
    expect(slides[0].reason_codes).not.toContain('workspace_logo_stamp_failed')
    const box = (slides[0].logo_stamp as { box: { x: number; y: number; width: number; height: number } }).box
    // Top-left, inside the photo window (the top 60%): the stamp sits on the photo.
    expect(box.y + box.height).toBeLessThan(0.6)
    const shipped = uploaded(0)!
    const logoCentre = await pixel(shipped, Math.round((box.x + Math.min(box.width, box.height * 0.8) / 2) * 1080), Math.round((box.y + box.height / 2) * 1350))
    expect(logoCentre).toEqual([255, 0, 0])
    // The photo is still there beside it.
    const photoBeside = await pixel(shipped, 800, 300)
    expect(photoBeside).not.toEqual([255, 0, 0])
    expect(photoBeside).not.toEqual([18, 18, 22])
  })

  it('ENG-889 — the cover\'s DECK ANCHOR is its composite (the photo placed), uploaded before slide 2 paints', async () => {
    // The anchor is only a cover whose words PASSED their check, so the check runs here.
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    const { completed, uploaded, anchorUploads } = await render({ deckAnchor: true })
    const [anchor] = anchorUploads()
    expect(anchorUploads()).toHaveLength(1)
    // The photo, not the key colour, is in the anchor's window: exactly what the cover shipped there.
    const inWindow = await pixel(anchor, 200, 200)
    expect(inWindow).not.toEqual(MAGENTA)
    expect(inWindow).not.toEqual(GREEN)
    expect(inWindow).toEqual(await pixel(uploaded(0)!, 200, 200))
    // ENG-983 — but blurred: the photo's sharp edges are in the cover that ships, never in what
    // slides 2..n are shown (prod 9edd3170 slide 2 repainted the cover's photo from its anchor).
    const maxRowStep = async (png: Buffer, y: number) => {
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      let max = 0
      for (let x = 1; x < info.width; x++) {
        const p = (y * info.width + x) * 3
        max = Math.max(max, Math.abs(data[p] - data[p - 3]) + Math.abs(data[p + 1] - data[p - 2]) + Math.abs(data[p + 2] - data[p - 1]))
      }
      return max
    }
    expect(await maxRowStep(uploaded(0)!, 300)).toBeGreaterThan(150)
    expect(await maxRowStep(anchor, 300)).toBeLessThan(60)
    const second = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    expect(optionsOf(second).referenceImageUrls).toContain('https://storage.example/CarouselVariants/run-w/variant-w/references/deck-anchor.png')
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, anchored_slides: 1, source: { position: 1, paint: 'first', word_check: 'match' } })
  })

  it('ENG-986 — a window cover with nothing placeable goes to the template with its photo; no keyed paint anchors the deck', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({ noAsk: true })
    // Every paint forgets the window, and OCR puts the copy in the window's box, so neither the
    // window nor the hard composite can place the photo. It used to be redrawn; now the template keeps it.
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { completed, slides, anchorUploads } = await render({ deckAnchor: true })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template', fallback_reason: 'gate_failed' })
    // ENG-2239 — the paints it gave up on are kept beside the row, never as the slide.
    expect(slides[0].photo_window).toMatchObject({ painted_urls: { first: expect.stringContaining('slide-1-window-first.png') } })
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
    // No paint ever had the photo as its CONTENT.
    expect(coverCalls().every((call) => !optionsOf(call).referenceLabels.includes('content'))).toBe(true)
    expect(anchorUploads().length).toBeLessThanOrEqual(1)
    expect(completed.renderMetadata.deck_anchor).not.toMatchObject({ source: { paint: 'photo_window' } })
  })

  it('ENG-2239 — a clean window the painter left elsewhere carries the photo there, with a review note, instead of the template', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    // Every paint lays the slide out the other way up: the window is under the copy, not over it (staging, 21 Nov:
    // Design 5 and Design 13). The window is clean and solid, only misplaced.
    const movedPaint = (key: [number, number, number]) => png(1080, 1440, (_x, y) => (y >= 640 ? key : [18, 18, 22]))
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await movedPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides } = await render()
    expect(slides[0].model).not.toBe('html')
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window_moved' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_window_moved', 'photo_window_gate_failed']))
    expect(slides[0].reason_codes).not.toContain('photo_placed_in_template')
  })

  it('ENG-2239 review — a moved window never ships the first paint\'s wrong words over a repaint with the right ones', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    // The first paint leaves a clean window in the wrong place and misspells the headline; the repaint forgets the
    // window but spells it right.
    const movedPaint = (key: [number, number, number]) => png(1080, 1440, (_x, y) => (y >= 640 ? key : [18, 18, 22]))
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG || !prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')
        ? plainPaint
        : await movedPaint(keyOf(prompt))
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    // The first paint (its magenta window still in it) is the misspelled one, whichever order the words are read in.
    mocks.words.mockImplementation(async (paint: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      const [r, g, b] = await pixel(paint, 540, 1300)
      return r > 200 && g < 60 && b > 200
        ? { status: 'mismatch', misspelled: ['Blue Lnie opnes'], missing: [], unexpectedText: [], cutAtEdge: [] }
        : { status: 'match', cutAtEdge: [] }
    })
    const { slides } = await render()
    expect(slides[0].photo_window).not.toMatchObject({ outcome: 'window_moved' })
    const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
    expect(attempts).not.toContainEqual(expect.objectContaining({ attempt: 'moved_window', paint: 'first' }))
  })

  it('never ships garbled words to rescue a window: a window repaint whose words fail loses to the first paint, hard-composited (review, 1 Oct)', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    // The first paint forgets its window but paints the words right; the other-key repaint gets the
    // window right and garbles the words.
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    let coverChecks = 0
    mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      coverChecks += 1
      return coverChecks === 2 ? { status: 'mismatch', misspelled: ['Blue Lnie opnes'], missing: [], unexpectedText: [], cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
    })
    const { slides } = await render()
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toBe(true)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
    // The pasted slide's words were read again before it shipped.
    expect((slides[0].word_check as { attempts: Array<{ attempt: string; verdict: string }> }).attempts.map((entry) => [entry.attempt, entry.verdict]))
      .toEqual([['first', 'match'], ['photo_window', 'mismatch'], ['hard_composite', 'match']])
  })

  it('correct words keep the slide even when their window failed, and a paint with both then wins (review, 1 Oct)', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    // First paint: window right, words wrong. Its word repaint: words right, window missing. The
    // other-key window repaint: both right.
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = options.usageTag === CAROUSEL_COPY_REPAINT_USAGE_TAG
        ? plainPaint
        : prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    let coverChecks = 0
    mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      coverChecks += 1
      return coverChecks === 1 ? { status: 'mismatch', misspelled: ['Blue Lnie opnes'], missing: [], unexpectedText: [], cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
    })
    const { slides } = await render()
    const record = slides[0].word_check as { attempts: Array<{ attempt: string; verdict: string }>; repaint: { kept: string } }
    expect(record.repaint).toMatchObject({ kept: 'repaint' })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window_repainted', photo_pixels_untouched: true })
    expect(record.attempts.map((entry) => [entry.attempt, entry.verdict])).toEqual([['first', 'mismatch'], ['repaint', 'match'], ['photo_window', 'match']])
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
  })

  it('a hard composite that covers or garbles the copy is refused after the fact: the template places the photo (review, 1 Oct)', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    let coverChecks = 0
    mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      coverChecks += 1
      // The paint and its window repaint read right; the pasted slide has lost a line.
      return coverChecks === 3 ? { status: 'mismatch', misspelled: [], missing: ['The 30 km line links Mirdif and Al Warqa.'], unexpectedText: [], cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
    })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    // ENG-2208 — what the re-read named is kept on the template slide's record.
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts)
      .toContainEqual({ attempt: 'hard_composite', refused: 'words_after_paste', missing: ['The 30 km line links Mirdif and Al Warqa.'], misspelled: [] })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0].fallback_cause).toBe('kept_real_photo')
  })

  it('no OCR on the paint: the hard composite is refused, never pasted blind (review, 1 Oct)', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    const { slides } = await render()
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'hard_composite', refused: 'ocr_unavailable' })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
  })

  it('no time for the window repaint AND its word check: it is skipped (review, 1 Oct)', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    // 110 s to the deadline: about 50 s for the slide — past the 45 s rung reserve, short of it plus the 10 s check floor.
    const { slides } = await render({ deadlineAt: Date.now() + 110_000 })
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toBe(false)
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual(expect.objectContaining({ attempt: 'repaint', skipped: 'no_time_left' }))
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
  })

  it('an unread paint never beats the one standing: with no word check, the window repaint is not kept for its window alone (review, 1 Oct)', async () => {
    vi.unstubAllEnvs()
    setup({})
    let windowPaints = 0
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (prompt.includes('PHOTO WINDOW')) windowPaints += 1
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides } = await render()
    expect(windowPaints).toBeGreaterThanOrEqual(2)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect(preferPaint({ words: { status: 'unavailable', reason: 'x' }, windowUsable: true }, { words: { status: 'mismatch', misspelled: ['a'], missing: [], unexpectedText: [], cutAtEdge: [] }, windowUsable: false })).toBe(false)
    expect(preferPaint({ words: { status: 'match', cutAtEdge: [] }, windowUsable: true }, { words: { status: 'match', cutAtEdge: [] }, windowUsable: false })).toBe(true)
    // ENG-891 (staging run 51373c39) — two usable windows, words equal: the better fit; never over the words.
    const pass = { status: 'match' as const, cutAtEdge: [] }
    const fit = (coverage: number, heightRatio: number) => photoWindowFit({ measuredPx: 0, targetPx: 1, coverage, heightRatio, short: coverage < 0.85, measuredY0: 0, measuredY1: 0 })
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(0.95, 0.95) }, { words: pass, windowUsable: true, windowFit: fit(0.7, 0.7) })).toBe(true)
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(0.7, 0.7) }, { words: pass, windowUsable: true, windowFit: fit(0.95, 0.95) })).toBe(false)
    // Review, round 2 — scored on coverage, as "short" is: a window as tall as asked but shifted off its
    // box (coverage 0.79, ratio 1.0) loses to one on it (1.0, 1.0); not short beats short, whatever the ratio.
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(1, 1) }, { words: pass, windowUsable: true, windowFit: fit(0.79, 1) })).toBe(true)
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(0.9, 0.9) }, { words: pass, windowUsable: true, windowFit: fit(0.77, 0.92) })).toBe(true)
    // An overshoot is no better fit for being tall: 1.0 coverage at ratio 1.25 scores 0.75.
    expect(fit(1, 1.25).score).toBe(0.75)
    // Review, round 3 — nor "not short" for it: a window 1.5× its height (score 0.5) is below the short
    // gate, so it never beats a near miss (0.84) and ships unflagged into the copy.
    expect(fit(1, 1.5)).toEqual({ short: true, score: 0.5 })
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(1, 1.5) }, { words: pass, windowUsable: true, windowFit: fit(0.84, 0.84) })).toBe(false)
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(0.84, 0.84) }, { words: pass, windowUsable: true, windowFit: fit(1, 1.5) })).toBe(true)
    // A small overshoot that still scores at the gate stays a fit.
    expect(fit(1, 1.1)).toEqual({ short: false, score: 0.9 })
    expect(preferPaint({ words: pass, windowUsable: true, windowFit: fit(0.8, 0.8) }, { words: pass, windowUsable: true, windowFit: fit(0.78, 0.78) })).toBe(true)
    expect(preferPaint({ words: pass, windowUsable: true }, { words: pass, windowUsable: true })).toBe(false)
    expect(preferPaint({ words: { status: 'mismatch', misspelled: ['a'], missing: [], unexpectedText: [], cutAtEdge: [] }, windowUsable: true, windowFit: fit(1, 1) }, { words: pass, windowUsable: true, windowFit: fit(0.5, 0.5) })).toBe(false)
  })

  it('a paint whose words left the safe area gets no window: the template rescue is its recorded outcome (review, 1 Oct)', async () => {
    setup({})
    // A word 1 px from the left edge, low on the slide: past the safe area on every crop.
    mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: [{ text: 'Blue', confidence: 95, bbox: { x0: 1, y0: 1100, x1: 200, y1: 1160 } }] }] }] }] } })
    const { slides } = await render()
    expect(slides[0].reason_codes).toContain('text_outside_safe_area')
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template', rescued_by: 'text_outside_safe_area' })
    expect(slides[0].photo_window).not.toHaveProperty('attempts')
  })

  it('the window repaint is pinned to the model that painted the slide: no ladder (review, 1 Oct)', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'seedream-5-lite', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    await render()
    const call = coverCalls().find((entry) => optionsOf(entry).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)!
    expect(optionsOf(call)).toMatchObject({ model: 'seedream-5-lite', fallbackModels: [] })
  })

  it('a CC BY-SA photo is never redrawn: with no window for it, the template places it untouched (review, 1 Oct)', async () => {
    setup({ noAsk: true, coverCredit: 'Photo: Rob Dammers / Wikimedia Commons, CC BY-SA 4.0' })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: Rob Dammers / Wikimedia Commons, CC BY-SA 4.0' })
  })

  it('structured mode has no photo window: a real-photos ask places the photo with the template, never as a CONTENT repaint (review, 1 Oct)', async () => {
    setup({})
    const { slides } = await render({ referenceMode: 'structured' })
    expect(coverCalls()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ mode: 'template', reason: 'structured_mode_has_no_photo_window' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    // ENG-2133 — the reason the template kept the photo is on the record, as one word and as thrown.
    expect(slides[0]).toMatchObject({ fallback_cause: 'kept_real_photo', fallback_detail: 'structured_mode_has_no_photo_window' })
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo' })
  })

  it('a window that fails the gate is repainted once with the OTHER key, pre-keyed', async () => {
    setup({})
    let windowPaints = 0
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      windowPaints += 1
      // The first key's paint forgets the window; the repaint gets it right.
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides } = await render()
    const repaint = coverCalls().find((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)!
    expect(repaint).toBeDefined()
    const firstKey = (slides[0].photo_window as { attempts: Array<{ key: string }> }).attempts[0].key
    expect(optionsOf(repaint).referenceImageUrls[0]).not.toContain(firstKey)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window_repainted', attempts: [{ attempt: 'first', usable: false, reasons: ['window_not_found'] }, { attempt: 'repaint', usable: true }] })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_window_repainted', 'photo_window_gate_failed']))
    expect(windowPaints).toBeGreaterThanOrEqual(2)
  })

  it('both windows failing: the photo is hard-composited into the requested box', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    const { slides, uploaded } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_window_hard_composite', 'photo_window_gate_failed']))
    const inBox = await pixel(uploaded(0)!, 200, 200)
    expect(inBox).not.toEqual([18, 18, 22])
  })

  it('a real-photos ask: when neither the window nor the hard composite can place the photo, the template places it untouched — never a repaint', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'hard_composite', refused: 'covers_copy' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template', 'photo_window_gate_failed']))
    expect(slides[0].fallback_cause).toBe('kept_real_photo')
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
    // The template was handed the real photo itself.
    const composed = mocks.composeFallback.mock.calls[0][0] as { slide: { resolvedImageUrl?: string } }
    expect(composed.slide.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
  })

  it('ENG-1731 — a template cover whose words were fitted to its box says how, and what it shows', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const drawnCopy = { headline: 'Dubai Fitness Challenge begins its 10th edition', body: '' }
    mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint, copyFitFallback: { headline: 'shortened' }, drawnCopy })
    const { slides, completed } = await render()
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0]).toMatchObject({ copy_fit_fallback: { headline: 'shortened' }, drawn_copy: drawnCopy, fallback_cause: 'kept_real_photo' })
    // The QA snapshot reads it off `layout_metrics`, as it does the html loop's slides.
    expect(completed.renderMetadata.layout_metrics).toEqual(expect.arrayContaining([expect.objectContaining({ position: 1, copyFitFallback: { headline: 'shortened' } })]))
    expect(completed.qaSnapshot.reasonCodes).toContain('copy_fit_fallback_used')
  })

  it('ENG-1731 — a template cover whose operator words were kept over their box goes to a reviewer, saying so', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint, copyShortening: ['operator_words_kept_over_box'] })
    const { slides, completed } = await render()
    expect(slides[0].reason_codes).toContain('operator_words_kept_over_box')
    expect(completed.qaSnapshot.reasonCodes).toContain('operator_words_kept_over_box')
  })

  it('ENG-2219 — a template headline set smaller, or left over other content, says so to the reviewer; one given room does not', async () => {
    for (const [headlineClear, code] of [
      [{ outcome: 'smaller', fromPx: 84, toPx: 74, scale: 0.88 }, 'copy_fit_below_threshold'],
      [{ outcome: 'left', fromPx: 84, toPx: 84, scale: 1 }, 'headline_over_other_content'],
      [{ outcome: 'room', fromPx: 84, toPx: 84, scale: 1 }, null],
    ] as const) {
      vi.clearAllMocks()
      setup({})
      mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint, headlineClear })
      const { slides, completed } = await render()
      expect(slides[0]).toMatchObject({ headline_clear: { outcome: headlineClear.outcome, from_px: 84, to_px: headlineClear.toPx } })
      for (const known of ['copy_fit_below_threshold', 'headline_over_other_content']) {
        expect((slides[0].reason_codes as string[]).includes(known)).toBe(known === code)
        expect(completed.qaSnapshot.reasonCodes.includes(known)).toBe(known === code)
      }
    }
  })

  it('ENG-1731 — the template rescue is handed the render\'s deadline', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const deadlineAt = Date.now() + 250_000
    await render({ deadlineAt })
    expect(mocks.composeFallback).toHaveBeenCalledWith(expect.objectContaining({ deadlineAt }))
  })

  describe('ENG-984 — a full-bleed photo spot (the photo is the whole slide, the copy on it)', () => {
    const FULL_BLEED = { x: 0, y: 0, width: 1, height: 0.84 }
    /** The painter's failure shape: no window, the copy (OCR's words, in white) on a dark panel. */
    const copyOnPanel = async () => {
      const boxes = (wordsInWindow().data.blocks[0].paragraphs[0].lines[0].words).map((word) => word.bbox)
      return png(1080, 1440, (x, y) => (boxes.some((b) => x >= b.x0 + 4 && x < b.x1 - 4 && y >= b.y0 + 6 && y < b.y1 - 6) ? [250, 250, 250] : [18, 18, 22]))
    }

    it('a failed window ships the photo under the paint\'s copy, with no repaint — never the template', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      const { slides, uploaded } = await render()
      expect(slides[0].photo_window).toMatchObject({ outcome: 'full_bleed_composite', full_bleed_trigger: 'gate_failed', full_bleed: { copy_regions: 1 } })
      expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_full_bleed_composite', 'photo_window_gate_failed']))
      expect(slides[0].reason_codes).not.toContain('photo_placed_in_template')
      expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toBe(false)
      // The words were read again on the composite.
      expect((slides[0].word_check as { attempts: Array<{ attempt: string }> }).attempts.map((attempt) => attempt.attempt)).toContain('full_bleed_composite')
      // Low on the slide, where the painter left only its panel, the photo shows.
      expect(await pixel(uploaded(0)!, 100, 900)).not.toEqual([18, 18, 22])
    })

    it('a SHORT window on a full-bleed spot (photo band, copy on a panel below) also gets the photo under the copy, with no height repaint', async () => {
      // The paint carries (and OCR reads) the headline only: a cover with no body (ENG-1949).
      setup({ profile: profileWithSpots([FULL_BLEED]), coverNoBody: true })
      const words = ['Blue', 'Line', 'opens'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 120 + index * 200, y0: 900, x1: 280 + index * 200, y1: 960 } }))
      const paint = await png(1080, 1440, (x, y) => (words.some((w) => x >= w.bbox.x0 + 4 && x < w.bbox.x1 - 4 && y >= w.bbox.y0 + 6 && y < w.bbox.y1 - 6)
        ? [250, 250, 250]
        : y < 700 ? keyOf('') : [18, 18, 22]))
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } })
      const { slides, uploaded } = await render()
      expect(slides[0].photo_window).toMatchObject({ outcome: 'full_bleed_composite', full_bleed_trigger: 'short', attempts: [{ attempt: 'first', usable: true }] })
      expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_full_bleed_composite']))
      expect(slides[0].reason_codes).not.toContain('photo_window_gate_failed')
      expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG)).toBe(false)
      // Below the painter's short window, where its panel was, the photo shows.
      expect(await pixel(uploaded(0)!, 100, 800)).not.toEqual([18, 18, 22])
    })

    it('ENG-1506 review — a refused composite on a short full-bleed window is never tried again on the same paint after the height repaint loses', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]), coverNoBody: true })
      const words = ['Blue', 'Line', 'opens'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 120 + index * 200, y0: 900, x1: 280 + index * 200, y1: 960 } }))
      const paint = await png(1080, 1440, (x, y) => (words.some((w) => x >= w.bbox.x0 + 4 && x < w.bbox.x1 - 4 && y >= w.bbox.y0 + 6 && y < w.bbox.y1 - 6)
        ? [250, 250, 250]
        : y < 700 ? keyOf('') : [18, 18, 22]))
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } })
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        // The paint reads right; the composite lost a line; the height repaint is garbled; a second
        // read of the same composite would pass.
        if (coverChecks === 2) return { status: 'mismatch', misspelled: [], missing: ['Blue Line opens'], unexpectedText: [], cutAtEdge: [] }
        if (coverChecks === 3) return { status: 'mismatch', misspelled: ['Blue Lnie opens'], missing: [], unexpectedText: [], cutAtEdge: [] }
        return { status: 'match', cutAtEdge: [] }
      })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts.filter((attempt) => attempt.attempt === 'full_bleed_composite')).toEqual([{ attempt: 'full_bleed_composite', refused: 'words_after_paste', missing: ['Blue Line opens'], misspelled: [] }])
      expect(slides[0].photo_window).not.toMatchObject({ outcome: 'full_bleed_composite' })
    })

    // ENG-2208 — production, 14 days: 110 of 127 template slides with a real photo were refused
    // full-bleed pastes, and every one's (paid) window repaint was wasted on the hard composite.
    it('a composite whose words fail the re-read is not shipped: the photo goes under the window repaint\'s copy instead', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        // The paint reads right; its composite has lost a line; the repaint and its composite read right.
        return coverChecks === 2 ? { status: 'mismatch', misspelled: [], missing: ['Blue Line opens'], unexpectedText: [], cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
      })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts).toContainEqual({ attempt: 'full_bleed_composite', refused: 'words_after_paste', missing: ['Blue Line opens'], misspelled: [] })
      expect(attempts).toContainEqual({ attempt: 'full_bleed_composite', paint: 'repaint', shipped: true })
      expect(slides[0].photo_window).toMatchObject({ outcome: 'full_bleed_composite', full_bleed_trigger: 'repaint_gate_failed' })
      expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_full_bleed_composite', 'photo_window_repainted', 'photo_window_gate_failed']))
      expect(slides[0].model).not.toBe('html')
      expect(slides[0].reason_codes).not.toContain('photo_placed_in_template')
      // The one window repaint, no other paint.
      expect(coverCalls().filter((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toHaveLength(1)
      expect(coverCalls()).toHaveLength(2)
    })

    /** The cover's checks: the first paint, its composite, the repaint, its composite, then the hard composite. */
    const coverWordChecks = (verdicts: Record<number, Record<string, unknown>>, onCheck?: (n: number) => void) => {
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        onCheck?.(coverChecks)
        return verdicts[coverChecks] ?? { status: 'match', cutAtEdge: [] }
      })
    }
    const LOST_LINE = { status: 'mismatch', misspelled: [], missing: ['Blue Line opens'], unexpectedText: [], cutAtEdge: [] }

    it('ENG-2208 review — a repaint whose words went unread is never pasted: an unread paint never replaces a read one', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      coverWordChecks({ 2: LOST_LINE, 3: { status: 'unavailable', reason: 'timed out', cutAtEdge: [] } })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts.filter((attempt) => attempt.paint === 'repaint')).toEqual([])
      expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    })

    it('ENG-2208 review — no time for the repaint\'s paste AND a hard composite\'s word read after it: the paste is skipped', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      const realNow = Date.now.bind(Date)
      const deadlineAt = realNow() + 200_000
      let skew = 0
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew)
      // The repaint's words are read with about 140 s of the slide gone and 15 s left.
      coverWordChecks({ 2: LOST_LINE }, (n) => { if (n === 3) skew = 125_000 })
      try {
        const { slides } = await render({ deadlineAt })
        const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
        expect(attempts).toContainEqual(expect.objectContaining({ attempt: 'full_bleed_composite', paint: 'repaint', skipped: 'no_time_left' }))
        expect(attempts.filter((attempt) => attempt.paint === 'repaint' && attempt.refused)).toEqual([])
      } finally {
        clock.mockRestore()
      }
    })

    it('ENG-2208 review — after the repaint\'s paste is refused, a hard composite whose words went unread never ships', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      // The copy sits below the photo spot, so the hard composite covers none of it and pastes.
      const words = wordsInWindow()
      for (const word of words.data.blocks[0].paragraphs[0].lines[0].words) word.bbox = { ...word.bbox, y0: word.bbox.y0 + 900, y1: word.bbox.y1 + 900 }
      const boxes = words.data.blocks[0].paragraphs[0].lines[0].words.map((word) => word.bbox)
      const paint = await png(1080, 1440, (x, y) => (boxes.some((b) => x >= b.x0 + 4 && x < b.x1 - 4 && y >= b.y0 + 6 && y < b.y1 - 6) ? [250, 250, 250] : [18, 18, 22]))
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(words)
      coverWordChecks({ 2: LOST_LINE, 4: LOST_LINE, 5: { status: 'unavailable', reason: 'timed out', cutAtEdge: [] } })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts).toContainEqual(expect.objectContaining({ attempt: 'full_bleed_composite', refused: 'words_after_paste', paint: 'repaint' }))
      expect(attempts).toContainEqual({ attempt: 'hard_composite', refused: 'words_unread' })
      expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
      expect(slides[0].fallback_cause).toBe('kept_real_photo')
    })

    it('ENG-2208 — the repaint\'s composite refused too: the template takes the slide, both refusals recorded', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        // Each paint reads right; each composite has lost a line.
        return coverChecks === 2 || coverChecks === 4
          ? { status: 'mismatch', misspelled: ['Blue Lnie opens'], missing: [], unexpectedText: [], cutAtEdge: [] }
          : { status: 'match', cutAtEdge: [] }
      })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts.filter((attempt) => attempt.attempt === 'full_bleed_composite')).toEqual([
        { attempt: 'full_bleed_composite', refused: 'words_after_paste', missing: [], misspelled: ['Blue Lnie opens'] },
        { attempt: 'full_bleed_composite', refused: 'words_after_paste', missing: [], misspelled: ['Blue Lnie opens'], paint: 'repaint' },
      ])
      expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
      expect(slides[0].fallback_cause).toBe('kept_real_photo')
      expect(coverCalls().filter((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toHaveLength(1)
    })

    // ENG-1499 — prod, 20 Oct (Tottenham, slide 2): the paint's words read clean; the composite's re-read
    // saw "ON YOU SPURS" — a fan banner in the PHOTO — cut at the edge, and the carousel was held as
    // "words cut off". The paste never moves the paint's words, so their edge verdict is the paint's.
    it('a cut only the composite re-read sees (the photo\'s own text) does not hold the slide as words cut off', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        return coverChecks === 2 ? { status: 'match', cutAtEdge: ['ON YOU SPURS'] } : { status: 'match', cutAtEdge: [] }
      })
      const { slides } = await render()
      expect(slides[0].photo_window).toMatchObject({ outcome: 'full_bleed_composite' })
      // The re-read is still on the record for a reviewer…
      const attempts = (slides[0].word_check as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts).toContainEqual(expect.objectContaining({ attempt: 'full_bleed_composite', cut_at_edge: ['ON YOU SPURS'] }))
      // …but it does not make the slide "words cut off".
      expect(slides[0].reason_codes).not.toContain('painted_text_cut_at_edge')
    })

    it('a line the paint itself cut at the edge still holds the slide after the composite', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => (
        params.expected.includes('Blue Line opens')
          ? { status: 'match', cutAtEdge: ['Blue Line opens'] }
          : { status: 'match', cutAtEdge: [] }
      ))
      const { slides } = await render()
      expect(slides[0].reason_codes).toContain('painted_text_cut_at_edge')
    })

    it('a composite whose words could not be re-read is not shipped (review, round 1)', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockResolvedValue(wordsInWindow())
      let coverChecks = 0
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
        if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
        coverChecks += 1
        // ENG-2208 — the first paint's composite and the repaint's.
        return coverChecks === 2 || coverChecks === 4 ? { status: 'unavailable', reason: 'timed out', cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
      })
      const { slides } = await render()
      const attempts = (slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts
      expect(attempts).toContainEqual({ attempt: 'full_bleed_composite', refused: 'words_unread' })
      expect(attempts).toContainEqual({ attempt: 'full_bleed_composite', refused: 'words_unread', paint: 'repaint' })
      expect(slides[0].photo_window).not.toMatchObject({ outcome: 'full_bleed_composite' })
    })

    it('ENG-1949 — a painted line OCR never read would be drawn over: no full-bleed composite is made', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      // Production a69e3372: OCR read the headline and the body's first line, never its second.
      const read = wordsInWindow()
      const line = read.data.blocks[0].paragraphs[0].lines[0]
      line.words = line.words.slice(0, 7)
      mocks.recognize.mockResolvedValue(read)
      const { slides } = await render()
      expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts)
        .toContainEqual({ attempt: 'full_bleed_composite', refused: 'copy_not_located', unread: ['links', 'Mirdif', 'Warqa'] })
      expect(slides[0].photo_window).not.toMatchObject({ outcome: 'full_bleed_composite' })
    })

    it('ENG-2060 — a copy word the paint read but the composite no longer does (covered, or ghosting over the photo) refuses the composite', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      // Production 56924e02: the headline's first words were lifted too faintly to read over the photo. ENG-2239 — a
      // ghost reads no better close up (a crop of the composite is not the full 1080x1350 slide).
      mocks.recognize.mockImplementation(async (input: Buffer) => {
        const read = wordsInWindow()
        const { width, height } = await sharp(input).metadata()
        // A close-up is a crop of one word: a few lines tall at most, never the slide's 1350 (or the paint's 1440).
        const closeUp = (height ?? 0) < 600
        const pasted = width === 1080 && height === 1350 && !(await pixel(input, 100, 900)).every((value, index) => value === [18, 18, 22][index])
        if (pasted || closeUp) read.data.blocks[0].paragraphs[0].lines[0].words = read.data.blocks[0].paragraphs[0].lines[0].words.filter((word) => word.text !== 'Blue')
        return read
      })
      const { slides } = await render()
      expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts)
        .toContainEqual({ attempt: 'full_bleed_composite', refused: 'copy_lost_in_paste', lost: ['blue'] })
      expect(slides[0].photo_window).not.toMatchObject({ outcome: 'full_bleed_composite' })
    })

    it('ENG-2239 — a clear word the whole-slide read missed over the photo reads close up, and the composite ships', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      const paint = await copyOnPanel()
      mocks.generate.mockImplementation(async () => ({ bytes: paint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      // Staging, 21 Nov (Design 9): "board said" in the highlight box was clear on the composite, but the whole-slide
      // read missed it. Read close up, it is there.
      mocks.recognize.mockImplementation(async (input: Buffer) => {
        const read = wordsInWindow()
        const { width = 0, height = 0 } = await sharp(input).metadata()
        // A close-up (one word, a few lines tall) reads that word across its middle.
        if (height < 600) {
          read.data.blocks[0].paragraphs[0].lines[0].words = [{ text: 'Blue', confidence: 95, bbox: { x0: Math.round(width * 0.1), y0: Math.round(height * 0.2), x1: Math.round(width * 0.9), y1: Math.round(height * 0.8) } }] as never
          return read
        }
        const pasted = width === 1080 && height === 1350 && !(await pixel(input, 100, 900)).every((value, index) => value === [18, 18, 22][index])
        if (pasted) read.data.blocks[0].paragraphs[0].lines[0].words = read.data.blocks[0].paragraphs[0].lines[0].words.filter((word) => word.text !== 'Blue')
        return read
      })
      const { slides } = await render()
      expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts)
        .toContainEqual({ attempt: 'full_bleed_composite', reread_recovered: ['blue'] })
      expect(slides[0].photo_window).toMatchObject({ outcome: 'full_bleed_composite' })
    })

    it('no OCR on the paint: the copy cannot be kept, so no full-bleed composite is made', async () => {
      setup({ profile: profileWithSpots([FULL_BLEED]) })
      mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.recognize.mockRejectedValue(new Error('ocr down'))
      const { slides } = await render()
      expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'full_bleed_composite', refused: 'ocr_unavailable' })
    })
  })

  it('ENG-986 — no photo ask: a DESK photo no window can take is placed untouched by the template, never redrawn', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(coverCalls().every((call) => !optionsOf(call).referenceLabels.includes('content'))).toBe(true)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template', keep_real: true })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template', 'photo_window_gate_failed']))
    expect(slides[0].reason_codes).not.toContain('photo_redrawn_in_style')
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
  })
})

describe('ENG-1893 — a several-panel slide shows a real photo in every panel', () => {
  // A 3-panel stacked example (staging f4e91105): three photo spots, one under the other.
  const PANELS = [
    { x: 0.05, y: 0.02, width: 0.9, height: 0.28 },
    { x: 0.05, y: 0.36, width: 0.9, height: 0.28 },
    { x: 0.05, y: 0.70, width: 0.9, height: 0.28 },
  ]
  const STILL = [30, 200, 220] as const
  const stillPhoto = () => png(1200, 800, () => [...STILL] as [number, number, number])
  const inPanel = (x: number, y: number) => PANELS.some((b) => x >= b.x * 1080 && x < (b.x + b.width) * 1080 && y >= b.y * 1440 && y < (b.y + b.height) * 1440)
  /** The painter leaves every panel a flat key window, as it was told to. */
  const panelsPaint = (key: [number, number, number]) => png(1080, 1440, (x, y) => (inPanel(x, y) ? key : [18, 18, 22]))
  const centre = (index: number) => [540, Math.round((PANELS[index].y + PANELS[index].height / 2) * 1440)] as const
  const isPhoto = (rgb: number[]) => !(rgb[0] === 18 && rgb[1] === 18 && rgb[2] === 22) && !(rgb[0] > 200 && rgb[1] < 40 && rgb[2] > 200)

  beforeEach(() => {
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await panelsPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
  })

  it('every panel is a key window the painter leaves for a real photo; each takes its own photo, the main one repeating in a panel left over', async () => {
    setup({ profile: profileWithSpots(PANELS, { mediaBox: false }), coverExtras: [await stillPhoto()] })
    const { slides, uploaded } = await render()
    const prompt = promptOf(coverCalls()[0])
    expect(prompt).toContain('one into EACH of the 3 windows')
    expect(prompt).toContain('The PHOTO WINDOWS are the only pictures on this slide, and each one takes a real photograph later')
    expect(prompt).not.toContain('becomes a plain flat panel')
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window', window_photos: ['visual-search-image-1', 'video-still-1', 'visual-search-image-1'] })
    expect((slides[0].photo_window as { placed_boxes: unknown[] }).placed_boxes).toHaveLength(3)
    // Every photo the slide shows is named on its record (caption credits, "Why each photo").
    expect(slides[0].content_asset).toMatchObject({ extra_photos: [{ candidate_id: 'video-still-1', source_url: 'https://youtu.be/v?t=1', credit: 'Still from Aurum Story (YouTube)' }] })
    const shipped = uploaded(0)!
    const [first, second, third] = await Promise.all([0, 1, 2].map((index) => pixel(shipped, ...centre(index))))
    expect(second).toEqual([...STILL])
    for (const rgb of [first, third]) {
      expect(isPhoto(rgb)).toBe(true)
      expect(rgb).not.toEqual([...STILL])
    }
  })

  it('no further photo passed: the main photo repeats in every panel — no painted panel, no key left', async () => {
    setup({ profile: profileWithSpots(PANELS, { mediaBox: false }) })
    const { slides, uploaded } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window', window_photos: ['visual-search-image-1', 'visual-search-image-1', 'visual-search-image-1'] })
    expect(slides[0].content_asset).not.toHaveProperty('extra_photos')
    const shipped = uploaded(0)!
    for (const index of [0, 1, 2]) expect(isPhoto(await pixel(shipped, ...centre(index)))).toBe(true)
  })

  it('both windows failing: the hard composite pastes every panel, each with its photo', async () => {
    setup({ profile: profileWithSpots(PANELS, { mediaBox: false }), coverExtras: [await stillPhoto()] })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    const { slides, uploaded } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect((slides[0].photo_window as { placed_boxes: unknown[] }).placed_boxes).toHaveLength(3)
    const shipped = uploaded(0)!
    expect(await pixel(shipped, ...centre(1))).toEqual([...STILL])
    expect(isPhoto(await pixel(shipped, ...centre(0)))).toBe(true)
    expect(isPhoto(await pixel(shipped, ...centre(2)))).toBe(true)
  })
})

describe('ENG-891 — sets with no photo window', () => {
  it('ENG-986 — a set with no photo spot windows a DESK photo into the layout\'s picture box, never redraws it', async () => {
    setup({ profile: profileWithSpots([]), noAsk: true })
    const { slides } = await render()
    const [call] = coverCalls()
    expect(optionsOf(call).referenceLabels).not.toContain('content')
    expect(promptOf(call)).toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(promptOf(call)).not.toContain('REDRAW')
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'picture_box', keep_real: true, outcome: 'window', photo_pixels_untouched: true })
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
  })

  it('a real-photos ask on a set with no photo spot windows the photo into the layout\'s picture box (ENG-846) — never a redraw', async () => {
    setup({ profile: profileWithSpots([]) })
    const { slides } = await render()
    const [call] = coverCalls()
    expect(optionsOf(call).referenceLabels).not.toContain('content')
    expect(promptOf(call)).toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(promptOf(call)).not.toContain('REDRAW, DO NOT REPRODUCE')
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'photo_ask_picture_box', keep_real: true, outcome: 'window', photo_pixels_untouched: true })
  })

  it('one reading of the ask: a web photo on a deck whose operator attached photos is windowed, never redrawn (review, 1 Oct)', async () => {
    setup({ profile: profileWithSpots([]), noAsk: true, operatorAsk: true })
    const { slides } = await render()
    expect(promptOf(coverCalls()[0])).not.toContain('REDRAW, DO NOT REPRODUCE')
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'photo_ask_picture_box', keep_real: true })
  })

  it('a real-photos ask with no photo spot and no picture box: the template places the photo, untouched — no paint', async () => {
    setup({ profile: profileWithSpots([], { mediaBox: false }) })
    const { slides } = await render()
    expect(coverCalls()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ mode: 'template', reason: 'real_photo_has_no_window' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
  })

  it('ENG-986 — a cut-out set (Aurum) puts a DESK photo in the reference\'s window too, untouched (staging 2 Oct: it was redrawn faceless)', async () => {
    setup({ treatment: 'cutout collage of figures on flat colour blobs', noAsk: true })
    const { completed, slides } = await render()
    expect(completed.renderMetadata.photo_windows).toMatchObject({ cutout_set: true })
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'reference_has_photo_spot', outcome: 'window', photo_pixels_untouched: true })
    expect(promptOf(coverCalls()[0])).not.toContain('REDRAW')
  })

  it('a cut-out set on a real-photos ask still puts the untouched photo in the window', async () => {
    setup({ treatment: 'cutout collage of figures on flat colour blobs' })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'reference_has_photo_spot', outcome: 'window' })
  })

  it('a named person\'s photo with people in it and no window is never dropped: the template keeps it real (review, 1 Oct)', async () => {
    setup({ profile: profileWithSpots([], { mediaBox: false }), cover: 'photo_named_person', noAsk: true })
    const { slides } = await render()
    expect(coverCalls()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ mode: 'template', reason: 'real_photo_has_no_window', keep_real: true })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0].reason_codes).not.toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', source_url: 'https://news.example/blue-line', credit: 'Photo: news.example' })
    expect(slides[0].photo_desk).toMatchObject({ outcome: 'placed', candidate_id: 'visual-search-image-1' })
  })

  it('ENG-1889 — a window photo the matcher saw people in is scanned for faces once (its crop keeps them); one without people is not', async () => {
    setup({ cover: 'photo_named_person' })
    mocks.detectFaces.mockResolvedValue([{ x: 0.25, y: 0.1, width: 0.12, height: 0.25 }])
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ mode: 'window' })
    expect(mocks.detectFaces).toHaveBeenCalledTimes(1)
    expect(mocks.detectFaces.mock.calls[0][1]).toBe('image/png')
    mocks.detectFaces.mockClear()
    setup({})
    await render()
    expect(mocks.detectFaces).not.toHaveBeenCalled()
  })

  it('ENG-1889 — a face scan that fails leaves the photo placed as before', async () => {
    setup({ cover: 'photo_named_person' })
    mocks.detectFaces.mockRejectedValue(new Error('vision down'))
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', outcome: 'window' })
  })

  it('ENG-889 / ENG-2038 — a no-photo slide naming a confirmed person paints no people at all, in the photo-style register', async () => {
    setup({ second: 'artwork', secondFigureBan: true })
    await render()
    const prompt = promptOf(mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!)
    // ENG-2038 — a "no illustrations" deck's no-photo slide is photo-style now: its rule bans every figure.
    expect(prompt).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(prompt).toContain('NO PEOPLE AT ALL: no person, face, hand, body, silhouette, crowd or figure')
    expect(prompt).not.toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    // The named-person ban still rides on top.
    expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
  })

  it('ENG-2038 — a slide no photo passed the desk for keeps the set\'s picture as a photo-style picture (even under "no illustrations"), never text-only', async () => {
    setup({ second: 'artwork' })
    const { completed, slides } = await render()
    const second = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    const prompt = promptOf(second)
    expect(prompt).toContain('KEEP STYLE\'S PICTURE')
    // ENG-2038 (Andre, 11 Nov: AI pictures look like real photos, never a real person).
    expect(prompt).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(prompt).not.toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect((optionsOf(second) as PaintOptions & { closingNote?: string }).closingNote).toBe(PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE)
    // No named person here, but the photo-style register bans every figure, anonymous ones too.
    expect(prompt).toContain('NO PEOPLE AT ALL')
    expect(prompt).not.toContain('anonymous and incidental')
    expect(prompt).not.toContain('TEXT-ONLY SLIDE')
    expect(slides[1].reason_codes).toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
    expect(completed.qaSnapshot.reasonCodes).toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
  })
})

/**
 * Staging, 29 Sep — run 3b546bef (Torchlight 10, "A47 social posts · Design 3 Full-Bleed Hero"): the
 * photo windows covered 36–46% of each slide over a solid black block, the workspace's torch logo
 * was painted large and centred on every slide, and the artwork slide came out a photoreal train.
 */
/** Design 3's shape: a textured photo darkening from 0.5 into a flat black panel at 0.69. */
const FADING_REFERENCE = await png(540, 675, (x, y) => {
  const f = y / 675
  if (f >= 0.69) return [0, 0, 0]
  const t = f < 0.5 ? 0 : (f - 0.5) / 0.19
  const base: [number, number, number] = [60 + ((x * 7 + y * 3) % 170), 50 + ((x * 3 + y * 5) % 150), 40 + ((x + y * 2) % 160)]
  return base.map((v) => Math.round(v * (1 - t))) as [number, number, number]
})

describe('staging 29 Sep — Design 3: the photo reaches as far as the set\'s does, and fades as it does', () => {

  it('asks for the window down to where the reference\'s flat panel begins, runs the painter\'s short window on over the plain panel, and draws the fade', async () => {
    // The analysis cut the spot at 0.6, inside the gradient, and recorded no fade. The context load read
    // the reference's pixels once (`readRoutedPhotoSpots`) and handed on the profile with the spot read.
    const decoded = await sharp(FADING_REFERENCE).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const read = withPixelReadPhotoSpots(profileWithSpots([SPOT]), new Map([[1, { data: decoded.data, width: decoded.info.width, height: decoded.info.height, channels: 3 }]])).profile
    setup({ profile: read, reference: FADING_REFERENCE, noAsk: true })
    const { slides, uploaded } = await render()
    const prompt = promptOf(coverCalls()[0])
    const asked = Number(prompt.match(/x 0 to 1080 px and y 0 to (\d+) px of your 1080 x 1440 canvas/)![1])
    // 45 trimmed rows + about 0.68 of 1350: past the analysis's 855, short of the panel's copy.
    expect(asked).toBeGreaterThan(940)
    expect(asked).toBeLessThan(990)
    const record = slides[0].photo_window as {
      outcome: string
      code_fade: boolean[]
      spot_reading: { analysedBox: typeof SPOT; runOn: number; fade?: 'top' | 'bottom' }
      attempts: Array<{ requested_boxes: Array<{ y1: number }>; windows: Array<{ run_on_px?: number }> }>
      placed_boxes: Array<{ y0?: number; y1: number }>
    }
    expect(record.outcome).toBe('window')
    expect(record.spot_reading).toMatchObject({ analysedBox: SPOT, fade: 'bottom' })
    expect(record.spot_reading.runOn).toBeGreaterThan(0.05)
    expect(record.code_fade).toEqual([true])
    // The mock painter keys only the analysis's 855 rows: the photo runs on over the plain panel it left.
    expect(record.attempts[0].windows[0].run_on_px).toBeGreaterThan(0)
    expect(record.placed_boxes[0].y1).toBe(record.attempts[0].requested_boxes[0].y1)
    // Photo (faded, not the flat panel) above the requested edge; the panel below it untouched.
    const y1 = record.placed_boxes[0].y1
    expect(await pixel(uploaded(0)!, 540, y1 - 90)).not.toEqual([18, 18, 22])
    expect(await pixel(uploaded(0)!, 540, y1 + 40)).toEqual([18, 18, 22])
  })

  it('review round 2 — a scrim the reference lays over its photo toward the slide\'s edge is drawn in code on the window', async () => {
    const profile = profileWithSpots([SPOT])
    profile.referenceSequence[0].layout!.photoSpots = [{ box: SPOT, overlayRoles: ['headline'], scrims: [{ side: 'top', extent: 0.3, opacity: 0.6 }] }]
    setup({ profile, noAsk: true })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window', code_scrim: [true], photo_pixels_untouched: true })
  })

  it('ENG-1379 — a paint OCR read no words of is read again as the composite that ships: its geometry and copy check complete', async () => {
    setup({ noAsk: true })
    // Prod 4d9c9ad9 slide 5: nothing trusted on the painted canvas, the copy clear on the composite
    // that ships (1080x1440); texture in the photo read as a "word" at the very edge is not copy.
    const shippedWords = { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: [
      { text: 'Blue', confidence: 91, bbox: { x0: 100, y0: 1080, x1: 300, y1: 1160 } },
      { text: 'Line', confidence: 92, bbox: { x0: 320, y0: 1080, x1: 500, y1: 1160 } },
      { text: 'Za)', confidence: 70, bbox: { x0: 2, y0: 4, x1: 60, y1: 40 } },
    ] }] }] }] } }
    // The paint still shows the window's key colour; the composite that ships shows the photo there.
    const keyed = (rgb: number[]) => [MAGENTA, GREEN].some((key) => key.every((channel, i) => Math.abs(channel - rgb[i]) < 12))
    mocks.recognize.mockImplementation(async (image: Buffer) => (keyed(await pixel(image, 540, 100)) ? { data: { blocks: null } } : shippedWords))
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window' })
    expect(slides[0].text_geometry).toMatchObject({ status: 'inside_safe_area', words: 2, read_from: 'shipped_slide' })
    expect(slides[0].reason_codes).toContain('text_inside_safe_area')
    expect(slides[0].reason_codes).not.toContain('exact_copy_ocr_pending')
    expect(slides[0].reason_codes).not.toContain('text_geometry_no_text')
  })

  it('ENG-1379 — a composite that reads no words either keeps the paint\'s pending geometry', async () => {
    setup({ noAsk: true })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window' })
    expect(slides[0].text_geometry).toMatchObject({ status: 'no_text_detected' })
    expect(slides[0].text_geometry).not.toHaveProperty('read_from')
    expect(slides[0].reason_codes).toContain('exact_copy_ocr_pending')
  })

  it('a reference whose photo ends on a hard edge over its panel is asked for exactly as analysed, with no fade', async () => {
    setup({ noAsk: true })
    const { slides } = await render()
    expect(promptOf(coverCalls()[0])).toContain('x 0 to 1080 px and y 0 to 855 px of your 1080 x 1440 canvas')
    expect(slides[0].photo_window).not.toHaveProperty('spot_reading')
    expect(slides[0].photo_window).toMatchObject({ code_fade: [false] })
  })
})

describe('staging 29 Sep — the painted logo follows each slide\'s own STYLE reference', () => {
  const STYLE_URL_2 = 'https://storage.example/style-set-2.png'
  const layoutWith = (logo: boolean) => ({
    mediaBox: SPOT,
    photoSpots: [{ box: SPOT, overlayRoles: logo ? ['logo'] : [] }],
    ...(logo ? { logoSlot: { box: { x: 0.34, y: 0.645, width: 0.315, height: 0.055 }, confidence: 0.95 } } : {}),
    source: 'reconciled_component_analysis' as const,
    confidence: 0.9,
    warnings: [],
  })
  /** Design 3: the cover shows a small masthead; the middle slides show none. */
  const mastheadOnCover = (): CarouselStyleProfile => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceCount: 2,
    referenceSequence: [
      { position: 1, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id, slideClass: 'cover', layout: layoutWith(true) },
      { position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: layoutWith(false) },
    ],
  } as CarouselStyleProfile)
  const secondCall = () => mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!

  it('the cover carries the logo where its reference shows the masthead, at that size; a slide whose reference shows none carries no logo', async () => {
    setup({ profile: mastheadOnCover(), styleUrls: [STYLE_URL, STYLE_URL_2], logoUnplaced: true, noAsk: true })
    const { slides } = await render()
    const cover = coverCalls()[0]
    // ENG-1501 — the brand's own file is stamped there after the paint; the painter never gets it.
    expect(optionsOf(cover).referenceLabels).not.toContain('logo')
    expect(optionsOf(cover).referenceImageUrls).not.toContain(LOGO_URL)
    // On the 1080x1440 slide (ENG-1591: nothing trimmed): 0.645 of the height down. The brand's mark is a
    // square: fitted to the 79 px slot's HEIGHT at its own proportions, centred where the masthead is
    // (staging run 51373c39: a stacked mark was painted across the slot's width and ate the photo).
    expect(promptOf(cover)).toContain('The brand logo is added to this slide AFTER you paint, inside x 500 to 574 px and y 916 to 990 px of your 1080 x 1440 canvas, where STYLE shows a publisher\'s mark')
    expect(promptOf(cover)).not.toContain('LOGO PLACEMENT')
    expect(promptOf(cover)).not.toContain('NO LOGO MARK ON THIS SLIDE')
    const second = secondCall()
    expect(optionsOf(second).referenceLabels).not.toContain('logo')
    expect(optionsOf(second).referenceImageUrls).not.toContain(LOGO_URL)
    expect(promptOf(second)).toContain('NO LOGO MARK ON THIS SLIDE')
    expect(promptOf(second)).not.toContain('LOGO PLACEMENT')
    expect(slides[0].reason_codes).toContain('workspace_logo_stamped')
    expect(slides[0].reason_codes).not.toContain('workspace_logo_fidelity_review_required')
    expect(slides[0].reference_manifest).toMatchObject({ logo_stamped: true, logo_placement: 'style_mark' })
    expect(slides[1].reason_codes).toContain('workspace_logo_omitted_by_style')
    expect(slides[1].reason_codes).not.toContain('workspace_logo_missing')
    expect((slides[1].reference_manifest as { logo_placement?: string }).logo_placement).toBe('none')
    // ENG-889's word check still allows the brand's own name on every slide, logo or not.
    expect(mocks.words).toHaveBeenCalled()
    for (const call of mocks.words.mock.calls) expect((call[1] as { allowed: string[] }).allowed).toContain('A47')
  })

  it('a set that shows no mark anywhere keeps the logo on every slide, stamped as a small corner mark', async () => {
    const noMarks = mastheadOnCover()
    noMarks.referenceSequence = noMarks.referenceSequence.map((entry) => ({ ...entry, layout: layoutWith(false) }))
    setup({ profile: noMarks, styleUrls: [STYLE_URL, STYLE_URL_2], logoUnplaced: true, noAsk: true })
    const { slides } = await render()
    for (const call of [coverCalls()[0], secondCall()]) {
      expect(optionsOf(call).referenceLabels).not.toContain('logo')
      expect(promptOf(call)).toContain('The brand logo is added to this slide AFTER you paint, inside x 886 to 1037 px and y 99 to 261 px of your 1080 x 1440 canvas.')
    }
    for (const slide of slides) expect(slide.reason_codes).toContain('workspace_logo_stamped')
  })

  it('review round 2 — a slide with no mark has no brand-mark region: a word in the default logo corner is not waved through as the brand\'s', async () => {
    // One word, top-right, where the default logo box is (0.82–0.96 x 0.04–0.16 of the slide).
    const wordInCorner = { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: [{ text: 'Sponsored', confidence: 95, bbox: { x0: 930, y0: 165, x1: 1000, y1: 195 } }] }] }] }] } }
    const brandWords = async (profile: CarouselStyleProfile) => {
      setup({ profile, styleUrls: [STYLE_URL, STYLE_URL_2], logoUnplaced: true, noAsk: true })
      mocks.recognize.mockResolvedValue(wordInCorner)
      const { slides } = await render()
      return (slides[1].text_geometry as { brand_words: number }).brand_words
    }
    // Slide 2's reference shows no mark: the corner is no brand region there.
    expect(await brandWords(mastheadOnCover())).toBe(0)
    // A piece whose references show no mark keeps the corner mark, and its region.
    const noMarks = mastheadOnCover()
    noMarks.referenceSequence = noMarks.referenceSequence.map((entry) => ({ ...entry, layout: layoutWith(false) }))
    expect(await brandWords(noMarks)).toBe(1)
  })

  it('review round 3 — the template rescue of a slide whose STYLE shows no mark draws no logo either: the pixels agree with the record', async () => {
    setup({ profile: mastheadOnCover(), styleUrls: [STYLE_URL, STYLE_URL_2], logoUnplaced: true, noAsk: true })
    // Every paint fails: both slides are rescued with the brand template.
    mocks.generate.mockRejectedValue(new Error('provider unavailable'))
    const { slides } = await render()
    const logoFor = (position: number) => (mocks.composeFallback.mock.calls.find((call) => (call[0] as { slide: { position: number } }).slide.position === position)![0] as { logo?: Buffer }).logo
    // The cover's reference shows the masthead: the template carries the logo.
    expect(logoFor(1)).toBeInstanceOf(Buffer)
    // Slide 2's shows none: no logo, as its record says.
    expect(logoFor(2)).toBeUndefined()
    expect(slides[1].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'workspace_logo_omitted_by_style']))
  })

  it('the brand\'s own placement (ENG-803) still wins: the logo is stamped on every slide and the painter places none', async () => {
    setup({ profile: mastheadOnCover(), styleUrls: [STYLE_URL, STYLE_URL_2], logo: true, noAsk: true })
    const { slides } = await render()
    for (const call of [coverCalls()[0], secondCall()]) {
      expect(optionsOf(call).referenceLabels).not.toContain('logo')
      expect(promptOf(call)).toContain('LOGO AREA — HARD CONSTRAINT')
      expect(promptOf(call)).not.toContain('LOGO PLACEMENT')
      expect(promptOf(call)).not.toContain('NO LOGO MARK ON THIS SLIDE')
    }
    expect(slides[1].reason_codes).toContain('workspace_logo_stamped')
  })

  it('ENG-979 — an attached logo is stamped in the masthead the cover\'s style shows, never painted; a slide whose style shows none carries none', async () => {
    setup({ profile: mastheadOnCover(), styleUrls: [STYLE_URL, STYLE_URL_2], operatorLogo: true, noAsk: true })
    const { slides, uploaded } = await render()
    const cover = coverCalls()[0]
    expect(optionsOf(cover).referenceLabels).not.toContain('logo')
    expect(optionsOf(cover).referenceImageUrls).not.toContain(LOGO_URL)
    expect(promptOf(cover)).toContain('LOGO AREA — HARD CONSTRAINT')
    expect(promptOf(cover)).toContain('inside x 500 to 574 px and y 916 to 990 px of your 1080 x 1440 canvas, where STYLE shows a publisher\'s mark')
    expect(promptOf(cover)).not.toContain('LOGO PLACEMENT')
    expect(slides[0].reason_codes).toContain('workspace_logo_stamped')
    expect(slides[0].reason_codes).not.toContain('workspace_logo_fidelity_review_required')
    expect((slides[0].reference_manifest as { operator_logo?: boolean }).operator_logo).toBe(true)
    // Stamped in the masthead box (fitted to the square file), on the shipped slide.
    const box = (slides[0].logo_stamp as { box: { x: number; y: number; width: number; height: number } }).box
    expect(box.y).toBeCloseTo(0.645, 2)
    expect(box.height).toBeCloseTo(0.055, 2)
    const centre = await pixel(uploaded(0)!, Math.round((box.x + box.width / 2) * 1080), Math.round((box.y + box.height / 2) * 1350))
    expect(centre).toEqual([255, 0, 0])
    const second = secondCall()
    expect(optionsOf(second).referenceLabels).not.toContain('logo')
    expect(promptOf(second)).toContain('NO LOGO MARK ON THIS SLIDE')
    expect(promptOf(second)).not.toContain('LOGO AREA')
    expect(slides[1].reason_codes).toContain('workspace_logo_omitted_by_style')
    expect(slides[1].logo_stamp).toBeUndefined()
  })
})

describe('staging 29 Sep — an artwork slide must read as made, photo ask or not', () => {
  beforeEach(() => {
    // The artwork slide's own STYLE reference shows a photograph.
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.96, area: 0.7 })
  })
  const artworkCall = () => mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
  type WithNote = PaintOptions & { closingNote?: string }

  it('ENG-2038 — a photo ask ("no illustrations"): the artwork slide is painted with the photo-style rules and last word, never the painted-artwork ones', async () => {
    setup({ second: 'artwork' })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.53, photoreal: true })
    const { slides } = await render()
    expect(promptOf(artworkCall())).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(promptOf(artworkCall())).not.toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect((optionsOf(artworkCall()) as WithNote).closingNote).toBe(PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE)
    // The cover's window paint gets no closing note.
    expect((optionsOf(coverCalls()[0]) as WithNote).closingNote).toBeUndefined()
    // A photoreal read is what this register asks for: never held as artwork that reads as a photo.
    expect(slides[1].reason_codes).not.toContain(PAINTED_ARTWORK_READS_AS_PHOTO_CODE)
    expect(slides[1].style_media).toMatchObject({ made_picture: { kind: 'photographic' } })
  })

  it('ENG-2233 PR B — a style set whose pictures are all drawings: the no-photo slides are drawn too, and planned as drawn (ENG-2241)', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    const drawn = { status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.53, photoreal: false }
    mocks.probeAt.mockResolvedValue(drawn)
    mocks.probe.mockResolvedValue(drawn)
    const { completed, slides } = await render()
    expect(promptOf(artworkCall())).toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect(promptOf(artworkCall())).not.toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect((optionsOf(artworkCall()) as WithNote).closingNote).toBe(PHOTO_DESK_ARTWORK_CLOSING_NOTE)
    expect(slides[1].style_media).toMatchObject({ made_picture: { kind: 'artwork', reads_as_photo: false } })
    expect(slides[1].reason_codes).not.toContain('ai_picture_named_subject')
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ plan: [2, 3] })
    expect(completed.renderMetadata.style_set_pictures).toMatchObject({ drawn: true, references: 1, read: 1 })
  })

  it('ENG-2231 staging (Design 13) — a photo cover over line-art inside pages: the inside slides are drawn, the likeness too', async () => {
    const cover = 'https://storage.example/design-13-cover.jpg'
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1, secondLikeness: ['Mattar Al Tayer'], styleUrls: [cover, 'https://storage.example/design-13-inside-2.jpg', 'https://storage.example/design-13-inside-3.jpg'] })
    // The reads stored on staging: the cover reference is a photograph, the inside ones line art.
    const drawn = { status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.41, photoreal: false }
    mocks.probeAt.mockImplementation(async (url: string) => (url === cover
      ? { status: 'found', mediaType: 'editorial_photo', confidence: 0.94, area: 0.77, photoreal: true }
      : drawn))
    mocks.probe.mockResolvedValue(drawn)
    const { completed, slides } = await render()
    expect(completed.renderMetadata.style_set_pictures).toMatchObject({ drawn: false, inside_drawn: true, references: 3, read: 3 })
    // Slide 2 paints drawn, its likeness drawn in the deck's style (staging painted it photo-real).
    expect(promptOf(artworkCall())).toContain('drawn in this carousel\'s own illustration style, recognisably Mattar Al Tayer')
    expect(promptOf(artworkCall())).not.toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect((optionsOf(artworkCall()) as WithNote).closingNote).toContain('never photoreal')
    expect(slides[1].person_likeness).toEqual({ names: ['Mattar Al Tayer'], depiction: 'drawn' })
  })

  it('ENG-2231 review — a slide that reuses the photo cover\'s reference stays photographic, its likeness photo-real', async () => {
    const cover = 'https://storage.example/design-13-cover.jpg'
    const inside = 'https://storage.example/design-13-inside.jpg'
    // Four slides over two references: slides 1 and 2 are routed to the cover's reference, 3 and 4 to the inside one.
    setup({ second: 'artwork', noAsk: true, moreArtwork: 2, secondLikeness: ['Mattar Al Tayer'], styleUrls: [cover, inside] })
    const drawn = { status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.41, photoreal: false }
    mocks.probeAt.mockImplementation(async (url: string) => (url === cover
      ? { status: 'found', mediaType: 'editorial_photo', confidence: 0.94, area: 0.77, photoreal: true }
      : drawn))
    mocks.probe.mockResolvedValue(drawn)
    const { completed, slides } = await render()
    expect(completed.renderMetadata.style_set_pictures).toMatchObject({ drawn: false, inside_drawn: true })
    expect(optionsOf(artworkCall()).referenceImageUrls).toContain(cover)
    // Asked photo-real (the record then follows what the picture shipped as).
    expect(promptOf(artworkCall())).toContain('photo-real, as close to how Mattar Al Tayer really looks')
    expect(promptOf(artworkCall())).not.toContain('drawn in this carousel\'s own illustration style')
    expect(slides[1].person_likeness).toMatchObject({ names: ['Mattar Al Tayer'] })
    // The slide on the inside reference is drawn.
    const third = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Story point 3'))!
    expect(optionsOf(third).referenceImageUrls).toContain(inside)
    expect(promptOf(third)).toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
  })

  it('ENG-2231 review — a drawn slide anchored to a photo cover takes type, layout and colour from it, never its picture treatment', async () => {
    // The anchor is only a cover whose words PASSED their check, so the check runs here.
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    const cover = 'https://storage.example/design-13-cover.jpg'
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1, styleUrls: [cover, 'https://storage.example/design-13-inside-2.jpg', 'https://storage.example/design-13-inside-3.jpg'] })
    const drawn = { status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.41, photoreal: false }
    mocks.probeAt.mockImplementation(async (url: string) => (url === cover
      ? { status: 'found', mediaType: 'editorial_photo', confidence: 0.94, area: 0.77, photoreal: true }
      : drawn))
    mocks.probe.mockResolvedValue(drawn)
    const { anchorUploads } = await render({ deckAnchor: true })
    expect(anchorUploads()).toHaveLength(1)
    expect(promptOf(artworkCall())).toContain(DECK_ANCHOR_DRAWN_SLIDE_RULE)
    expect(promptOf(coverCalls()[0])).not.toContain(DECK_ANCHOR_DRAWN_SLIDE_RULE)
  })

  it('ENG-2233 PR B — a photographic style set, or one the probe cannot read, keeps photo-style pictures', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.53, photoreal: true })
    let { completed } = await render()
    expect(promptOf(artworkCall())).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(completed.renderMetadata.style_set_pictures).toMatchObject({ drawn: false, read: 1 })

    vi.clearAllMocks()
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    ;({ completed } = await render())
    expect(promptOf(artworkCall())).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(completed.renderMetadata.style_set_pictures).toMatchObject({ drawn: false, read: 0 })
  })

  it('ENG-2233 PR B — "no illustrations" wins over a drawn style set: the set is not even read for it', async () => {
    setup({ second: 'artwork' })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.53, photoreal: false })
    const { completed } = await render()
    expect(promptOf(artworkCall())).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(completed.renderMetadata).not.toHaveProperty('style_set_pictures')
  })

  it('no photo ask ("illustrations only"): the painter is told again after the STYLE description, and a photoreal result is held for review', async () => {
    // ENG-1358 / ENG-2038 — the illustrated artwork register is "illustrations only" alone now (no longer "no illustrations").
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true })
    // The probe calls it generated (run 3b546bef's slide 3 read `generated_illustration`), but photoreal.
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.53, photoreal: true })
    const { completed, slides } = await render()
    expect(promptOf(artworkCall())).toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect(promptOf(artworkCall())).toContain('any photographic treatment its description names')
    expect((optionsOf(artworkCall()) as WithNote).closingNote).toBe(PHOTO_DESK_ARTWORK_CLOSING_NOTE)
    // The cover's window paint gets no closing note.
    expect((optionsOf(coverCalls()[0]) as WithNote).closingNote).toBeUndefined()
    // ENG-985 — the photoreal artwork bought one illustrated repaint; still photoreal, it went text-only.
    expect(slides[1]).toMatchObject({ model: 'html', picture_repaint: { first: [PAINTED_ARTWORK_READS_AS_PHOTO_CODE], outcome: 'text_only' } })
    expect(slides[1].reason_codes).toContain('painted_photoreal_text_only')
    expect(slides[1].style_media).toMatchObject({ made_picture: { kind: 'artwork', reads_as_photo: true } })
    expect(completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['html_fallback', 'painted_photoreal_text_only']))
    expect((completed.qaSnapshot as unknown as { safeSummary: string }).safeSummary).toContain('Slide 2 was painted to look like a real photograph')
  })

  it('an artwork slide the probe reads as an editorial photo is held too', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5 })
    const { slides } = await render()
    expect(slides[1]).toMatchObject({ picture_repaint: { first: [PAINTED_ARTWORK_READS_AS_PHOTO_CODE] } })
    // No person in it: not the ENG-889 person flag.
    expect((slides[1].picture_repaint as { first: string[] }).first).not.toContain('painted_person_without_source')
  })

  it('artwork that reads as made is not held, nor is an unread probe', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.5, photoreal: false })
    const made = await render()
    expect(made.slides[1].reason_codes).not.toContain(PAINTED_ARTWORK_READS_AS_PHOTO_CODE)
    expect(made.slides[1].style_media).toMatchObject({ made_picture: { kind: 'artwork', reads_as_photo: false } })
  })

  it('finding 4 — the artwork check runs whatever the STYLE probe said: a timed-out or text-only reference still flags a photoreal paint', async () => {
    for (const reference of [{ status: 'unavailable', reason: 'timed out' }, { status: 'none' }]) {
      vi.clearAllMocks()
      mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
      mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
      mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
      mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint })
      mocks.recognize.mockResolvedValue({ data: { blocks: null } })
      mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
      mocks.generate.mockImplementation(async (options: PaintOptions) => {
        const prompt = options.prompt(options.model)
        return { bytes: prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(prompt)) : plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      })
      mocks.probeAt.mockResolvedValue(reference)
      mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.5, photoreal: true })
      setup({ second: 'artwork', noAsk: true, illustrationsOnly: true })
      const { slides } = await render()
      expect(slides[1]).toMatchObject({ picture_repaint: { first: [PAINTED_ARTWORK_READS_AS_PHOTO_CODE] } })
      // An unknown reference is no text-only verdict.
      expect(slides[1].reason_codes).not.toContain('style_text_only_slide')
      expect(slides[1].style_media).toMatchObject({ reference, made_picture: { kind: 'artwork', reads_as_photo: true } })
    }
  })

  it('an unreadable probe on an artwork slide flags nothing, and the record says it went unread', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true })
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'media detector reply could not be read' })
    const { slides } = await render()
    expect(slides[1].reason_codes).not.toContain(PAINTED_ARTWORK_READS_AS_PHOTO_CODE)
    expect(slides[1].style_media).toMatchObject({ made_picture: { kind: 'artwork', reads_as_photo: null, unread: 'probe_unavailable' } })
  })

  it('a slide that is not artwork is not held for looking like a photo: the check is the artwork rule\'s', async () => {
    setup({ noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.95, area: 0.5, photoreal: true })
    const { slides } = await render()
    expect(slides[1].reason_codes).not.toContain(PAINTED_ARTWORK_READS_AS_PHOTO_CODE)
  })
})

describe('ENG-1358 — the photo desk\'s no-photo slide is a photo-style picture on a deck with no ask', () => {
  beforeEach(() => {
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.96, area: 0.7 })
  })
  const artworkCall = () => mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
  type WithNote = PaintOptions & { closingNote?: string }

  it('painted with the photographic rules and last word; a photo-like read of a thing ships, labelled', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: false, buildings: false, writing: false })
    const { slides } = await render()
    const prompt = promptOf(artworkCall())
    expect(prompt).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(prompt).not.toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect((optionsOf(artworkCall()) as WithNote).closingNote).toBe(PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE)
    expect(slides[1].reason_codes).not.toContain(PAINTED_ARTWORK_READS_AS_PHOTO_CODE)
    expect(slides[1]).not.toHaveProperty('picture_repaint')
    expect(slides[1]).toMatchObject({
      photo_window: { mode: 'artwork' },
      style_media: { made_picture: { kind: 'photographic', reads_as_photo: true } },
      picture_register: 'photographic',
    })
    // The cover is a real photo in its window: never labelled.
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('ENG-2233 — a photo-like read of a building or a thing\'s own mark ships, with the "AI picture of a named product or place" note', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: true, buildings: true, writing: false, ownMark: true })
    const { slides } = await render()
    expect(slides[1]).not.toHaveProperty('picture_repaint')
    expect(slides[1].reason_codes).toContain('ai_picture_named_subject')
    expect(slides[1].reason_codes).not.toContain('painted_photoreal_people_or_signs')
    expect(slides[1]).toMatchObject({ picture_register: 'photographic' })
  })

  it('ENG-2233 — a photo-like read with invented writing buys the photographic repaint', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: false, buildings: false, writing: true })
    const { slides } = await render()
    expect(slides[1]).toMatchObject({ picture_repaint: { first: ['painted_photoreal_people_or_signs'] } })
    const tags = mocks.generate.mock.calls.map((call) => (optionsOf(call) as { usageTag?: string }).usageTag)
    expect(tags).toContain('carousel.photographic-repaint')
    // Still writing after both repaints: text-only, so no photo-style label.
    expect(slides[1]).not.toHaveProperty('picture_register')
  })

  it('ENG-2233 — a read that does not say whether it shows writing is no read at all', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.5, photoreal: true, people: false, signage: false, buildings: false })
    const { slides } = await render()
    expect(slides[1].reason_codes).not.toContain('ai_picture_named_subject')
    expect(slides[1]).not.toMatchObject({ picture_register: 'photographic', style_media: { made_picture: { kind: 'photographic', reads_as_photo: true } } })
  })
})

describe('ENG-2233 PR B — a requested sketch of a real person, carried as CONTENT', () => {
  type WithNote = PaintOptions & { closingNote?: string }
  const storyCall = () => mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!

  it('stays a drawing (its last word), and is noted for review', async () => {
    setup({ second: 'story', secondSketch: true, noAsk: true, illustrationsOnly: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: true })
    const { slides } = await render()
    expect((optionsOf(storyCall()) as WithNote).closingNote).toContain('THE PICTURE STAYS A HAND-DRAWN SKETCH')
    expect(slides[1].reason_codes).toContain('requested_person_sketch')
    expect(slides[1].reason_codes).not.toContain('painted_picture_unchecked')
  })

  it('a paint whose look cannot be read is held as unchecked, never shipped on the note alone', async () => {
    setup({ second: 'story', secondSketch: true, noAsk: true, illustrationsOnly: true })
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'media detector reply could not be read' })
    const { slides } = await render()
    expect(slides[1].reason_codes).toEqual(expect.arrayContaining(['requested_person_sketch', 'painted_picture_unchecked']))
  })

  it('a story picture that is no requested sketch gets neither', async () => {
    setup({ second: 'story', noAsk: true, illustrationsOnly: true })
    const { slides } = await render()
    expect((optionsOf(storyCall()) as WithNote).closingNote ?? '').not.toContain('HAND-DRAWN SKETCH')
    expect(slides[1].reason_codes).not.toContain('requested_person_sketch')
  })
})

describe('ENG-2241 — each AI picture is planned with the deck\'s others before painting', () => {
  type WithNote = PaintOptions & { closingNote?: string }
  const noteOf = (text: string) => (optionsOf(mocks.generate.mock.calls.find((call) => promptOf(call).includes(text))!) as WithNote).closingNote ?? ''
  const planned = new Map([[2, 'the Blue Line station platform at dusk'], [3, 'a Blue Line train carriage interior']])

  it('asks once for the slides painting their own picture, told what the real photos show, and gives each its subject and the others\' as its last word', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned, ms: 900 })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(planMocks.plan).toHaveBeenCalledTimes(1)
    const asked = planMocks.plan.mock.calls[0][0] as { plan: number[]; shown: unknown[]; slides: Array<{ position: number }> }
    expect(asked.plan).toEqual([2, 3])
    expect(asked.slides.map((slide) => slide.position)).toEqual([1, 2, 3])
    expect(noteOf('Built for riders')).toContain('THIS SLIDE\'S PICTURE: where STYLE shows a picture, it shows the Blue Line station platform at dusk')
    expect(noteOf('Built for riders')).toContain('The other slides show a Blue Line train carriage interior: this picture is none of those')
    expect(noteOf('Story point 3')).toContain('it shows a Blue Line train carriage interior')
    expect(noteOf('Story point 3')).toContain('The other slides show the Blue Line station platform at dusk')
    // The cover (a real photo) is never planned, and never told a plan.
    expect((optionsOf(coverCalls()[0]) as WithNote).closingNote ?? '').not.toContain('THIS SLIDE\'S PICTURE')
    expect(slides[1].planned_picture).toBe('the Blue Line station platform at dusk')
    expect(slides[2].planned_picture).toBe('a Blue Line train carriage interior')
    expect(completed.renderMetadata.picture_plan).toEqual({
      status: 'planned', asked: [2, 3], ms: 900,
      subjects: { 2: 'the Blue Line station platform at dusk', 3: 'a Blue Line train carriage interior' },
    })
  })

  it('a real photo\'s description is what the plan steers clear of (the painter is told only the planned subjects)', async () => {
    setup({ second: 'artwork', noAsk: true, coverRationale: 'A photo of the Blue Line train at Mirdif station.' })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: new Map([[2, 'the Blue Line control room']]) })
    await render({ deckAnchor: true })
    expect((planMocks.plan.mock.calls[0][0] as { plan: number[]; shown: unknown[] })).toMatchObject({
      plan: [2], shown: [{ position: 1, shows: 'A photo of the Blue Line train at Mirdif station.' }],
    })
    expect(noteOf('Built for riders')).toContain('it shows the Blue Line control room')
    expect(noteOf('Built for riders')).not.toContain('Mirdif station')
  })

  it('an operator\'s own photo carries stock words, not what it shows: it is never listed as shown', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1, coverRationale: 'The operator asked for this photo on slide 1.', coverOperatorPhoto: true })
    await render({ deckAnchor: true })
    expect((planMocks.plan.mock.calls[0][0] as { shown: unknown[] }).shown).toEqual([])
  })

  it('one slide to plan and no real photo described: nothing to keep apart, no plan', async () => {
    setup({ second: 'artwork', noAsk: true })
    const { completed } = await render({ deckAnchor: true })
    expect(planMocks.plan).not.toHaveBeenCalled()
    expect(completed.renderMetadata).not.toHaveProperty('picture_plan')
    expect(noteOf('Built for riders')).not.toContain('THIS SLIDE\'S PICTURE')
  })

  it('a failed plan paints as before, and the record says why', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'failed', bySlide: new Map(), ms: 12000, error: 'timeout' })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(noteOf('Built for riders')).not.toContain('THIS SLIDE\'S PICTURE')
    expect(slides[1]).not.toHaveProperty('planned_picture')
    expect(completed.renderMetadata.picture_plan).toEqual({ status: 'failed', asked: [2, 3], ms: 12000, error: 'timeout' })
  })

  it('production 24bfed09, 9ddacf12, 2fbc1a4b — an illustrations-only deck is planned too, as drawn slides, keeping its own people rules', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned })
    const { slides } = await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ plan: [2, 3] })
    expect(noteOf('Story point 3')).toContain('it shows a Blue Line train carriage interior')
    expect(noteOf('Story point 3')).toContain('No recognisable person and no invented writing')
    expect(slides[2].planned_picture).toBe('a Blue Line train carriage interior')
  })

  it('production c231cce6, a74899aa — a closing slide with no style reference of its own is planned (it copied the cover); one painted from the set\'s Ending keeps the Ending\'s picture', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 2, lastIsEndCard: true, styleUrls: [] })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: new Map([[4, 'a coiled platform rope']]) })
    await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ plan: [2, 3, 4], closing: [4] })
    expect(noteOf('Story point 4')).toContain('it shows a coiled platform rope')
    planMocks.plan.mockClear()
    setup({ second: 'artwork', noAsk: true, moreArtwork: 2, lastIsEndCard: true })
    await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ plan: [2, 3] })
    expect(planMocks.plan.mock.calls[0][0]).not.toHaveProperty('closing')
  })

  it('a story picture made before the paint is named as already made', async () => {
    setup({ second: 'story', noAsk: true, illustrationsOnly: true, moreArtwork: 2 })
    await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ plan: [3, 4], made: [2] })
  })

  it('review — a story picture and one closing slide are enough to plan: the closing slide is kept apart from it', async () => {
    setup({ second: 'story', noAsk: true, illustrationsOnly: true, moreArtwork: 1, lastIsEndCard: true, styleUrls: [] })
    await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0]?.[0]).toMatchObject({ plan: [3], made: [2], closing: [3] })
  })

  it('review — a drawn slide under a named person\'s figure ban is told no people with its planned subject; its neighbour keeps its own rule', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true, moreArtwork: 1, secondFigureBan: true })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned })
    await render({ deckAnchor: true })
    expect(noteOf('Built for riders')).toContain('No people and no invented writing')
    const call = mocks.generate.mock.calls.find((entry) => promptOf(entry).includes('Built for riders'))!
    expect(promptOf(call)).toContain('not the other things those words name. No people.')
    expect(noteOf('Story point 3')).toContain('No recognisable person and no invented writing')
  })

  it('review — the plan is waited for out of spare time only: a hanging plan never takes a slide\'s paint time, and one that has landed is used with none to spare', async () => {
    for (const illustrationsOnly of [true, false]) {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1, ...(illustrationsOnly ? { illustrationsOnly: true as const } : {}) })
      planMocks.plan.mockImplementation(() => new Promise(() => {}))
      const startedAt = Date.now()
      const { slides } = await render({ deckAnchor: false, deadlineAt: Date.now() + 60_000 + 33_000 })
      expect(Date.now() - startedAt).toBeLessThan(4_000)
      expect(slides.every((slide) => slide.model !== 'html')).toBe(true)
    }
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned })
    const { slides } = await render({ deckAnchor: false, deadlineAt: Date.now() + 60_000 + 33_000 })
    expect(slides[2].planned_picture).toBe('a Blue Line train carriage interior')
  })

  it('review — the planner is told the publishing brand, and which slides ban people', async () => {
    setup({ second: 'artwork', noAsk: true, illustrationsOnly: true, moreArtwork: 1, secondFigureBan: true })
    await render({ deckAnchor: true })
    expect(planMocks.plan.mock.calls[0][0]).toMatchObject({ brand: 'A47', figureBan: [2] })
  })

  it('the planned subject leads the slide\'s picture rule too, so its words no longer ask for the thing they name', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned })
    await render({ deckAnchor: true })
    const call = mocks.generate.mock.calls.find((entry) => promptOf(entry).includes('Story point 3'))!
    expect(promptOf(call)).toContain('picture shows a Blue Line train carriage interior, chosen for its words')
    expect(promptOf(call)).not.toContain('Picture the real product, vehicle')
  })

  it('a repeat repaint is told its repeat brief, never the plan that repeated', async () => {
    setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
    planMocks.plan.mockResolvedValue({ status: 'planned', bySlide: planned })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [2, 3], subject: 'a train' }], unrelated: [], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    await render({ deckAnchor: true })
    const story3 = mocks.generate.mock.calls.filter((call) => promptOf(call).includes('Story point 3'))
    expect(story3).toHaveLength(2)
    expect((optionsOf(story3[0]) as WithNote).closingNote).toContain('THIS SLIDE\'S PICTURE')
    expect((optionsOf(story3[1]) as WithNote).closingNote).toContain('LAST WORD ON THIS SLIDE\'S PICTURE')
    expect((optionsOf(story3[1]) as WithNote).closingNote).not.toContain('THIS SLIDE\'S PICTURE: where STYLE')
  })
})

describe('staging 29 Sep (item 16) — no two slides show the cover\'s picture subject', () => {
  const secondCall = () => mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
  const secondCalls = () => mocks.generate.mock.calls.filter((call) => promptOf(call).includes('Built for riders'))

  it('an artwork slide under the anchor is told its own subject and the cover\'s; no repeat, no repaint', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.describe.mockResolvedValue({ summary: '', palette: [], typography: '', composition: '', treatment: '', excludedSubjects: ['a factory building'] })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    const { completed, slides } = await render({ deckAnchor: true })
    const prompt = promptOf(secondCall())
    expect(prompt).toContain('PICTURE SUBJECT — THIS SLIDE\'S OWN:')
    expect(prompt).toContain('This slide\'s picture shows what THIS slide\'s copy is about: Built for riders — Body copy for slide 2.')
    expect(prompt).toContain('The cover\'s picture shows a factory building (the cover is about "Blue Line opens").')
    expect(prompt).not.toContain('REPEATED PICTURE')
    expect(mocks.describe).toHaveBeenCalledTimes(1)
    // ENG-1501 — ONE check of every shipped slide against every other, the cover's included.
    expect(mocks.repeats).toHaveBeenCalledTimes(1)
    expect((mocks.repeats.mock.calls[0][0] as Array<{ position: number }>).map((slide) => slide.position)).toEqual([1, 2])
    expect(secondCalls()).toHaveLength(1)
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(slides[1].picture_subject).toMatchObject({ cover_subjects: ['a factory building'], style_picture: true })
    expect(completed.renderMetadata.picture_repeats).toEqual({ first: { status: 'checked', repeats: [] } })
    // The cover itself is never told of its own subject.
    expect(promptOf(coverCalls()[0])).not.toContain('PICTURE SUBJECT')
  })

  it('ENG-1501 — a slide repeating the cover\'s picture is repainted once, told what the cover shows, and ships when it no longer repeats', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    const { completed, slides, uploadedAt } = await render({ deckAnchor: true })
    const [firstPaint, repaint] = secondCalls()
    expect(promptOf(firstPaint)).not.toContain('REPEATED PICTURE')
    expect(promptOf(repaint)).toContain('- REPEATED PICTURE: slide 1 already shows factory building. This slide\'s picture shows something clearly different')
    expect(mocks.repeats).toHaveBeenCalledTimes(2)
    // The repaint ships under its own name; the first paint is left where it was.
    expect(uploadedAt('slide-2-repeat.png')).toBeDefined()
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-repeat.png')
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(slides[1].picture_subject).toMatchObject({ avoid: [{ positions: [1], subject: 'factory building' }] })
    expect(completed.renderMetadata.picture_repeats).toEqual({
      first: { status: 'checked', repeats: [{ positions: [1, 2], subject: 'factory building' }] },
      repainted: [{ position: 2, status: 'kept' }],
      final: { status: 'checked', repeats: [] },
    })
    // Only slide 2 was repainted: the cover keeps its picture.
    expect(coverCalls().filter((call) => !promptOf(call).includes('Built for riders'))).toHaveLength(1)
    expect(completed.qaSnapshot.reasonCodes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
  })

  it('ENG-1804 — cover words too close to what is behind them are flagged on the cover and the summary (a publish hold); a clean look flags nothing', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.coverReadable.mockResolvedValueOnce({ status: 'checked', looked: ['drives face', 'Blue Line', 'over the crowd'], hardToRead: ['drives face'], unmeasured: ['over the crowd'] })
    const { completed, slides, uploaded } = await render({ deckAnchor: true })
    // ENG-2036 — every painted slide is looked at, the cover first.
    expect(mocks.coverReadable).toHaveBeenCalledTimes(2)
    // The cover's shipped pixels are what is looked at.
    expect(Buffer.isBuffer(mocks.coverReadable.mock.calls[0][0])).toBe(true)
    expect(slides[0].reason_codes).toContain(COVER_WORDS_HARD_TO_READ_CODE)
    expect(slides[0].cover_readability).toEqual({ status: 'checked', hard_to_read: ['drives face'], unmeasured: ['over the crowd'], cleared: ['Blue Line'] })
    expect(slides[1].reason_codes).not.toContain(COVER_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].reason_codes).not.toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].readability).toEqual({ status: 'checked', hard_to_read: [] })
    expect(completed.qaSnapshot.reasonCodes).toContain(COVER_WORDS_HARD_TO_READ_CODE)

    // The cover's own shipped file is what was looked at.
    expect(mocks.coverReadable.mock.calls[0][0]).toEqual(uploaded(0))

    vi.clearAllMocks()
    setup({ second: 'artwork', noAsk: true })
    mocks.coverReadable.mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
    const unread = await render({ deckAnchor: true })
    // An unread look is no verdict: recorded, nothing flagged.
    expect(unread.slides[0].reason_codes).not.toContain(COVER_WORDS_HARD_TO_READ_CODE)
    expect(unread.slides[0].cover_readability).toEqual({ status: 'unavailable', reason: 'timeout' })
  })

  it('ENG-2036 — a slide whose words do not read is repainted once, told those words; the repaint ships when its own look clears it', async () => {
    mocks.coverReadable.mockReset()
    setup({ second: 'photo', noAsk: true })
    const hard = { status: 'checked' as const, looked: ['the airport district'], hardToRead: ['the airport district'], unmeasured: [] }
    mocks.coverReadable
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
      .mockResolvedValueOnce(hard)
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
    const { completed, slides, uploadedAt } = await render({ deckAnchor: true })
    expect(mocks.coverReadable).toHaveBeenCalledTimes(3)
    const [firstPaint, repaint] = secondCalls()
    expect((optionsOf(firstPaint) as { closingNote?: string }).closingNote ?? '').not.toContain('READABLE WORDS')
    expect((optionsOf(repaint) as { closingNote?: string }).closingNote).toContain('READABLE WORDS: on this slide\'s first paint, "the airport district" sat on a part of the picture')
    // The repaint ships under its own name, and its own pixels were looked at again.
    expect(uploadedAt('slide-2-legible.png')).toBeDefined()
    expect(mocks.coverReadable.mock.calls[2][0]).toEqual(uploadedAt('slide-2-legible.png'))
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-legible.png')
    expect(slides[1].reason_codes).not.toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].readability).toEqual({ status: 'checked', hard_to_read: [], repaint: { status: 'kept', words: ['the airport district'] } })
    expect(completed.qaSnapshot.reasonCodes).not.toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
  })

  it('ENG-2036 — a repaint whose words still do not read is undone: the first paint ships, flagged, and holds an unattended publish', async () => {
    mocks.coverReadable.mockReset()
    setup({ second: 'photo', noAsk: true })
    const hard = { status: 'checked' as const, looked: ['the airport district'], hardToRead: ['the airport district'], unmeasured: [] }
    mocks.coverReadable
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
      .mockResolvedValueOnce(hard)
      .mockResolvedValueOnce(hard)
    const { completed, slides, uploadedAt } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(2)
    expect(uploadedAt('slide-2-legible.png')).toBeDefined()
    // Back to the first paint, never overwritten.
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    expect(slides[1].reason_codes).toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].readability).toEqual({
      status: 'checked',
      hard_to_read: ['the airport district'],
      repaint: { status: 'not_kept', reason: 'still_hard_to_read', words: ['the airport district'], still: ['the airport district'] },
    })
    expect(completed.qaSnapshot.reasonCodes).toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    // The cover is never repainted for its words: flagged only (ENG-1804).
    expect(slides[0].reason_codes).not.toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
  })

  it('ENG-2036 — a slide look that cannot run is no verdict: no repaint, nothing flagged', async () => {
    mocks.coverReadable.mockReset()
    setup({ second: 'photo', noAsk: true })
    mocks.coverReadable
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
    const { slides } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(1)
    expect(slides[1].reason_codes).not.toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].readability).toEqual({ status: 'unavailable', reason: 'timeout' })
  })

  it('ENG-2036 (review) — a slide with a painted picture of its own is flagged, never repainted for its words (its new picture would go unchecked)', async () => {
    mocks.coverReadable.mockReset()
    setup({ second: 'artwork', noAsk: true })
    mocks.coverReadable
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
      .mockResolvedValueOnce({ status: 'checked', looked: ['Built for riders'], hardToRead: ['Built for riders'], unmeasured: [] })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(1)
    expect(mocks.coverReadable).toHaveBeenCalledTimes(2)
    expect(slides[1].reason_codes).toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
    expect(slides[1].readability).toEqual({ status: 'checked', hard_to_read: ['Built for riders'], repaint: { status: 'skipped', reason: 'painted_picture' } })
    expect(completed.qaSnapshot.reasonCodes).toContain(SLIDE_WORDS_HARD_TO_READ_CODE)
  })

  it('ENG-1501 — a repeat that survives its repaint is flagged on the slide and the summary, which holds an unattended publish', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    const still = { status: 'checked' as const, repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [{ position: 1, shows: 'factory building' }, { position: 2, shows: 'factory building' }] }
    mocks.repeats.mockResolvedValueOnce(still).mockResolvedValueOnce(still).mockResolvedValueOnce(still)
    const { completed, slides, uploadedAt } = await render({ deckAnchor: true })
    // ENG-1579 — the kept repaint still repeats: ONE more, told last what not to draw, under its own name. Never a third.
    expect(secondCalls()).toHaveLength(3)
    expect(mocks.repeats).toHaveBeenCalledTimes(3)
    const [, repaint, again] = secondCalls()
    expect((optionsOf(repaint) as { closingNote?: string }).closingNote).toContain('LAST WORD ON THIS SLIDE\'S PICTURE: other slides of this carousel already show factory building.')
    expect((optionsOf(again) as { closingNote?: string }).closingNote).toContain('Do not draw any of these')
    expect(uploadedAt('slide-2-repeat2.png')).toBeDefined()
    // ENG-1579 — shipped, but no fix: neither repaint is "kept" while the check still finds the repeat.
    expect(completed.renderMetadata.picture_repeats).toMatchObject({
      repainted: [{ position: 2, status: 'still_repeats', repeats: [1] }, { position: 2, status: 'still_repeats', repeats: [1], round: 2 }],
    })
    expect((completed.renderMetadata.picture_repeats as { repainted: Array<Record<string, unknown>> }).repainted[0]).not.toHaveProperty('new_repeat')
    expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(slides[1].picture_repeats).toEqual([{ positions: [1], subject: 'factory building' }])
    expect(completed.qaSnapshot.reasonCodes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect((completed.qaSnapshot as unknown as { safeSummary: string }).safeSummary).toContain('Slide 2 repeats the cover\'s picture subject')
  })

  it('ENG-1579 (review) — a round-2 check that cannot run is no all-clear: the round-1 repeat is still flagged', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    const still = { status: 'checked' as const, repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [] }
    mocks.repeats.mockResolvedValueOnce(still).mockResolvedValueOnce(still).mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(3)
    expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(completed.qaSnapshot.reasonCodes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(completed.renderMetadata.picture_repeats).toMatchObject({
      after_round_1: { status: 'checked' },
      final: { status: 'unavailable' },
      repainted: [{ position: 2, status: 'still_repeats' }, { position: 2, status: 'unverified', round: 2 }],
    })
  })

  it('ENG-1501 (C6) — a picture with nothing to do with its words is repainted once, told so; still off, it is a review note', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [{ position: 2, picture: 'a mountain path' }], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [{ position: 2, picture: 'a hill' }], pictures: [] })
    const { completed, slides } = await render({ deckAnchor: true })
    const [, repaint] = secondCalls()
    expect(promptOf(repaint)).toContain('- UNRELATED PICTURE: this slide\'s first picture showed a mountain path, which has nothing to do with its words.')
    expect(promptOf(repaint)).not.toContain('REPEATED PICTURE')
    expect(slides[1].reason_codes).toContain(ARTWORK_OFF_COPY_CODE)
    expect(slides[1].picture_off_copy).toEqual({ picture: 'a hill' })
    expect(completed.qaSnapshot.reasonCodes).toContain(ARTWORK_OFF_COPY_CODE)
    expect((completed.qaSnapshot as unknown as { safeSummary: string }).safeSummary).toContain('Slide 2 has a picture with nothing to do with its words')
    // Not a repeat: no repeat code, so no publish hold.
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
  })

  it('ENG-1501 review — no time for the repaint: the repeat the check found is flagged, never dropped', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats.mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [] })
    // 70 s above the route headroom: the slides paint, a repaint (75 s + the re-check) does not start.
    const { completed, slides } = await render({ deckAnchor: true, deadlineAt: Date.now() + 130_000 })
    expect(secondCalls()).toHaveLength(1)
    expect(mocks.repeats).toHaveBeenCalledTimes(1)
    expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 2, status: 'skipped' }] })
  })

  it('ENG-1501 review — a re-check that could not run keeps a kept repaint unflagged, and says so', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [] })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'repeat check unfinished (finish_reason=length)' })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(2)
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    // ENG-1579 (review) — shipped, but with no verdict: "unverified", never a clean "kept".
    expect(completed.renderMetadata.picture_repeats).toMatchObject({
      repainted: [{ position: 2, status: 'unverified' }],
      final: { status: 'unavailable' },
    })
  })

  describe('ENG-2241 — a redraw always has a subject to draw, with or without a painted cover', () => {
    type WithNote = PaintOptions & { closingNote?: string }
    const callsFor = (headline: string) => mocks.generate.mock.calls.filter((call) => promptOf(call).includes(headline))
    const noteOf = (call: unknown[]) => (optionsOf(call) as WithNote).closingNote ?? ''
    const found = (positions: number[], shows: Array<[number, string]>, instead: Array<{ position: number; subject: string }> = []) => ({
      status: 'checked' as const, repeats: positions.length ? [{ positions, subject: 'linen trousers' }] : [], unrelated: [],
      pictures: shows.map(([position, text]) => ({ position, shows: text })), instead,
    })
    const clean = found([], [])

    it('production 24bfed09 (two redraws told only "something clearly different" drew trousers again) — a slide the check gave no usable subject is planned: clear of the others, and of what it tried', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        .mockResolvedValueOnce(found([2, 3], [[1, 'a shirt'], [2, 'oat trousers'], [3, 'ink trousers']], [{ position: 3, subject: 'folded ink trousers' }]) as never)
        .mockResolvedValueOnce(clean as never)
      planMocks.plan.mockImplementation(async (asked: { tried?: unknown }) => (asked.tried
        ? { status: 'planned', bySlide: new Map([[3, 'a horn button close up']]) }
        : { status: 'skipped', bySlide: new Map() }))
      const { completed } = await render({ deckAnchor: true })
      const asked = planMocks.plan.mock.calls.at(-1)![0]
      expect(asked).toMatchObject({ plan: [3], tried: [{ position: 3, showed: 'ink trousers' }], shown: [{ position: 1, shows: 'a shirt' }, { position: 2, shows: 'oat trousers' }] })
      expect(noteOf(callsFor('Story point 3')[1])).toContain('Draw this instead: a horn button close up.')
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept', target: 'a horn button close up' }] })
    })

    it('a usable suggestion costs no planning call', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValueOnce(found([2, 3], [[2, 'oat trousers'], [3, 'ink trousers']], [{ position: 3, subject: 'a brass key' }]) as never).mockResolvedValueOnce(clean as never)
      await render({ deckAnchor: true })
      expect(planMocks.plan.mock.calls.some((call) => (call[0] as { tried?: unknown }).tried)).toBe(false)
      expect(noteOf(callsFor('Story point 3')[1])).toContain('Draw this instead: a brass key.')
    })

    it('a planner that is down leaves the redraw as it was: told what not to draw', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValueOnce(found([2, 3], [[2, 'oat trousers'], [3, 'ink trousers']]) as never).mockResolvedValueOnce(clean as never)
      planMocks.plan.mockImplementation(async (asked: { tried?: unknown }) => {
        if (asked.tried) throw new Error('down')
        return { status: 'skipped', bySlide: new Map() }
      })
      const { completed } = await render({ deckAnchor: true })
      expect(noteOf(callsFor('Story point 3')[1])).toContain('Draw one clearly different subject')
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept' }] })
    })

    it('production acf128d3 (skipped `not_anchored` after a template cover) — a deck with no painted cover is redrawn too, its subject said last', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValueOnce(found([2, 3], [[2, 'a stadium'], [3, 'the stadium entrance']], [{ position: 3, subject: 'a silver trophy' }]) as never).mockResolvedValueOnce(clean as never)
      const { completed, slides } = await render({ deckAnchor: false })
      const [first, redraw] = callsFor('Story point 3')
      expect(promptOf(first)).not.toContain('DECK ANCHOR')
      expect(noteOf(redraw)).toContain('LAST WORD ON THIS SLIDE\'S PICTURE (where STYLE shows a picture): other slides of this carousel already show linen trousers; a stadium.')
      expect(noteOf(redraw)).toContain('Draw this instead: a silver trophy.')
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept', target: 'a silver trophy' }] })
      expect(slides[2].reason_codes).not.toContain(ARTWORK_REPEATS_OTHER_SLIDE_CODE)
    })

    it('review (ENG-2231) — a slide showing a real person\'s likeness is never redrawn for its picture, anchored or not, and no subject is planned for it', async () => {
      for (const deckAnchor of [true, false]) {
        mocks.generate.mockClear()
        planMocks.plan.mockClear()
        setup({ second: 'artwork', noAsk: true, secondLikeness: ['Mattar Al Tayer'], moreArtwork: 1 })
        mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
        mocks.repeats.mockResolvedValueOnce(found([1, 2], [[1, 'a man'], [2, 'a man']]) as never)
        const { completed, slides } = await render({ deckAnchor })
        expect(secondCalls()).toHaveLength(1)
        expect(planMocks.plan.mock.calls.some((call) => (call[0] as { tried?: unknown; plan: number[] }).tried || (call[0] as { plan: number[] }).plan.includes(2))).toBe(false)
        expect(slides[1].reason_codes).toContain('ai_person_likeness')
        expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 2, status: 'skipped', reason: 'person_likeness' }] })
      }
    })

    it('review (ENG-2231) — repainted for its lettering, a likeness slide still keeps its picture: no repeat brief', async () => {
      setup({ second: 'artwork', noAsk: true, secondLikeness: ['Mattar Al Tayer'], moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValueOnce({ ...found([1, 2], [[1, 'a man'], [2, 'a man']]), typeMismatch: [{ position: 2 }] } as never).mockResolvedValueOnce(clean as never)
      await render({ deckAnchor: true })
      const [, repaint] = secondCalls()
      expect(noteOf(repaint)).toContain('TYPEFACE:')
      expect(noteOf(repaint)).not.toContain('LAST WORD ON THIS SLIDE')
      expect(promptOf(repaint)).not.toContain('REPEATED PICTURE')
      expect(planMocks.plan.mock.calls.some((call) => (call[0] as { tried?: unknown }).tried)).toBe(false)
    })

    it('review — a drawn slide under a named person\'s figure ban is never redrawn with people: the check\'s "hands" is dropped, the redraw says none', async () => {
      setup({ second: 'artwork', noAsk: true, illustrationsOnly: true, secondFigureBan: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValueOnce(found([1, 2], [[1, 'a tower'], [2, 'a tower']], [{ position: 2, subject: 'anonymous hands signing a letter' }]) as never).mockResolvedValueOnce(clean as never)
      planMocks.plan.mockImplementation(async (asked: { tried?: unknown }) => (asked.tried ? { status: 'planned', bySlide: new Map([[2, 'an empty boardroom table']]) } : { status: 'skipped', bySlide: new Map() }))
      await render({ deckAnchor: true })
      const [, redraw] = secondCalls()
      expect(noteOf(redraw)).toContain('Draw this instead: an empty boardroom table.')
      expect(noteOf(redraw)).toContain('No people in it.')
      expect(noteOf(redraw)).not.toContain('hands')
    })

    it('review — an unanchored redraw of a story picture keeps it as the look of its thing (an anchored one drops it, as before)', async () => {
      setup({ second: 'story', noAsk: true, illustrationsOnly: true })
      mocks.repeats.mockResolvedValueOnce(found([1, 2], [[1, 'the bottle'], [2, 'the bottle']], [{ position: 2, subject: 'a cap close up' }]) as never).mockResolvedValueOnce(clean as never)
      await render({ deckAnchor: false })
      const [, redraw] = secondCalls()
      expect(optionsOf(redraw).referenceLabels).toContain('content')
      expect(noteOf(redraw)).toContain('LAST WORD ON THIS SLIDE\'S PICTURE (where STYLE shows a picture):')
      expect(noteOf(redraw)).toContain('take only how the thing looks from it')
      // One instruction, not two: on the redraw CONTENT no longer "always wins"; on the first paint it does.
      const [first] = secondCalls()
      expect(promptOf(first)).toContain('CONTENT always wins')
      expect(promptOf(redraw)).not.toContain('CONTENT always wins')
      expect(promptOf(redraw)).not.toContain('CONTENT subject')
      expect(promptOf(redraw)).toContain('It is a reference ONLY for how its thing looks')
    })

    it('review — a sketch of a person the operator asked for is never redrawn as something else, anchored or not', async () => {
      for (const deckAnchor of [true, false]) {
        mocks.generate.mockClear()
        setup({ second: 'story', noAsk: true, illustrationsOnly: true, secondSketch: true })
        mocks.repeats.mockResolvedValueOnce(found([1, 2], [[1, 'a man'], [2, 'a man']], [{ position: 2, subject: 'a boardroom' }]) as never)
        const { completed, slides } = await render({ deckAnchor })
        expect(secondCalls()).toHaveLength(1)
        expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 2, status: 'skipped', reason: 'person_sketch' }] })
        expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
      }
    })

    it('review — planning a redraw\'s subject never takes the time the redraw needs', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.repeats.mockResolvedValueOnce(found([2, 3], [[2, 'oat trousers'], [3, 'ink trousers']]) as never).mockResolvedValueOnce(clean as never)
      const { completed } = await render({ deckAnchor: false, deadlineAt: Date.now() + 60_000 + 97_500 })
      expect(planMocks.plan.mock.calls.some((call) => (call[0] as { tried?: unknown }).tried)).toBe(false)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept' }] })
    })

    it('review — a deck never pays for more than seven redraws, both rounds together: repeats first, the rest skipped by name', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 8 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      const all = Array.from({ length: 10 }, (_, at) => at + 1)
      const everySlide = { ...found(all.filter((position) => position !== 2), []), unrelated: [{ position: 2, picture: 'a street' }] }
      mocks.repeats.mockResolvedValueOnce(everySlide as never).mockResolvedValueOnce(everySlide as never)
      const first = mocks.generate.mock.calls.length
      const { completed } = await render({ deckAnchor: true })
      expect(mocks.generate.mock.calls.length - first).toBe(10 + 7)
      const repainted = (completed.renderMetadata.picture_repeats as { repainted: Array<Record<string, unknown>> }).repainted
      expect(repainted.filter((entry) => entry.status !== 'skipped')).toHaveLength(7)
      // Eight repeats and one off-copy slide in round 1: the off-copy one goes first, then the last repeat.
      expect(repainted.filter((entry) => entry.reason === 'redraw_cap' && !entry.round).map((entry) => entry.position)).toEqual([2, 10])
      // Nothing left for a second round, so no second check is paid for either.
      expect(mocks.repeats).toHaveBeenCalledTimes(2)
    })

    it('production 606d785f, 2b796c0e — a redraw put back for a new problem gets its one more, told a new subject and what it tried', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        .mockResolvedValueOnce(found([2, 3], [[2, 'coins'], [3, 'coins']], [{ position: 3, subject: 'a brass key' }]) as never)
        .mockResolvedValueOnce(found([2, 3], [[2, 'coins'], [3, 'coins']]) as never)
        .mockResolvedValueOnce(clean as never)
      planMocks.plan.mockImplementation(async (asked: { tried?: unknown }) => (asked.tried ? { status: 'planned', bySlide: new Map([[3, 'a house model']]) } : { status: 'skipped', bySlide: new Map() }))
      // The round-1 redraw (the fourth paint whose words are read) brings a problem; the round-2 one does not.
      let checks = 0
      mocks.words.mockImplementation(async () => (++checks === 4 ? { status: 'unavailable', reason: 'ocr down' } : { status: 'match', cutAtEdge: [] }))
      const { completed, slides } = await render({ deckAnchor: true })
      expect(callsFor('Story point 3')).toHaveLength(3)
      expect(planMocks.plan.mock.calls.at(-1)![0]).toMatchObject({ plan: [3], tried: [{ position: 3, showed: 'coins' }, { position: 3, showed: 'a brass key' }] })
      expect(completed.renderMetadata.picture_repeats).toMatchObject({
        repainted: [
          { position: 3, status: 'not_kept', reason: 'new_problem', target: 'a brass key' },
          { position: 3, status: 'kept', target: 'a house model', round: 2 },
        ],
      })
      expect(slides[2].reason_codes).not.toContain(ARTWORK_REPEATS_OTHER_SLIDE_CODE)
    })
  })

  describe('ENG-2241 (production c231cce6, 75891d81) — two looks that disagree about the same two pictures are settled by a third', () => {
    const callsFor = (headline: string) => mocks.generate.mock.calls.filter((call) => promptOf(call).includes(headline))
    const look = (groups: number[][]) => ({ status: 'checked' as const, repeats: groups.map((positions) => ({ positions, subject: 'the bottle' })), unrelated: [], pictures: [] })
    const deckOf4 = () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    }

    it('a pair nobody redrew, cleared by the look before, is flagged only when the third look agrees: the redrawn slide alone is repainted again', async () => {
      deckOf4()
      mocks.repeats
        .mockResolvedValueOnce(look([[1, 4]]) as never) // slides 2 and 3 are clean
        .mockResolvedValueOnce(look([[1, 2, 3, 4]]) as never) // after slide 4's redraw: every slide is "the bottle"
        .mockResolvedValueOnce(look([]) as never)
      planMocks.settle.mockResolvedValueOnce({ status: 'checked', same: [] })
      const { completed, slides } = await render({ deckAnchor: true })
      // Only the pairs of unchanged slides are asked about: slide 4 was redrawn, so this look is its first.
      expect(planMocks.settle).toHaveBeenCalledTimes(1)
      expect(planMocks.settle.mock.calls[0][1]).toEqual([[1, 2], [1, 3], [2, 3]])
      expect(callsFor('Built for riders')).toHaveLength(1)
      expect(callsFor('Story point 3')).toHaveLength(1)
      expect(callsFor('Story point 4')).toHaveLength(3)
      expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({
        after_round_1: { disputed: { dismissed: [[1, 2], [1, 3], [2, 3]], upheld: [] } },
      })
    })

    it('upheld by the third look, or with no third look to be had, the flag stands', async () => {
      for (const verdict of [{ status: 'checked', same: [[1, 2]] }, { status: 'unavailable', reason: 'timeout' }]) {
        mocks.generate.mockClear()
        deckOf4()
        mocks.repeats
          .mockResolvedValueOnce(look([[1, 4]]) as never)
          .mockResolvedValueOnce(look([[1, 2]]) as never)
          .mockResolvedValueOnce(look([[1, 2]]) as never)
        planMocks.settle.mockResolvedValueOnce(verdict)
        const { slides } = await render({ deckAnchor: true })
        expect(callsFor('Built for riders')).toHaveLength(2)
        expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
      }
    })

    it('review — a pair an EARLIER look flagged is never disputed, even when the look between left it out: the flag stands', async () => {
      deckOf4()
      mocks.repeats
        .mockResolvedValueOnce(look([[2, 3], [1, 4]]) as never)
        .mockResolvedValueOnce(look([[1, 4]]) as never)
        .mockResolvedValueOnce(look([[2, 3], [1, 4]]) as never)
      // Slide 3 was redrawn after look 1, so look 1 saw other pixels: [2, 3] on look 3 is judged against look 2 alone.
      planMocks.settle.mockResolvedValue({ status: 'checked', same: [] })
      await render({ deckAnchor: true })
      expect(planMocks.settle.mock.calls.flatMap((call) => call[1] as number[][])).toEqual([[2, 3]])
      // The same pair unchanged throughout (a likeness slide is never redrawn): look 1's flag is a second vote.
      planMocks.settle.mockClear()
      mocks.generate.mockClear()
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2, secondLikeness: ['Mattar Al Tayer'] })
      mocks.repeats
        .mockResolvedValueOnce(look([[1, 2], [1, 4]]) as never)
        .mockResolvedValueOnce(look([[1, 4]]) as never)
        .mockResolvedValueOnce(look([[1, 2], [1, 4]]) as never)
      const { slides } = await render({ deckAnchor: true })
      expect(planMocks.settle).not.toHaveBeenCalled()
      expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    })

    it('review — the third look never takes the time round 2 needs: with too little left the flag stands; with enough it runs', async () => {
      for (const [spareMs, asked] of [[105_000, 0], [150_000, 1]] as const) {
        planMocks.settle.mockClear()
        mocks.generate.mockClear()
        deckOf4()
        mocks.repeats
          .mockResolvedValueOnce(look([[1, 4]]) as never)
          .mockResolvedValueOnce(look([[1, 2]]) as never)
          .mockResolvedValue(look([]) as never)
        planMocks.settle.mockResolvedValue({ status: 'checked', same: [] })
        await render({ deckAnchor: false, deadlineAt: Date.now() + 60_000 + spareMs })
        expect(planMocks.settle).toHaveBeenCalledTimes(asked)
      }
      mocks.repeats.mockReset()
      mocks.repeats.mockResolvedValue({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    })

    it('a pair flagged by every look, or with a redrawn slide in it, is never asked about: today\'s hold', async () => {
      deckOf4()
      mocks.repeats.mockResolvedValueOnce(look([[1, 4]]) as never).mockResolvedValueOnce(look([[1, 4]]) as never).mockResolvedValueOnce(look([[1, 4]]) as never)
      const { slides } = await render({ deckAnchor: true })
      expect(planMocks.settle).not.toHaveBeenCalled()
      expect(slides[3].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    })
  })

  it('ENG-1501 review — a repaint whose words fail their check is not kept: the first paint ships, flagged as a repeat', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats.mockResolvedValue({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'factory building' }], unrelated: [], pictures: [] })
    // Every word check after the first paints is unreadable: the repaint brings a problem the first paint had not.
    let checks = 0
    mocks.words.mockImplementation(async () => (++checks <= 2 ? { status: 'match', cutAtEdge: [] } : { status: 'unavailable', reason: 'ocr down' }))
    const { completed, slides } = await render({ deckAnchor: true })
    mocks.repeats.mockReset()
    mocks.repeats.mockResolvedValue({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    expect(secondCalls().length).toBeGreaterThanOrEqual(2)
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    expect(slides[1].reason_codes).not.toContain('word_check_unavailable')
    expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    // ENG-2241 — put back, it gets its one more; put back again, never a third.
    expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 2, status: 'not_kept', reason: 'new_problem' }, { position: 2, status: 'not_kept', reason: 'new_problem', round: 2 }] })
  })

  it('ENG-1501 (staging, 21 Oct) — a generated story picture repeating the cover is dropped on its repaint: the slide paints its own, told what not to repeat', async () => {
    setup({ second: 'story', noAsk: true, illustrationsOnly: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'same woman at desk' }], unrelated: [], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    const { completed, slides } = await render({ deckAnchor: true })
    const [firstPaint, repaint] = secondCalls()
    expect(optionsOf(firstPaint).referenceLabels).toContain('content')
    expect(promptOf(firstPaint)).not.toContain('PICTURE SUBJECT')
    expect(optionsOf(repaint).referenceLabels).not.toContain('content')
    expect(promptOf(repaint)).toContain('- REPEATED PICTURE: slide 1 already shows same woman at desk.')
    expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 2, status: 'kept' }] })
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
  })

  it('ENG-1501 — the REAL photo in a repeat keeps its picture: never repainted, never flagged, even when called off its words', async () => {
    setup({ noAsk: true })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'a train' }], unrelated: [{ position: 1, picture: 'a train' }], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'a train' }], unrelated: [{ position: 1, picture: 'a train' }], pictures: [] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'a train' }], unrelated: [{ position: 1, picture: 'a train' }], pictures: [] })
    const { slides } = await render({ deckAnchor: true })
    // The cover (a real photo in its window) is painted once; the painted slide 2 is the one repainted
    // (twice: ENG-1579's one more for a kept repaint that still repeats).
    expect(coverCalls().filter((call) => !promptOf(call).includes('Built for riders'))).toHaveLength(1)
    expect(secondCalls()).toHaveLength(3)
    expect(slides[0].reason_codes).not.toContain(ARTWORK_OFF_COPY_CODE)
    expect(slides[0].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(slides[1].reason_codes).toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
  })

  it('ENG-1501 (staging, 21 Oct: both repaints landed on the same coin jar) — a repaint is told what every other slide shows', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats
      .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 2], subject: 'a train' }], unrelated: [], pictures: [{ position: 1, shows: 'a train at a platform' }, { position: 2, shows: 'a train at a platform' }] })
      .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
    const { completed, slides } = await render({ deckAnchor: true })
    const [, repaint] = secondCalls()
    expect(promptOf(repaint)).toContain('- THE OTHER SLIDES ALREADY SHOW: slide 1, a train at a platform. This slide\'s picture is none of those.')
    expect(slides[1].picture_subject).not.toHaveProperty('other_pictures')
    expect(completed.renderMetadata.picture_repeats).toMatchObject({ first: { pictures: [{ position: 1, shows: 'a train at a platform' }, { position: 2, shows: 'a train at a platform' }] } })
  })

  describe('ENG-1579 (production 6ef34692, 23 Oct) — repaints side by side land on different subjects, and a repaint that repeats is no fix', () => {
    const callsFor = (headline: string) => mocks.generate.mock.calls.filter((call) => promptOf(call).includes(headline))
    const noteOf = (call: unknown[]) => (optionsOf(call) as { closingNote?: string }).closingNote ?? ''
    const coins = (positions: number[]) => positions.map((position) => ({ position, shows: 'stacks of gold coins on a desk' }))

    it('each repaint of a round gets its own target, told the other slides\' subjects and the other repaints\' targets as do-not-draw', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        .mockResolvedValueOnce({
          status: 'checked',
          repeats: [{ positions: [1, 2, 3, 4], subject: 'stacks of gold coins' }],
          unrelated: [],
          pictures: coins([1, 2, 3, 4]),
          // Slide 4's suggestion is slide 3's thing again: it is dropped, never handed to two repaints.
          instead: [{ position: 2, subject: 'a brass gavel' }, { position: 3, subject: 'a sukuk certificate' }, { position: 4, subject: 'a certificate in a frame' }],
        } as never)
        .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
      const { completed, slides } = await render({ deckAnchor: true })
      // The check is asked for a THING for a photographic slide (ENG-1358).
      expect(mocks.repeats.mock.calls[0][1]).toMatchObject({ thingsOnly: true })
      const [, repaint2] = callsFor('Built for riders')
      const [, repaint3] = callsFor('Story point 3')
      const [, repaint4] = callsFor('Story point 4')
      // (a) the other slides' subjects and the sibling repaints' targets, as do-not-draw, said last.
      expect(noteOf(repaint2)).toContain('other slides of this carousel already show stacks of gold coins; stacks of gold coins on a desk.')
      expect(noteOf(repaint2)).toContain('Other slides being repainted now will show a sukuk certificate.')
      expect(noteOf(repaint2)).toContain('Draw this instead: a brass gavel.')
      expect(noteOf(repaint3)).toContain('Other slides being repainted now will show a brass gavel.')
      expect(noteOf(repaint3)).toContain('Draw this instead: a sukuk certificate.')
      // (b) no two repaints of the round share a target: slide 4's clashing one is dropped.
      expect(noteOf(repaint4)).toContain('Other slides being repainted now will show a brass gavel; a sukuk certificate.')
      expect(noteOf(repaint4)).not.toContain('Draw this instead')
      expect(noteOf(repaint4)).toContain('Draw one clearly different subject that fits this slide\'s own words.')
      expect(promptOf(repaint2)).toContain('- DRAW THIS INSTEAD: a brass gavel.')
      expect(promptOf(repaint2)).toContain('- OTHER SLIDES BEING REPAINTED NOW WILL SHOW: a sukuk certificate.')
      expect(slides[1].picture_subject).toMatchObject({ target: 'a brass gavel', sibling_targets: ['a sukuk certificate'] })
      expect(completed.renderMetadata.picture_repeats).toMatchObject({
        repainted: [
          { position: 2, status: 'kept', target: 'a brass gavel' },
          { position: 3, status: 'kept', target: 'a sukuk certificate' },
          { position: 4, status: 'kept' },
        ],
      })
    })

    it('a repaint that lands on an untouched slide\'s subject is not "kept": it is the one flagged and repainted again, the untouched slide keeps its picture', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      const papers = { status: 'checked' as const, repeats: [{ positions: [3, 4], subject: 'stacks of papers' }], unrelated: [], pictures: [{ position: 1, shows: 'a train' }, { position: 2, shows: 'a ticket gate' }, { position: 3, shows: 'stacks of papers' }, { position: 4, shows: 'stacks of papers' }] }
      mocks.repeats
        // Slide 4 repeats the cover's train; slide 3 is clean and never repainted.
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 4], subject: 'a train' }], unrelated: [], pictures: [{ position: 1, shows: 'a train' }, { position: 2, shows: 'a ticket gate' }, { position: 3, shows: 'stacks of papers' }, { position: 4, shows: 'a train' }] })
        // Its repaint drew slide 3's papers: a NEW repeat it made.
        .mockResolvedValueOnce(papers)
        .mockResolvedValueOnce({ status: 'checked', repeats: [], unrelated: [], pictures: [] })
      const { completed, slides } = await render({ deckAnchor: true })
      // Slide 3 (untouched) is the keeper: never repainted, never flagged. Slide 4 gets its one retry.
      expect(callsFor('Story point 3')).toHaveLength(1)
      expect(callsFor('Story point 4')).toHaveLength(3)
      expect(slides[2].reason_codes).not.toContain(ARTWORK_REPEATS_OTHER_SLIDE_CODE)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({
        repainted: [
          { position: 4, status: 'still_repeats', repeats: [3], new_repeat: true },
          { position: 4, status: 'kept', round: 2 },
        ],
      })
    })

    it('a repaint still repeating when no round is left ships flagged, recorded as still repeating — never as a clean "kept"', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      const still = { status: 'checked' as const, repeats: [{ positions: [2, 3], subject: 'documents' }], unrelated: [], pictures: [{ position: 2, shows: 'documents' }, { position: 3, shows: 'documents' }] }
      mocks.repeats
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [2, 3], subject: 'coins' }], unrelated: [], pictures: [{ position: 2, shows: 'coins' }, { position: 3, shows: 'coins' }] })
        .mockResolvedValueOnce(still)
        .mockResolvedValueOnce(still)
      const { completed, slides } = await render({ deckAnchor: true })
      // Two repaints of slide 3 at most: no third, no extra check.
      expect(callsFor('Story point 3')).toHaveLength(3)
      expect(mocks.repeats).toHaveBeenCalledTimes(3)
      const repainted = (completed.renderMetadata.picture_repeats as { repainted: Array<Record<string, unknown>> }).repainted
      expect(repainted.some((entry) => entry.status === 'kept')).toBe(false)
      expect(repainted).toEqual([
        { position: 3, status: 'still_repeats', repeats: [2] },
        { position: 3, status: 'still_repeats', repeats: [2], round: 2 },
      ])
      expect(slides[2].reason_codes).toContain(ARTWORK_REPEATS_OTHER_SLIDE_CODE)
      expect(completed.qaSnapshot.reasonCodes).toContain(ARTWORK_REPEATS_OTHER_SLIDE_CODE)
    })
  })

  describe('ENG-1822 (Aurum 47 IPOs a5845cc6, 2 Nov) — a newly flagged repeat gets its repaint; a slide in another typeface is repainted to the cover\'s', () => {
    const callsFor = (headline: string) => mocks.generate.mock.calls.filter((call) => promptOf(call).includes(headline))
    const noteOf = (call: unknown[]) => (optionsOf(call) as { closingNote?: string }).closingNote ?? ''
    const clean = { status: 'checked' as const, repeats: [], unrelated: [], pictures: [] }

    it('a slide first flagged by the check AFTER round 1 (never repainted) takes round 2 as its one repaint, and ships clean', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        // Round 1: slides 2 and 3 share coins; slide 3 is repainted.
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [2, 3], subject: 'coins' }], unrelated: [], pictures: [{ position: 2, shows: 'coins' }, { position: 3, shows: 'coins' }] })
        // After round 1: slide 4 — never repainted — now found repeating the cover's rising chart.
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [1, 4], subject: 'ascending columns' }], unrelated: [], pictures: [{ position: 1, shows: 'ascending columns' }, { position: 4, shows: 'ascending columns' }] })
        .mockResolvedValueOnce(clean)
      const { completed, slides } = await render({ deckAnchor: true })
      expect(callsFor('Story point 4')).toHaveLength(2)
      expect(slides[3].reason_codes ?? []).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({
        repainted: [
          { position: 3, status: 'kept' },
          { position: 4, status: 'kept', round: 2 },
        ],
      })
    })

    it('the deck check reads the lettering too; a slide in another typeface family is repainted, told the anchor\'s typeface wins; its picture is untouched', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        .mockResolvedValueOnce({ ...clean, typeMismatch: [{ position: 3, note: 'condensed serif body against the cover\'s sans' }] } as never)
        .mockResolvedValueOnce(clean)
      const { completed, slides } = await render({ deckAnchor: true })
      expect(mocks.repeats.mock.calls[0][1]).toMatchObject({ typeCheck: true })
      const [, repaint3] = callsFor('Story point 3')
      expect(noteOf(repaint3)).toContain("TYPEFACE: this slide's first paint set its words in a different typeface family from the DECK ANCHOR (the check read: condensed serif body against the cover's sans)")
      // Repainted for its lettering only: no picture-subject rule is added.
      expect(noteOf(repaint3)).not.toContain('Draw this instead')
      expect(slides[2].reason_codes ?? []).not.toContain(TYPEFACE_DIFFERS_FROM_COVER_CODE)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ first: { type_mismatch: [{ position: 3 }] }, repainted: [{ position: 3, status: 'kept' }] })
    })

    it('ENG-2376 — a repaint for lettering alone that puts the logo on words is undone, with no second repaint', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1, logo: true })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.logoOverWords.mockImplementation(() => callsFor('Story point 3').length > 1)
      const still = { ...clean, typeMismatch: [{ position: 3 }] }
      mocks.repeats.mockResolvedValueOnce(still as never).mockResolvedValueOnce(still as never)
      const { completed, slides } = await render({ deckAnchor: true })
      expect(callsFor('Story point 3')).toHaveLength(2)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'not_kept', reason: 'logo_over_words' }] })
      expect(slides[2].reason_codes).toContain(TYPEFACE_DIFFERS_FROM_COVER_CODE)
      expect(completed.qaSnapshot.reasonCodes).not.toContain('logo_over_words')
    })

    it('ENG-2376 — a repeated picture holds the post already: its repaint is kept with the logo flagged, and takes no second one for it', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 2, logo: true })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.logoOverWords.mockImplementation(() => callsFor('Story point 3').length > 1)
      mocks.repeats
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [2, 3], subject: 'coins' }], unrelated: [], pictures: [{ position: 2, shows: 'coins' }, { position: 3, shows: 'coins' }] })
        .mockResolvedValueOnce(clean)
      const { completed } = await render({ deckAnchor: true })
      expect(callsFor('Story point 3')).toHaveLength(2)
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept' }] })
      expect(completed.qaSnapshot.reasonCodes).toContain('logo_over_words')
    })

    it('still in another typeface after its repaints: ships with a review note, never a third repaint', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      const still = { ...clean, typeMismatch: [{ position: 3 }] }
      mocks.repeats.mockResolvedValueOnce(still as never).mockResolvedValueOnce(still as never).mockResolvedValueOnce(still as never)
      const { completed, slides } = await render({ deckAnchor: true })
      expect(callsFor('Story point 3')).toHaveLength(3)
      expect(mocks.repeats).toHaveBeenCalledTimes(3)
      expect(slides[2].reason_codes).toContain(TYPEFACE_DIFFERS_FROM_COVER_CODE)
      expect(completed.qaSnapshot.reasonCodes).toContain(TYPEFACE_DIFFERS_FROM_COVER_CODE)
    })

    it('review — a deck whose inner slides show no picture still has its lettering checked and repaired', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'none' })
      mocks.repeats
        .mockResolvedValueOnce({ ...clean, typeMismatch: [{ position: 3 }] } as never)
        .mockResolvedValueOnce(clean)
      const { completed } = await render({ deckAnchor: true })
      expect(callsFor('Story point 3')).toHaveLength(2)
      expect(noteOf(callsFor('Story point 3')[1])).toContain('TYPEFACE:')
      expect(completed.renderMetadata.picture_repeats).toMatchObject({ repainted: [{ position: 3, status: 'kept' }] })
    })

    it('review — a slide painted without the deck anchor is never repainted to match "the DECK ANCHOR" it was never shown', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats.mockResolvedValue({ ...clean, typeMismatch: [{ position: 3 }] } as never)
      const { slides } = await render({ deckAnchor: false })
      expect(callsFor('Story point 3')).toHaveLength(1)
      expect(slides[2].reason_codes ?? []).not.toContain(TYPEFACE_DIFFERS_FROM_COVER_CODE)
    })

    it('review — round 2 repaints a slide for its lettering alone after round 1 repainted its picture: told what it shows now, not round 1\'s rules', async () => {
      setup({ second: 'artwork', noAsk: true, moreArtwork: 1 })
      mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
      mocks.repeats
        .mockResolvedValueOnce({ status: 'checked', repeats: [{ positions: [2, 3], subject: 'coins' }], unrelated: [], pictures: [{ position: 2, shows: 'coins' }, { position: 3, shows: 'coins' }] })
        .mockResolvedValueOnce({ ...clean, pictures: [{ position: 2, shows: 'coins' }, { position: 3, shows: 'a ship at a port' }], typeMismatch: [{ position: 3 }] } as never)
        .mockResolvedValueOnce(clean)
      await render({ deckAnchor: true })
      const calls = callsFor('Story point 3')
      expect(calls).toHaveLength(3)
      expect(noteOf(calls[1])).toContain('already show coins')
      expect(noteOf(calls[2])).toContain('TYPEFACE:')
      expect(noteOf(calls[2])).toContain('Draw this instead: a ship at a port')
      expect(noteOf(calls[2])).not.toContain('already show coins')
    })
  })

  it('ENG-1501 — a repeat check that breaks never fails the render: the slides ship as painted, and the record says why', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats.mockRejectedValueOnce(new Error('boom'))
    const { completed, slides } = await render({ deckAnchor: true })
    expect((completed as unknown as { status: string }).status).toBe('needs_review')
    expect(slides).toHaveLength(2)
    expect(completed.renderMetadata.picture_repeats).toEqual({ error: 'boom' })
  })

  it('ENG-1501 — a check that could not run is no verdict: nothing repainted, nothing flagged', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    mocks.repeats.mockResolvedValueOnce({ status: 'unavailable', reason: 'repeat check unfinished (finish_reason=length)' })
    const { completed, slides } = await render({ deckAnchor: true })
    expect(secondCalls()).toHaveLength(1)
    expect(slides[1].reason_codes).not.toContain(ARTWORK_REPEATS_COVER_SUBJECT_CODE)
    expect(completed.renderMetadata.picture_repeats).toEqual({ first: { status: 'unavailable', reason: 'repeat check unfinished (finish_reason=length)' } })
  })

  type WithNote = PaintOptions & { closingNote?: string }

  it('review round 3 — a slide whose STYLE shows no picture is told to paint none, has the last word that it has none, and is never compared with the cover', async () => {
    for (const second of [undefined, 'artwork' as const]) {
      vi.clearAllMocks()
      mocks.generate.mockImplementation(async (options: PaintOptions) => ({ bytes: options.prompt(options.model).includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(options.prompt(options.model))) : plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
      mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
      mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
      mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
      mocks.recognize.mockResolvedValue({ data: { blocks: null } })
      mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
      mocks.download.mockImplementation(async (url: string) => (url === LOGO_URL ? { base64: LOGO.toString('base64'), mime: 'image/png' } : null))
      setup({ noAsk: true, ...(second ? { second } : {}) })
      mocks.probeAt.mockResolvedValue({ status: 'none' })
      const { slides } = await render({ deckAnchor: true })
      expect(promptOf(secondCall())).toContain('This slide\'s STYLE reference shows no picture, so this slide has none')
      // Fix 6 — the last word agrees: no picture, never "this slide's picture is artwork".
      expect((optionsOf(secondCall()) as WithNote).closingNote).toBe(NO_PICTURE_CLOSING_NOTE)
      expect((optionsOf(secondCall()) as WithNote).closingNote).not.toContain('ARTWORK')
      // Fix 12 — no picture to compare. ENG-1822: the one deck check still runs, for the lettering.
      expect(mocks.repeats).toHaveBeenCalledTimes(1)
      expect(mocks.repeats.mock.calls[0][1]).toMatchObject({ typeCheck: true })
      expect(slides[1].picture_subject).toMatchObject({ style_picture: false })
    }
  })

  // ENG-2307 — this test waits out the real probe timeouts on purpose (about 18 s alone), so it gets its own limit.
  it('review round 3 — a probe that is unavailable, or too late, asserts no picture: the subject rule is conditional', async () => {
    const conditional = 'If this slide\'s STYLE reference shows a picture, this slide\'s picture shows what THIS slide\'s copy is about: Built for riders'
    // Unavailable (the default in this file).
    setup({ noAsk: true })
    await render({ deckAnchor: true })
    expect(promptOf(secondCall())).toContain(conditional)
    expect(promptOf(secondCall())).toContain('If STYLE shows no picture, this slide has none')
    expect(promptOf(secondCall())).not.toContain('- This slide\'s picture shows what THIS slide\'s copy is about')
    // A text-only reference whose probe answers after the prompt's short wait: still no picture asserted.
    vi.clearAllMocks()
    mocks.generate.mockImplementation(async (options: PaintOptions) => ({ bytes: options.prompt(options.model).includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(options.prompt(options.model))) : plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
    mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
    mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
    mocks.recognize.mockResolvedValue({ data: { blocks: null } })
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
    mocks.download.mockImplementation(async (url: string) => (url === LOGO_URL ? { base64: LOGO.toString('base64'), mime: 'image/png' } : null))
    setup({ noAsk: true })
    // Answers only once slide 2's prompt was built and painted (it waited its 2 s): never before, however
    // slow the machine (a fixed 5 s timer raced a loaded run's cover and lost).
    const answers: Array<() => void> = []
    mocks.probeAt.mockImplementation(() => new Promise((resolve) => { answers.push(() => resolve({ status: 'none' })) }))
    const paint = mocks.generate.getMockImplementation()!
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const painted = await paint(options)
      if (options.prompt(options.model).includes('Built for riders')) for (const answer of answers) answer()
      return painted
    })
    const { slides } = await render({ deckAnchor: true })
    expect(promptOf(secondCall())).toContain(conditional)
    expect(promptOf(secondCall())).not.toContain('- This slide\'s picture shows what THIS slide\'s copy is about')
    expect(slides[1].picture_subject).not.toHaveProperty('style_picture')
  }, 45_000)

  it('review round 3 — a slow cover description never holds slides 2..n: they paint within the prompt\'s short wait, the cover named by its copy', async () => {
    setup({ second: 'artwork', noAsk: true })
    mocks.probeAt.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.95, area: 0.5 })
    // The describer never answers. It is asked once the cover's anchor is up, just before slides 2..n go.
    let describedAt = 0
    mocks.describe.mockImplementation(() => { describedAt = Date.now(); return new Promise(() => {}) })
    const paint = mocks.generate.getMockImplementation()!
    const calledAt: number[] = []
    mocks.generate.mockImplementation(async (options: PaintOptions) => { calledAt.push(Date.now()); return paint(options) })
    await render({ deckAnchor: true })
    const calls = mocks.generate.mock.calls
    const second = calls.findIndex((call) => promptOf(call).includes('Built for riders'))
    expect(mocks.describe).toHaveBeenCalledTimes(1)
    // It waited 12 s for the description before; the prompt now waits at most 2 s (slack for a loaded machine).
    expect(calledAt[second] - describedAt).toBeGreaterThanOrEqual(0)
    expect(calledAt[second] - describedAt).toBeLessThan(9_000)
    expect(promptOf(calls[second])).toContain('The cover\'s picture is about "Blue Line opens".')
  })
})

describe('ENG-891 (staging run 51373c39) — a window the painter left short is repainted once for height', () => {
  /**
   * The painter's short window: keyed down to `bottom` on its 1080x1440 canvas, then the oversized
   * headline 20 rows below (so the run-on stops 12 rows short of it), then the panel.
   */
  const shortPaint = (key: [number, number, number], bottom = 600) =>
    png(1080, 1440, (_x, y) => (y < bottom ? key : y >= bottom + 20 && y < bottom + 140 ? [245, 245, 245] : [18, 18, 22]))
  /** Design 3's slide: its reference sets a one-line headline at 52 px and body copy at 38 px. */
  const profileWithType = (): CarouselStyleProfile => {
    const profile = profileWithSpots([SPOT])
    profile.referenceSequence[0].layout = {
      ...profile.referenceSequence[0].layout!,
      headlineSlot: { presence: 'required', box: { x: 0.3, y: 0.63, width: 0.4, height: 0.048 }, align: 'center', verticalAlign: 'top', targetLines: 1, minLines: 1, maxLines: 1, minWords: 2, maxWords: 4, overflow: 'rewrite', typography: { family: 'serif', sizePx: 52, weight: 700, lineHeight: 1.1, letterSpacingEm: 0.05 } },
      bodySlot: { presence: 'required', box: { x: 0.05, y: 0.705, width: 0.9, height: 0.23 }, align: 'center', verticalAlign: 'top', targetLines: 5, minLines: 2, maxLines: 6, minWords: 18, maxWords: 45, overflow: 'rewrite', typography: { family: 'sans', sizePx: 38, weight: 400, lineHeight: 1.45, letterSpacingEm: 0 } },
    }
    return profile
  }
  type ShortRecord = {
    outcome: string
    window_short?: { measured_px: number; target_px: number; coverage: number; short_edge?: string }
    placed_boxes: Array<{ y0?: number; y1: number }>
    attempts: Array<{ attempt: string; usable?: boolean }>
  }
  const heightRepaints = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG)
  const paintWith = (first: (key: [number, number, number]) => Promise<Buffer>, repaint: (key: [number, number, number]) => Promise<Buffer>) => {
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      const bytes = options.usageTag === PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG ? await repaint(keyOf(prompt)) : await first(keyOf(prompt))
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
  }

  it('review, round 1 — EVERY slide with measured sizes is told them, window or not; the cover\'s prompt names no DECK ANCHOR', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    await render({ deckAnchor: true })
    // 52 px type: capitals about 36 px, 2.5% of 1,440; 38 px body: about 27 px, 1.9%.
    const sizes = '- TYPE SIZE — HARD LIMIT: this slide\'s STYLE reference sets its headline with capital letters about 2.7% of the slide\'s height tall (about 36 px on your canvas), and its body text at about 38 px type (capital letters about 27 px, 2% of the height), in the case the copy is written in. Set this slide\'s copy at those sizes: never larger, and never smaller than about 85% of them (headline capitals at least ~31 px).'
    const cover = promptOf(coverCalls()[0])
    expect(cover).toContain(sizes)
    expect(cover).toContain('Small type is what leaves the PHOTO WINDOW its full height')
    expect(cover).not.toContain('DECK ANCHOR')
    // Slide 2 paints no window: the same scale, no window wording, and the anchor for typeface and palette.
    const second = promptOf(mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!)
    expect(second).toContain(sizes)
    expect(second).not.toContain('PHOTO WINDOW')
    expect(second).toContain('Type SIZES come from this slide\'s TYPE SIZE line where one is given')
  })

  it('a short window is repainted once, pinned, told where the window must reach; the full-height repaint ships', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    paintWith(shortPaint, (key) => windowPaint(key))
    const { slides, completed } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const [repaint] = heightRepaints()
    expect(optionsOf(repaint)).toMatchObject({ model: 'gpt-image-2.5-flare', fallbackModels: [] })
    // The run-on stopped at 608 (12 rows above the headline at 620): 608 of the 864 slide rows asked for.
    // STYLE's headline is not over its photo here (0.63 under a spot to 0.6): the line does not say so.
    expect(promptOf(repaint)).toContain('- WINDOW HEIGHT — YOUR LAST PAINT LEFT THE WINDOW SHORT: it stopped at y 608 px; this slide\'s window runs from y 0 to y 855 px. Paint it that full height. Fit the copy in the space STYLE gives it outside the window, at the sizes in the TYPE SIZE line: set the type smaller, never the window shorter.')
    expect(promptOf(repaint)).toContain('set the type smaller, never the window shorter')
    expect(promptOf(repaint)).toContain('TYPE SIZE — HARD LIMIT')
    // The same key and pre-keyed reference as the first paint.
    expect(optionsOf(repaint).referenceImageUrls[0]).toBe(optionsOf(coverCalls()[0]).referenceImageUrls[0])
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window_height_repainted')
    expect(record.attempts.map((attempt) => attempt.attempt)).toEqual(['first', 'height_repaint'])
    expect(record.placed_boxes[0].y1).toBe(819)
    expect(record.window_short).toBeUndefined()
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_window_repainted']))
    expect(slides[0].reason_codes).not.toContain('photo_window_short')
    expect(slides[0].reason_codes).not.toContain('photo_window_gate_failed')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('photo_window_short')
  })

  it('still short after the repaint and no photo under the copy (no OCR): the better of the two ships (never the repaint for being one), and a review note carries both heights', async () => {
    // The repaint is WORSE (568 of 864 rows after 608): the first paint ships.
    setup({ profile: profileWithType(), noAsk: true })
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    paintWith((key) => shortPaint(key, 600), (key) => shortPaint(key, 560))
    const worse = await render()
    expect(heightRepaints()).toHaveLength(1)
    expect(worse.slides[0].photo_window).toMatchObject({ outcome: 'window', placed_boxes: [{ y1: 563 }], window_short: { measured_px: 563, target_px: 810 } })
    vi.clearAllMocks()
    mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
    mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
    mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
    mocks.recognize.mockResolvedValue({ data: { blocks: null } })
    mocks.probeAt.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
    mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
    mocks.download.mockImplementation(async (url: string) => (url === LOGO_URL ? { base64: LOGO.toString('base64'), mime: 'image/png' } : null))
    // The repaint is BETTER (568, then 608): it ships, still short.
    setup({ profile: profileWithType(), noAsk: true })
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    paintWith((key) => shortPaint(key, 560), (key) => shortPaint(key, 600))
    const { slides, completed } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window_height_repainted')
    expect(record.window_short).toEqual({ measured_px: 563, target_px: 810, coverage: 0.695, short_edge: 'bottom' })
    expect(slides[0].reason_codes).toContain('photo_window_short')
    // A review note, never a publish hold.
    expect(completed.qaSnapshot.reasonCodes).toContain('photo_window_short')
    expect((completed.qaSnapshot as unknown as { safeSummary: string }).safeSummary).toContain('The photo on slide 1 stops well short of where the style set\'s photo reaches')
  })

  it('words first: a taller repaint whose words fail never replaces the short paint whose words pass', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    paintWith(shortPaint, (key) => windowPaint(key))
    // The first paint's words pass; the repaint's are garbled.
    let coverChecks = 0
    mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      coverChecks += 1
      return coverChecks === 1 ? { status: 'match', cutAtEdge: [] } : { status: 'mismatch', misspelled: ['Blue Lnie opens'], missing: [], unexpectedText: [], cutAtEdge: [] }
    })
    const { slides } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window')
    expect(record.placed_boxes[0].y1).toBe(563)
    expect(record.window_short).toMatchObject({ measured_px: 563, target_px: 810 })
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
  })

  it('a window that reaches its spot is not repainted', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    const { slides } = await render()
    expect(heightRepaints()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window' })
    expect(slides[0].photo_window).not.toHaveProperty('window_short')
  })

  it('review, round 1 — slides 2..n never wait for the cover\'s height repaint: the cover anchors from its first checked paint', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    let secondStarted: () => void = () => {}
    const slideTwoPainting = new Promise<void>((resolve) => { secondStarted = resolve })
    const order: string[] = []
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (prompt.includes('Built for riders')) { order.push('slide 2 paints'); secondStarted() }
      if (!prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      if (options.usageTag !== PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG) return { bytes: await shortPaint(keyOf(prompt)), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      // The height repaint returns only once slide 2 is painting (or after 5 s, so a wrong order fails, never hangs).
      await Promise.race([slideTwoPainting, new Promise((resolve) => setTimeout(resolve, 5_000))])
      order.push('cover height repaint returns')
      return { bytes: await windowPaint(keyOf(prompt)), model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { completed, slides, uploaded, anchorUploads } = await render({ deckAnchor: true })
    expect(order).toEqual(['slide 2 paints', 'cover height repaint returns'])
    const second = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    expect(optionsOf(second).referenceImageUrls).toContain('https://storage.example/CarouselVariants/run-w/variant-w/references/deck-anchor.png')
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, source: { position: 1, paint: 'first', word_check: 'match' } })
    // The kept repaint replaces only the cover that ships: the anchor is the first paint (its oversized
    // headline band at slide row 650), the cover shipped the full-height photo there.
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window_height_repainted' })
    const [anchor] = anchorUploads()
    expect(await pixel(anchor, 540, 650)).toEqual([245, 245, 245])
    expect(await pixel(uploaded(0)!, 540, 650)).not.toEqual([245, 245, 245])
  })

  /** A window keyed from `top` to `bottom` on the painter's 1080x1440 canvas, the panel elsewhere. */
  const bandPaint = (key: [number, number, number], top: number, bottom: number, headlineBelow = false) =>
    png(1080, 1440, (_x, y) => (y >= top && y < bottom ? key : headlineBelow && y >= bottom + 20 && y < bottom + 140 ? [245, 245, 245] : [18, 18, 22]))

  it('review, round 2 — a window as tall as asked but shifted off its box loses to the repaint ON its box (the tie on height is no tie)', async () => {
    // A spot in the middle: 0.1–0.7 of the slide, rows 144–1008.
    const profile = profileWithType()
    profile.referenceSequence[0].layout = { ...profile.referenceSequence[0].layout!, mediaBox: { x: 0, y: 0.1, width: 1, height: 0.6 }, photoSpots: [{ box: { x: 0, y: 0.1, width: 1, height: 0.6 }, overlayRoles: [] }] }
    setup({ profile, noAsk: true })
    // First: rows 324–1188 — the right height, 0.79 of the box. Repaint: on it.
    paintWith((key) => bandPaint(key, 324, 1188), (key) => bandPaint(key, 144, 1008))
    const { slides } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const record = slides[0].photo_window as ShortRecord & { attempts: Array<{ attempt: string }> }
    expect(record.attempts.map((attempt) => attempt.attempt)).toEqual(['first', 'height_repaint'])
    expect(record.outcome).toBe('window_height_repainted')
    expect(record.placed_boxes[0]).toMatchObject({ y0: 99, y1: 963 })
    expect(record.window_short).toBeUndefined()
    expect(slides[0].reason_codes).not.toContain('photo_window_short')
  })

  it('review, round 2 — a repaint that is no longer short beats a first paint closer to the height asked for', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    // Target rows 0–810 on the 1350 slide (the painter's 1440 canvas crops 45px off each end).
    // First: provider rows 199–1009, slide rows 154–964: the asked height, 0.81 of its rows, so short.
    // Repaint: keyed to provider row 766 with the headline 20 below; the run-on stops 12 rows above
    // that headline, at slide row 729, 0.9 of the rows, so not short. Not short beats the taller miss.
    paintWith((key) => bandPaint(key, 199, 1009), (key) => bandPaint(key, 0, 766, true))
    const { slides } = await render()
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window_height_repainted')
    expect(record.placed_boxes[0]).toMatchObject({ y0: 0, y1: 729 })
    expect(record.window_short).toBeUndefined()
  })

  it('review, round 2 — the reverse: a repaint as tall as asked but shifted down into the copy never replaces a closer fit', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    // First: 0–693 of 864 (0.8). Repaint: 199–1063, height 1.0 but 0.77 of the rows.
    paintWith((key) => shortPaint(key, 685), (key) => bandPaint(key, 199, 1063))
    const { slides } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window')
    expect(record.placed_boxes[0]).toMatchObject({ y0: 0, y1: 648 })
    expect(record.window_short).toMatchObject({ measured_px: 648, target_px: 810, short_edge: 'bottom' })
  })

  it('review, round 2 — a window the other-key repaint leaves short is flagged too (no photo under the copy without OCR), with no second repaint', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      // The first key's paint forgets the window; the other key's is usable but short (568 of 864 rows).
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await shortPaint(keyOf(prompt), 560) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides, completed } = await render()
    expect(heightRepaints()).toHaveLength(0)
    const record = slides[0].photo_window as ShortRecord
    expect(record.outcome).toBe('window_repainted')
    expect(record.window_short).toMatchObject({ measured_px: 523, target_px: 810, short_edge: 'bottom' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window_repainted', 'photo_window_gate_failed', 'photo_window_short']))
    expect(completed.qaSnapshot.reasonCodes).toContain('photo_window_short')
  })

  /** OCR's words for `shortPaint`'s headline band (canvas rows bottom+20 to bottom+140). */
  const headlineWords = (bottom: number) => {
    const words = ['Blue', 'Line', 'opens'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 120 + index * 300, y0: bottom + 30, x1: 360 + index * 300, y1: bottom + 130 } }))
    return { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } }
  }
  /** `shortPaint` with its headline set as words (white inside `headlineWords`' boxes), not one band. */
  const shortWordsPaint = (key: [number, number, number], bottom: number) => {
    const boxes = headlineWords(bottom).data.blocks[0].paragraphs[0].lines[0].words.map((word) => word.bbox)
    return png(1080, 1440, (x, y) => (boxes.some((b) => x >= b.x0 + 4 && x < b.x1 - 4 && y >= b.y0 + 6 && y < b.y1 - 6) ? [250, 250, 250] : y < bottom ? key : [18, 18, 22]))
  }

  it('ENG-1506 — still short after the height repaint: the real photo goes under the copy over the whole spot, so no second picture fills the rest', async () => {
    setup({ profile: profileWithType(), noAsk: true, coverNoBody: true })
    mocks.recognize.mockResolvedValue(headlineWords(600))
    paintWith((key) => shortWordsPaint(key, 600), (key) => shortWordsPaint(key, 560))
    const { slides, uploaded, completed } = await render()
    expect(heightRepaints()).toHaveLength(1)
    const record = slides[0].photo_window as ShortRecord & { full_bleed_trigger?: string }
    expect(record.outcome).toBe('full_bleed_composite')
    expect(record.full_bleed_trigger).toBe('short')
    expect(record.attempts.map((attempt) => attempt.attempt)).toEqual(['first', 'height_repaint'])
    // The whole box the window was asked for, past the 864 rows the short gate measures.
    expect(record.placed_boxes[0]).toMatchObject({ y0: 0 })
    expect(record.placed_boxes[0].y1).toBeGreaterThanOrEqual(810)
    expect(record.window_short).toBeUndefined()
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_full_bleed_composite']))
    expect(slides[0].reason_codes).not.toContain('photo_window_short')
    expect(slides[0].reason_codes).not.toContain('photo_window_gate_failed')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('photo_window_short')
    // Between the short window's foot (608) and the headline (620), the painter's panel is now photo…
    expect(await pixel(uploaded(0)!, 540, 613)).not.toEqual([18, 18, 22])
    // …and the headline is lifted back on top of it.
    expect((await pixel(uploaded(0)!, 240, 680)).every((channel) => channel >= 230)).toBe(true)
  })

  it('ENG-1506 — a window the other-key repaint leaves short also gets the photo under the copy; the first paint\'s failed gate stays on the record', async () => {
    setup({ profile: profileWithType(), noAsk: true, coverNoBody: true })
    mocks.recognize.mockResolvedValue(headlineWords(560))
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await shortWordsPaint(keyOf(prompt), 560) : plainPaint
      return { bytes, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides } = await render()
    const record = slides[0].photo_window as ShortRecord & { full_bleed_trigger?: string }
    expect(record.outcome).toBe('full_bleed_composite')
    expect(record.full_bleed_trigger).toBe('repaint_short')
    // The whole box the window was asked for, past the 864 rows the short gate measures.
    expect(record.placed_boxes[0]).toMatchObject({ y0: 0 })
    expect(record.placed_boxes[0].y1).toBeGreaterThanOrEqual(810)
    expect(record.window_short).toBeUndefined()
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_full_bleed_composite', 'photo_window_gate_failed']))
    expect(slides[0].reason_codes).not.toContain('photo_window_short')
  })

  it('review, round 1 — no height repaint for a paint whose words were never read: the window is recorded short', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    paintWith(shortPaint, (key) => windowPaint(key))
    mocks.words.mockResolvedValue({ status: 'unavailable', reason: 'judge timed out' })
    const { slides } = await render()
    expect(heightRepaints()).toHaveLength(0)
    const record = slides[0].photo_window as ShortRecord & { attempts: Array<{ attempt: string; skipped?: string }> }
    expect(record.attempts).toContainEqual({ attempt: 'height_repaint', skipped: 'words_unread' })
    expect(record.outcome).toBe('window')
    expect(record.window_short).toMatchObject({ measured_px: 563, target_px: 810, short_edge: 'bottom' })
    expect(slides[0].reason_codes).toContain('photo_window_short')
  })

  it('review, round 1 (ENG-616) — a kept repaint of a fallback model\'s paint keeps the rungs it fell back from', async () => {
    setup({ profile: profileWithType(), noAsk: true })
    const fellBack = [{ model: 'gpt-image-2.5-flare', error: 'provider unavailable' }]
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW — HARD CONSTRAINT')) return { bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }
      // The ladder fell back to Nano for the first paint; the repaint is pinned to Nano: no ladder, no fall-back.
      return options.usageTag === PHOTO_WINDOW_HEIGHT_REPAINT_USAGE_TAG
        ? { bytes: await windowPaint(keyOf(prompt)), model: 'nano-banana-pro', fellBackFrom: [], referenceTrace: [] }
        : { bytes: await shortPaint(keyOf(prompt)), model: 'nano-banana-pro', fellBackFrom: fellBack, referenceTrace: [] }
    })
    const { slides } = await render()
    const [repaint] = heightRepaints()
    expect(optionsOf(repaint)).toMatchObject({ model: 'nano-banana-pro', fallbackModels: [] })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'window_height_repainted' })
    expect(slides[0]).toMatchObject({ model: 'nano-banana-pro', requested_model: 'gpt-image-2.5-flare', fell_back_from: fellBack })
    expect(slides[0].reason_codes).toContain('provider_fallback')
  })
})

describe('ENG-916 — a window slide whose style reference is not ready is retried, then never the plain template', () => {
  /** The reference download: fails `failures` times, then serves the reference. */
  const referenceDownloads = (failures: number) => {
    let calls = 0
    mocks.download.mockImplementation(async (url: string) => {
      if (url === LOGO_URL) return { base64: LOGO.toString('base64'), mime: 'image/png' }
      if (url !== STYLE_URL) return null
      calls += 1
      return calls > failures ? { base64: REFERENCE.toString('base64'), mime: 'image/png' } : null
    })
    return () => calls
  }

  it('a retry that reads the reference gives the slide its normal photo window, and the record says what fired', async () => {
    setup({ referenceNotReady: true })
    const downloads = referenceDownloads(1)
    const { slides } = await render()
    // The setup's read, then the slide's one retry.
    expect(downloads()).toBe(2)
    const [first] = coverCalls()
    expect(promptOf(first)).toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(slides[0].photo_window).toMatchObject({
      mode: 'window', outcome: 'window', unprepared_reason: 'describe_timeout', retry: 'prepared', photo_pixels_untouched: true,
    })
    expect(slides[0].reason_codes).toContain('photo_window')
    expect(slides[0].reason_codes).not.toContain('html_fallback')
    expect(mocks.composeFallback).not.toHaveBeenCalled()
  })

  it('a retry that fails paints the slide in the set\'s look with the spot left plain, and pastes the untouched photo in — never the template', async () => {
    setup({ referenceNotReady: true })
    const downloads = referenceDownloads(Infinity)
    const { slides, uploaded } = await render()
    // One retry, never a loop.
    expect(downloads()).toBe(2)
    const [first] = coverCalls()
    const prompt = promptOf(first)
    expect(prompt).toContain('PHOTO SPOT — HARD CONSTRAINT')
    expect(prompt).not.toContain('PHOTO WINDOW — HARD CONSTRAINT')
    expect(prompt).toContain('x 0 to 1080 px and y 0 to 855 px of your 1080 x 1440 canvas')
    // No CONTENT reference: the photo is never handed to the painter to repaint.
    expect(optionsOf(first).referenceLabels).not.toContain('content')
    expect(slides[0].photo_window).toMatchObject({
      mode: 'spot_composite',
      outcome: 'spot_composite',
      reason: 'window_reference_unreadable',
      unprepared_reason: 'describe_timeout',
      retry: 'failed',
      retry_reason: 'describe_timeout',
      keep_real: true,
    })
    expect(slides[0].model).not.toBe('html')
    expect(slides[0].reason_codes).toContain('photo_spot_composite')
    expect(slides[0].reason_codes).not.toContain('html_fallback')
    expect(slides[0].reason_codes).not.toContain('photo_placed_in_template')
    expect(mocks.composeFallback).not.toHaveBeenCalled()
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
    // The photo is in the spot; the painted panel below it is the paint's.
    const shipped = uploaded(0)!
    expect(await pixel(shipped, 200, 200)).not.toEqual([18, 18, 22])
    expect(await pixel(shipped, 540, 1200)).toEqual([18, 18, 22])
  })

  it('a paste that would cover the copy stops short of it, from the edge that keeps more of the spot', async () => {
    setup({ referenceNotReady: true })
    referenceDownloads(Infinity)
    // OCR reads words across the spot's middle rows: the paste goes below them, never over them.
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    const record = slides[0].photo_window as { outcome: string; trimmed_for_copy?: boolean; placed_boxes: Array<{ y0: number; y1: number }>; requested_box: { y0: number; y1: number } }
    expect(record.outcome).toBe('spot_composite')
    expect(record.trimmed_for_copy).toBe(true)
    expect(record.placed_boxes[0].y0).toBeGreaterThan(record.requested_box.y0)
    expect(record.placed_boxes[0].y1).toBe(record.requested_box.y1)
    expect(mocks.composeFallback).not.toHaveBeenCalled()
  })

  it('a window whose gate and hard composite both fail records gate_failed as why it went to the template', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2.5-flare', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template', fallback_reason: 'gate_failed' })
  })
})

describe('ENG-917 — "no illustrations" slides with no photo: unattended artwork, and the operator\'s artwork repaint of named slides only', () => {
  const SOURCE_VARIANT = '90000000-0000-4000-8000-000000000009'
  const SOURCE_URLS = ['https://storage.example/source/slide-1.png', 'https://storage.example/source/slide-2.png']
  const SOURCE_ANCHOR = `https://storage.example/CarouselVariants/run-w/${SOURCE_VARIANT}/references/deck-anchor.png`
  const sourceRecords = [
    { position: 1, status: 'needs_review', model: 'gpt-image-2.5-flare', reason_codes: ['ai_generated_whole_slide', 'photo_window'] },
    { position: 2, status: 'needs_review', model: 'gpt-image-2.5-flare', reason_codes: ['ai_generated_whole_slide', 'no_real_photo_text_only'] },
  ]

  /** A service client whose only table is the source render (read by the repaint), plus storage. */
  function repaintClient(row: Record<string, unknown> | null) {
    const storageApi = {
      upload: vi.fn().mockResolvedValue({ error: null }),
      getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
      createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: CONTENT_URL }, error: null }),
    }
    const filters: Array<[string, unknown]> = []
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
      in: () => query,
      maybeSingle: async () => ({ data: row, error: null }),
    }
    const client = { storage: { from: () => storageApi }, from: () => query } as unknown as SupabaseClient
    return { client, storageApi, filters }
  }

  it('ENG-2038 — an unattended run asks the context load for artwork, the review note names the slide and why, and the picture is photo-style', async () => {
    setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_unattended'] })
    const storage = repaintClient(null)
    await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', deckAnchor: false, unattended: true })
    expect(mocks.loadContext.mock.calls[0][3]).toMatchObject({ noPhotoArtwork: { by: 'unattended' } })
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { qaSnapshot: { safeSummary: string; reasonCodes: string[] }; renderMetadata: { slides: Array<Record<string, unknown>> } }
    expect(completed.qaSnapshot.safeSummary).toContain('No real photo passed for slide 2; given a photo-style AI picture in the set\'s style, with no person the story names (no operator to ask).')
    expect(completed.renderMetadata.slides[1].reason_codes).toContain('no_real_photo_artwork_unattended')
    // ENG-2038 (Andre, 11 Nov) — the unattended artwork on a "no illustrations" deck is photo-style now:
    // the desk's photographic rule and last word, never the painted-artwork rule, and the label says so.
    const artworkCall = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    expect(promptOf(artworkCall)).toContain(PHOTO_DESK_PHOTOGRAPHIC_RULE)
    expect(promptOf(artworkCall)).not.toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    expect((optionsOf(artworkCall) as PaintOptions & { closingNote?: string }).closingNote).toBe(PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE)
    expect(completed.renderMetadata.slides[1]).toMatchObject({ picture_register: 'photographic' })
  })

  it('a chat run leaves the context load as it was (text-only, and the chat asks)', async () => {
    setup({})
    await render()
    expect(mocks.loadContext.mock.calls[0][3]).not.toHaveProperty('noPhotoArtwork')
  })

  it('the operator\'s artwork choice repaints ONLY slide 2; slide 1 keeps its image and record untouched', async () => {
    setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_chosen'] })
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { enabled: true, used: true } } })
    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', deckAnchor: true,
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: true },
    })
    // The source was read in THIS run and workspace, as an AI render.
    expect(storage.filters).toEqual(expect.arrayContaining([['id', SOURCE_VARIANT], ['run_id', 'run-w'], ['client_workspace_id', 'workspace-w'], ['method', 'ai_reference']]))
    // Only the repainted slide is searched for or pictured by the context load.
    expect(mocks.loadContext.mock.calls[0][3]).toMatchObject({ noPhotoArtwork: { by: 'operator', positions: [2] }, repaintOnly: [2] })
    // Only slide 2 was painted: no paint of the cover, and no new deck anchor uploaded.
    expect(mocks.generate.mock.calls.every((call) => promptOf(call).includes('Built for riders'))).toBe(true)
    expect(storage.storageApi.upload.mock.calls.some((call) => String(call[0]).endsWith('/slide-1.png'))).toBe(false)
    // ENG-1804 — the kept cover is not looked at again: its record stays as it was. ENG-2036 — the
    // repainted slide is.
    expect(mocks.coverReadable).toHaveBeenCalledTimes(1)
    expect(mocks.coverReadable.mock.calls[0][0]).toEqual(storage.storageApi.upload.mock.calls.find((call) => String(call[0]).endsWith('/slide-2.png'))?.[1])
    expect(storage.storageApi.upload.mock.calls.some((call) => String(call[0]).includes('deck-anchor'))).toBe(false)
    // ENG-976 / ENG-453 — the source deck's own stored anchor (never the shipped cover) anchors the repainted slide.
    for (const call of mocks.generate.mock.calls) {
      expect(optionsOf(call).referenceImageUrls).toContain(SOURCE_ANCHOR)
      expect(optionsOf(call).referenceImageUrls).not.toContain(SOURCE_URLS[0])
    }
    expect(result.ok).toBe(true)
    expect(result.imageUrls[0]).toBe(SOURCE_URLS[0])
    expect(result.imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { qaSnapshot: { safeSummary: string }; renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> } }
    expect(completed.renderMetadata.slides[0]).toEqual({ ...sourceRecords[0], kept_from_variant: SOURCE_VARIANT })
    expect(completed.renderMetadata.slides[1].reason_codes).toEqual(expect.arrayContaining([PHOTO_DESK_NO_PHOTO_ARTWORK, 'no_real_photo_artwork_chosen']))
    expect(completed.renderMetadata.repaint_of).toEqual({ variant_id: SOURCE_VARIANT, positions: [2], artwork: true })
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ enabled: true, used: true, anchored_slides: 1, kept_cover: { variant_id: SOURCE_VARIANT } })
    expect(completed.qaSnapshot.safeSummary).toContain('No real photo passed for slide 2; given a photo-style AI picture in the set\'s style, as the operator chose.')
    expect(completed.qaSnapshot.safeSummary).not.toContain('text-only')
  })

  describe('ENG-1877 — a kept cover with no body text: the repaint copies the body face from a kept slide', () => {
    const SLIDE_3 = 'https://storage.example/source/slide-3.png'
    const threeSlideSource = () => repaintClient({
      id: SOURCE_VARIANT, image_urls: [...SOURCE_URLS, SLIDE_3],
      render_metadata: { width: 1080, height: 1350, slides: [...sourceRecords, { position: 3, status: 'needs_review', model: 'gpt-image-2.5-flare', reason_codes: ['ai_generated_whole_slide'] }], deck_anchor: { enabled: true, used: true } },
    })
    const repaintSlide2 = (client: SupabaseClient) => renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', deckAnchor: true,
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: true },
    })

    it('prod shape: slide 2 is painted with the anchor AND kept slide 3 as its BODY TYPE reference, and the record says so', async () => {
      setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_chosen'], moreArtwork: 1, coverNoBody: true })
      const result = await repaintSlide2(threeSlideSource().client)
      expect(result.ok).toBe(true)
      expect(mocks.generate.mock.calls.length).toBeGreaterThan(0)
      for (const call of mocks.generate.mock.calls) {
        expect(optionsOf(call).referenceImageUrls).toEqual(expect.arrayContaining([SOURCE_ANCHOR, SLIDE_3]))
        expect(promptOf(call)).toContain('STYLE — BODY TYPE')
      }
      // Slide 3 is kept as it was.
      expect(result.imageUrls[2]).toBe(SLIDE_3)
      const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
      expect(completed.renderMetadata.deck_anchor).toMatchObject({ kept_cover: { variant_id: SOURCE_VARIANT }, body_type: { position: 3, sent_to: [2] } })
    })

    it('ENG-1908 — the painted slide\'s upload fails once with a 504: it is tried again and the painted slide ships', async () => {
      setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_chosen'], moreArtwork: 1, coverNoBody: true })
      const source = threeSlideSource()
      // The first upload of slide 2's painted PNG hits a gateway timeout; the retry is stored.
      let failed = false
      source.storageApi.upload.mockImplementation(async (path: string) => {
        if (!failed && /variant-w\/slide-2(-repeat)?\.png$/.test(path)) { failed = true; return { error: { message: 'HTTP 504 error' } } }
        return { error: null }
      })
      const result = await repaintSlide2(source.client)
      expect(result.ok).toBe(true)
      const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> } }
      expect(completed.renderMetadata.slides[1].model).not.toBe('html')
      expect(completed.renderMetadata.slides[1].reason_codes).not.toContain('ai_reference_render_failed')
      const slide2Uploads = source.storageApi.upload.mock.calls.filter((call) => /variant-w\/slide-2(-repeat)?\.png$/.test(String(call[0])))
      expect(slide2Uploads.length).toBeGreaterThanOrEqual(2)
    })

    it('a cover with body text is the body\'s anchor too: no BODY TYPE reference is added', async () => {
      setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_chosen'], moreArtwork: 1 })
      await repaintSlide2(threeSlideSource().client)
      for (const call of mocks.generate.mock.calls) {
        expect(optionsOf(call).referenceImageUrls).not.toContain(SLIDE_3)
        expect(promptOf(call)).not.toContain('BODY TYPE')
      }
      const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
      expect(completed.renderMetadata.deck_anchor).not.toHaveProperty('body_type')
    })
  })

  it('ENG-588 — the source deck\'s stored anchor in A47 is read with the service client, never by its public link', async () => {
    const supabase = 'https://proj.supabase.co'
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabase)
    try {
      setup({ second: 'artwork', secondCodes: ['no_real_photo_artwork_chosen'] })
      const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { enabled: true, used: true } } })
      storage.storageApi.getPublicUrl.mockImplementation((path: string) => ({ data: { publicUrl: `${supabase}/storage/v1/object/public/A47/${path}` } }))
      serviceStorage.from.mockImplementation(() => ({ download: serviceStorage.download }))
      serviceStorage.download.mockResolvedValue({ data: new Blob([new Uint8Array(PHOTO)], { type: 'image/png' }), error: null })
      mocks.download.mockClear()
      await renderAiReferenceCarouselForRun({
        runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', deckAnchor: true,
        repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: true },
      })
      const anchorPath = `CarouselVariants/run-w/${SOURCE_VARIANT}/references/deck-anchor.png`
      expect(serviceStorage.from).toHaveBeenCalledWith('A47')
      expect(serviceStorage.download).toHaveBeenCalledWith(anchorPath, undefined, { signal: expect.any(AbortSignal) })
      expect(mocks.download.mock.calls.some(([url]) => String(url).endsWith('/references/deck-anchor.png'))).toBe(false)
      // The anchor was there, so it anchors the repainted slide (its stored pointer, never a signed link).
      for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls).toContain(`${supabase}/storage/v1/object/public/A47/${anchorPath}`)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-976 — slides ADDED: the deck with them in is rendered from the given copy; kept slides keep their images at their new places, only the new one is painted', async () => {
    setup({ second: 'artwork' })
    // The source render was the cover alone; slide 2 is added after it.
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: [SOURCE_URLS[0]], render_metadata: { width: 1080, height: 1350, slides: [sourceRecords[0]], deck_anchor: { used: true } } })
    const carouselCopy = { slides: [{ position: 1 }, { position: 2 }] }
    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw',
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false, added: { carouselCopy, keptFrom: [1, null] } },
    })
    expect(mocks.loadContext.mock.calls[0][3]).toMatchObject({ repaintOnly: [2], carouselCopyOverride: carouselCopy })
    expect(mocks.generate.mock.calls.every((call) => promptOf(call).includes('Built for riders'))).toBe(true)
    // The new slide is painted against the deck's own anchor, as the deck's slides 2..n were.
    for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls).toContain(SOURCE_ANCHOR)
    expect(result.ok).toBe(true)
    expect(result.imageUrls[0]).toBe(SOURCE_URLS[0])
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> } }
    expect(completed.renderMetadata.slides[0]).toEqual({ ...sourceRecords[0], kept_from_variant: SOURCE_VARIANT })
    expect(completed.renderMetadata.repaint_of).toEqual({ variant_id: SOURCE_VARIANT, positions: [2], artwork: false, kept_from: [1, null] })
  })

  it('ENG-976 — a source deck painted without an anchor gives its repaint none; a repaint of a repaint follows the anchor to its render', async () => {
    setup({ second: 'artwork' })
    const unanchored = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { enabled: true, used: false } } })
    await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: unanchored.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false } })
    for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls.some((url: string) => url.includes('deck-anchor'))).toBe(false)
    mocks.generate.mockClear()
    const ORIGINAL = '90000000-0000-4000-8000-000000000001'
    const repainted = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { enabled: true, used: true, kept_cover: { variant_id: ORIGINAL } } } })
    await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: repainted.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false } })
    for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls).toContain(`https://storage.example/CarouselVariants/run-w/${ORIGINAL}/references/deck-anchor.png`)
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ kept_cover: { variant_id: ORIGINAL } })
  })

  it('review round 2 — an anchor file that is not there, or a targeted or on-slide edit\'s inherited anchor, is no anchor', async () => {
    setup({ second: 'artwork' })
    for (const row of [
      { id: MISSING_ANCHOR_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { used: true } } },
      { id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { used: true }, renderer: 'seedream_targeted_edit', parent_variant_id: 'p' } },
      // ENG-2237 — an on-slide edit copies its parent's anchor record too, with no anchor file of its own.
      { id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, deck_anchor: { used: true }, renderer: 'slide_layers', parent_variant_id: 'p' } },
    ]) {
      mocks.generate.mockClear()
      const storage = repaintClient(row)
      await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: row.id, positions: [2], artwork: false } })
      expect(mocks.generate).toHaveBeenCalled()
      for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls.some((url: string) => url.includes('deck-anchor'))).toBe(false)
      const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> }
      expect(completed.renderMetadata.deck_anchor).not.toHaveProperty('kept_cover')
    }
  })

  it('ENG-453 — a redone slide that was artwork on a "no illustrations" deck is painted as artwork again', async () => {
    setup({ second: 'artwork' })
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords } })
    await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false, artworkPositions: [2] } })
    expect(mocks.loadContext.mock.calls[0][3]).toMatchObject({ noPhotoArtwork: { by: 'operator', positions: [2] } })
  })

  it('ENG-976 — a kept slide that moves takes its image and record to its new place, saying where it came from', async () => {
    setup({ second: 'artwork' })
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords, layout_metrics: [{ position: 2, backgroundUrl: 'https://storage.example/bg-2.png' }] } })
    const result = await renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw',
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false, added: { carouselCopy: { slides: [] }, keptFrom: [2, null] } },
    })
    expect(result.imageUrls[0]).toBe(SOURCE_URLS[1])
    const completed = mocks.completeVariant.mock.calls.at(-1)![0] as { renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>>; layout_metrics?: unknown } }
    expect(completed.renderMetadata.slides[0]).toMatchObject({ position: 1, kept_from_variant: SOURCE_VARIANT, kept_from_position: 2, model: 'gpt-image-2.5-flare' })
    expect(completed.renderMetadata.layout_metrics).toEqual(expect.arrayContaining([{ position: 1, backgroundUrl: 'https://storage.example/bg-2.png' }]))
  })

  it('ENG-976 — a mapping that does not line up with the source paints nothing', async () => {
    setup({ second: 'artwork' })
    for (const keptFrom of [[1, 1], [3, null], [1, 2]] as Array<Array<number | null>>) {
      mocks.createVariant.mockClear()
      const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: sourceRecords } })
      const result = await renderAiReferenceCarouselForRun({
        runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw',
        repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false, added: { carouselCopy: { slides: [] }, keptFrom } },
      })
      expect(result.ok).toBe(false)
      expect(mocks.createVariant).not.toHaveBeenCalled()
    }
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('ENG-453 — a redo asked for a different picture never places the photo the redone slide showed', async () => {
    setup({ second: 'artwork' })
    const records = [
      { ...sourceRecords[0], photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/cover.jpg' } },
      { ...sourceRecords[1], photo_desk: { outcome: 'placed', image_url: 'https://cdn.example/second.jpg' } },
    ]
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1350, slides: records } })
    await renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw',
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false, avoidRedonePhotos: true },
    })
    expect(mocks.loadContext.mock.calls[0][3].keptPhotoUrls).toEqual(['https://cdn.example/cover.jpg', 'https://cdn.example/second.jpg'])
    mocks.loadContext.mockClear()
    // Without the ask, only the kept slide's photo is off limits (ENG-983).
    await renderAiReferenceCarouselForRun({
      runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw',
      repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false },
    })
    expect(mocks.loadContext.mock.calls[0][3].keptPhotoUrls).toEqual(['https://cdn.example/cover.jpg'])
  })

  it('a source render that is missing, or missing a slide, repaints nothing and spends nothing', async () => {
    setup({ second: 'artwork' })
    for (const row of [null, { id: SOURCE_VARIANT, image_urls: [SOURCE_URLS[0], ''], render_metadata: { width: 1080, height: 1350, slides: sourceRecords } }]) {
      mocks.loadContext.mockClear()
      mocks.createVariant.mockClear()
      const storage = repaintClient(row)
      const result = await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: true } })
      expect(result.ok).toBe(false)
      expect(mocks.loadContext).not.toHaveBeenCalled()
      expect(mocks.createVariant).not.toHaveBeenCalled()
    }
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('a deck painted 3:4 refuses a one-slide redo so the shapes are not mixed', async () => {
    setup({ second: 'artwork' })
    const storage = repaintClient({ id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { width: 1080, height: 1440, slides: sourceRecords } })
    const result = await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient: storage.client, expectedWorkspaceId: 'workspace-w', referenceMode: 'raw', repaint: { sourceVariantId: SOURCE_VARIANT, positions: [2], artwork: false } })
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('different shape') })
    expect(mocks.loadContext).not.toHaveBeenCalled()
    expect(mocks.createVariant).not.toHaveBeenCalled()
    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('a 3:4 deck that saved no size is refused from its first slide, and a 4:5 slide is not', async () => {
    const tall = await sharp({ create: { width: 1080, height: 1440, channels: 3, background: '#112233' } }).png().toBuffer()
    mocks.download.mockImplementation(async (url: string) => (
      url === SOURCE_URLS[0] ? { base64: tall.toString('base64'), mime: 'image/png' } : null
    ))
    const refused = await loadRepaintSource(repaintClient({
      id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { slides: sourceRecords },
    }).client, { runId: 'run-w', workspaceId: 'workspace-w', sourceVariantId: SOURCE_VARIANT, positions: [2] })
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('different shape') })

    const feed = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#112233' } }).png().toBuffer()
    mocks.download.mockImplementation(async (url: string) => (
      url === SOURCE_URLS[0] ? { base64: feed.toString('base64'), mime: 'image/png' } : null
    ))
    const allowed = await loadRepaintSource(repaintClient({
      id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { slides: sourceRecords },
    }).client, { runId: 'run-w', workspaceId: 'workspace-w', sourceVariantId: SOURCE_VARIANT, positions: [2] })
    expect(allowed.ok).toBe(true)
  })

  it('a deck that saved no size is refused when its first slide cannot be read', async () => {
    const refused = await loadRepaintSource(repaintClient({
      id: SOURCE_VARIANT, image_urls: SOURCE_URLS, render_metadata: { slides: sourceRecords },
    }).client, { runId: 'run-w', workspaceId: 'workspace-w', sourceVariantId: SOURCE_VARIANT, positions: [2] })
    expect(refused).toMatchObject({ ok: false, error: expect.stringContaining('different shape') })
  })
})

/**
 * ENG-2133 (A47 News, prod) — the prompt gave painted slides a ceiling only, so a slide could come out
 * much smaller than its siblings. The deck measures each painted headline's capitals (OCR) against what
 * its STYLE reference sets; one well under it is repainted once, told the size, and kept only when it
 * then measures clear.
 */
describe('ENG-2133 — a painted slide set much smaller than its STYLE reference', () => {
  /** The set's reference sets its headline at 100 px type: capitals about 70 px. */
  const sizedProfile = (): CarouselStyleProfile => {
    const profile = profileWithSpots([SPOT])
    const entry = profile.referenceSequence[0]
    return {
      ...profile,
      referenceSequence: [{
        ...entry,
        layout: {
          ...entry.layout!,
          headlineSlot: {
            presence: 'required', box: { x: 0.08, y: 0.64, width: 0.84, height: 0.14 }, align: 'left', verticalAlign: 'top',
            targetLines: 2, minLines: 1, maxLines: 3, minWords: 1, maxWords: 12, overflow: 'fit',
            typography: { family: 'serif', sizePx: 100, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 },
          },
        } as never,
      }],
    }
  }
  /** ENG-2207 — the same set with no measured headline size on its reference. */
  const unsizedProfile = (): CarouselStyleProfile => {
    const profile = sizedProfile()
    const slot = (profile.referenceSequence[0].layout as unknown as { headlineSlot: { typography?: unknown } }).headlineSlot
    delete slot.typography
    return profile
  }
  /** OCR reads slide 2's headline ("Built for riders") with capitals `capPx` tall, below the photo window. */
  const headlineRead = (capPx: number) => {
    const words = ['Built', 'for', 'riders'].map((text, index) => ({
      text, confidence: 95, bbox: { x0: 120 + index * 220, y0: 1000, x1: 300 + index * 220, y1: 1000 + capPx },
    }))
    return { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } }
  }
  const noteOf = (call: unknown[]) => (optionsOf(call) as { closingNote?: string }).closingNote ?? ''
  const slideCalls = () => mocks.generate.mock.calls.filter((call) => promptOf(call).includes('Built for riders'))
  /** Every paint after the type-size repaint starts reads `after`; every one before, `before`. */
  const readAs = (before: number, after: number) => {
    let repainting = false
    const paint = mocks.generate.getMockImplementation()!
    mocks.generate.mockImplementation(async (options: PaintOptions & { closingNote?: string }) => {
      if (options.closingNote?.includes('TYPE SIZE:')) repainting = true
      return paint(options)
    })
    mocks.recognize.mockImplementation(async () => headlineRead(repainting ? after : before))
  }

  it('measures the headline, repaints once told the capital height, and ships the repaint when it measures clear', async () => {
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    readAs(30, 66)
    const { completed, slides, uploadedAt } = await render({ deckAnchor: true })
    const [firstPaint, repaint] = slideCalls()
    expect(noteOf(firstPaint)).not.toContain('TYPE SIZE:')
    expect(noteOf(repaint)).toContain('TYPE SIZE: on this slide\'s first paint the headline\'s capital letters were about 30 px tall')
    expect(noteOf(repaint)).toContain('capital letters about 70 px tall, never under about 60 px')
    expect(uploadedAt('slide-2-typesize.png')).toBeDefined()
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-typesize.png')
    expect(slides[1].text_geometry).toMatchObject({ headline_cap_px: 66, target_headline_cap_px: 70 })
    expect(slides[1].reason_codes).not.toContain(PAINTED_TYPE_TOO_SMALL_CODE)
    expect(slides[1].type_size).toEqual({ headline_cap_px: 30, wanted_cap_px: 70, repaint: { status: 'kept', headline_cap_px: 66 } })
    expect(completed.qaSnapshot.reasonCodes).not.toContain(PAINTED_TYPE_TOO_SMALL_CODE)
    // The cover is never repainted for its size.
    expect(mocks.generate.mock.calls.filter((call) => !promptOf(call).includes('Built for riders') && noteOf(call).includes('TYPE SIZE:'))).toHaveLength(0)
  })

  it('ENG-2376 — a repaint for its size that puts the logo on words is undone: the size is a note, the logo would hold the post', async () => {
    setup({ noAsk: true, profile: sizedProfile(), logo: true })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    readAs(30, 66)
    mocks.logoOverWords.mockImplementation(() => slideCalls().length > 1)
    const { completed, slides } = await render({ deckAnchor: true })
    expect(slideCalls()).toHaveLength(2)
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    expect(slides[1].type_size).toMatchObject({ repaint: { status: 'not_kept', reason: 'new_problem' } })
    expect(slides[1].reason_codes).not.toContain('logo_over_words')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('logo_over_words')
  })

  it('a repaint still too small is undone: the first paint ships, flagged for review', async () => {
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    readAs(30, 30)
    const { completed, slides } = await render({ deckAnchor: true })
    expect(slideCalls()).toHaveLength(2)
    expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    expect(slides[1].reason_codes).toContain(PAINTED_TYPE_TOO_SMALL_CODE)
    expect(slides[1].type_size).toEqual({ headline_cap_px: 30, wanted_cap_px: 70, repaint: { status: 'not_kept', reason: 'still_too_small', headline_cap_px: 30 } })
    expect(completed.qaSnapshot.reasonCodes).toContain(PAINTED_TYPE_TOO_SMALL_CODE)
  })

  it('a headline near its reference\'s size is left alone; an unread one is no verdict', async () => {
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    readAs(60, 60)
    const near = await render({ deckAnchor: true })
    expect(slideCalls()).toHaveLength(1)
    expect(near.slides[1].text_geometry).toMatchObject({ headline_cap_px: 60, target_headline_cap_px: 70 })
    expect(near.slides[1]).not.toHaveProperty('type_size')

    vi.clearAllMocks()
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    mocks.recognize.mockResolvedValue({ data: { blocks: null } })
    const unread = await render({ deckAnchor: true })
    expect(unread.slides[1].text_geometry).not.toHaveProperty('headline_cap_px')
    expect(unread.slides[1]).not.toHaveProperty('type_size')
  })

  describe('a template slide matches its painted siblings\' headline size (staging, Torchlight 10 2a2d75ea)', () => {
    /**
     * Slide 2 fails to paint (the template draws it); slides 3 and 4 paint, headlines read at `caps`.
     * `allTemplate`: slides 3 and 4 fail to paint too. `styleUrls`: one style reference per entry.
     */
    const deck = async (caps: { three?: number; four?: number; body?: number }, profile = sizedProfile(), options: { allTemplate?: boolean; styleUrls?: string[] } = {}) => {
      setup({ noAsk: true, profile, moreArtwork: 2, ...(options.styleUrls ? { styleUrls: options.styleUrls } : {}) })
      mocks.probeAt.mockResolvedValue({ status: 'none' })
      const context = (await mocks.loadContext()) as { input: { slides: Array<Record<string, unknown>> } }
      context.input.slides[2] = { ...context.input.slides[2], headline: 'Dubai Metro Harbor' }
      context.input.slides[3] = { ...context.input.slides[3], headline: 'Abu Dhabi Rail' }
      const paint = mocks.generate.getMockImplementation()!
      const failing = options.allTemplate ? ['Built for riders', 'Dubai Metro Harbor', 'Abu Dhabi Rail'] : ['Built for riders']
      mocks.generate.mockImplementation(async (paintOptions: PaintOptions) => {
        if (failing.some((headline) => paintOptions.prompt(paintOptions.model).includes(headline))) throw new Error('OpenRouter Image API error: 500')
        return paint(paintOptions)
      })
      const read = (texts: string[], capPx: number, y0 = 1000) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0, x1: 280 + index * 200, y1: y0 + capPx } }))
      const words = [
        ...(caps.three ? read(['Dubai', 'Metro', 'Harbor'], caps.three) : []), ...(caps.four ? read(['Abu', 'Dhabi', 'Rail'], caps.four) : []),
        // ENG-2208 — the painted bodies ("Body copy for slide 3."): "for" and "slide" are their only body-only words without a descender.
        ...(caps.body ? read(['for', 'slide'], caps.body, 1120) : []),
      ]
      mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } })
    }
    const COPY = { headline: 'Built for riders', body: 'Body copy for slide 2.' }
    const PICTURE = Buffer.from('the-rescue-picture')
    /** The set without its photo spot: the painted slides are no photo-window slides, so a lettering repaint may run. */
    const noSpotProfile = () => {
      const profile = sizedProfile()
      ;(profile.referenceSequence[0].layout as unknown as { photoSpots: unknown[] }).photoSpots = []
      return profile
    }
    /** The cover headed with words OCR can measure (two or more without a descender, none in its body). */
    const coverHeadline = async () => {
      const context = (await mocks.loadContext()) as { input: { slides: Array<Record<string, unknown>> } }
      context.input.slides[0] = { ...context.input.slides[0], headline: 'Red Metro Hub' }
    }
    /** What the first compose drew: its sizes, its words, its picture. */
    const composed = (headlinePx: number, extra: Record<string, unknown> = {}) => ({
      composite: plainPaint, background: plainPaint, composedCopy: COPY, picture: PICTURE,
      metrics: { headline: { fontSizePx: headlinePx, truncated: false }, body: { fontSizePx: 40 } }, ...extra,
    })
    const matchedResult = (headlinePx: number, extra: Record<string, unknown> = {}) => ({ ...composed(headlinePx), composite: Buffer.from('matched-composite'), background: Buffer.from('matched-bg'), ...extra })

    it('raises a template headline under 85% of the painted median: size only, same words, under a new name', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, { copyShortening: ['copy_did_not_fit'] }))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86, { copyShortening: ['copy_did_not_fit'] }))
      const { slides, completed, uploadedAt, lastUploadedAt } = await render({ deckAnchor: true })
      expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
      // 60 px capitals are 86 px type, under twice the reference's 100 px; the first compose's words, picture and body size.
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({
        headlineSizePx: 86, picture: PICTURE, slide: { position: 2 },
        sizeOnly: { fromPx: 40, bodyFontPx: 40, copy: COPY, carry: { copyShortening: ['copy_did_not_fit'] } },
      })
      expect(slides[1]).toMatchObject({ model: 'html', headline_font_px: 86, body_font_px: 40, headline_matched_to_paint: { from_px: 40, to_px: 86, painted_median_cap_px: 60 } })
      expect(slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86, to_px: 86 })
      expect(completed.renderMetadata).not.toHaveProperty('template_headline_match')
      // A code that feeds the publish hold stays.
      expect(slides[1].reason_codes).toContain('copy_did_not_fit')
      // The first files are left where they were; the slide ships the matched ones.
      expect(uploadedAt('slide-2.png')).toBe(plainPaint)
      expect(lastUploadedAt('slide-2-matched.png')?.toString()).toBe('matched-composite')
      expect(lastUploadedAt('slide-2-matched-bg.png')?.toString()).toBe('matched-bg')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched.png')
      // The export reads the matched size from the slide's layout metric.
      expect(completed.renderMetadata.layout_metrics).toEqual(expect.arrayContaining([
        expect.objectContaining({ position: 2, backgroundUrl: 'https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched-bg.png', headlineFontPx: 86 }),
      ]))
    })

    it('ENG-2207 — no cap at twice the STYLE reference\'s size: only the 112 px archetype maximum, recorded when it binds', async () => {
      const profile = sizedProfile()
      const layout = profile.referenceSequence[0].layout as unknown as { headlineSlot: { typography: { sizePx: number } } }
      layout.headlineSlot.typography.sizePx = 30
      await deck({ three: 60, four: 60 }, profile)
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86))
      const small = await render({ deckAnchor: true })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 86 })
      expect(small.slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86, to_px: 86 })

      vi.clearAllMocks()
      // 90 px capitals are about 129 px type: held at 112.
      await deck({ three: 90, four: 90 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(112))
      const big = await render({ deckAnchor: true })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 112 })
      expect(big.slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 90, wanted_px: 112, to_px: 112, cap_applied: 112 })
    })

    it('ENG-2207 — +1 px is no match: too little gain leaves the slide as it was; 15% or more ships as `partial`', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(41))
      const small = await render({ deckAnchor: true })
      expect(small.slides[1].headline_match).toEqual({ status: 'skipped', reason: 'too_little_gain', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86, to_px: 41 })
      expect(small.slides[1].headline_font_px).toBe(40)
      expect(small.slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(small.uploadedAt('slide-2-matched.png')).toBeUndefined()
      expect((small.completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')

      vi.clearAllMocks()
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(48))
      const { slides, completed } = await render({ deckAnchor: true })
      expect(slides[1].headline_match).toEqual({ status: 'partial', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86, to_px: 48 })
      expect(slides[1].headline_font_px).toBe(48)
      // The legacy record names a match only.
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched.png')

      vi.clearAllMocks()
      // 74 px of 86 wanted: capitals at 86% of the wanted ones — matched.
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(74))
      expect((await render({ deckAnchor: true })).slides[1].headline_match).toMatchObject({ status: 'matched', to_px: 74 })
    })

    it('ENG-2207 (prod 613dc514 slide 7) — only an inner slide whose photo is drawn under a tint may grow its headline over it', async () => {
      const innerProfile = (underTint: boolean) => {
        const base = sizedProfile()
        const [entry] = base.referenceSequence
        const [spot] = (entry.layout as unknown as { photoSpots: Array<Record<string, unknown>> }).photoSpots
        const layout = { ...entry.layout!, photoSpots: [underTint ? { ...spot, pixelReading: { analysedBox: { x: 0, y: 0, width: 1, height: 0.636 }, runOn: 0, underTint: true } } : { ...spot, fade: 'bottom' }] }
        return {
          ...base, referenceKind: 'reference_set', referenceCount: 2,
          referenceSequence: [{ ...entry }, { ...entry, position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout }],
        } as unknown as CarouselStyleProfile
      }
      const styleUrls = ['https://storage.example/style-set-1.png', 'https://storage.example/style-set-2.png']
      for (const [underTint, overTint] of [[true, 'inner'], [false, undefined]] as const) {
        vi.clearAllMocks()
        await deck({ three: 60, four: 60 }, innerProfile(underTint), { styleUrls })
        mocks.composeFallback.mockResolvedValueOnce(composed(40))
        mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86))
        await render({ deckAnchor: true })
        const asked = mocks.composeAtSize.mock.calls[0][0] as { slide: { position: number }; sizeOnly: { overTint?: string } }
        expect([asked.slide.position, asked.sizeOnly.overTint]).toEqual([2, overTint])
      }
    })

    it('leaves a template headline already at 85% of the painted median alone', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(74))
      const { slides } = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      expect(slides[1].headline_font_px).toBe(74)
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(slides[1].headline_match).toEqual({ status: 'skipped', reason: 'already_close', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86 })
    })

    it('ENG-2207 — one measured painted inner slide is enough, capped at twice the size drawn; with none the deck and the slide say why', async () => {
      await deck({ three: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(80))
      const one = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      // 60 px capitals are 86 px type; one reading could be wrong, so no more than twice the 40 px drawn.
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 80 })
      expect(one.slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 80, to_px: 80, cap_applied: 'single_sibling' })
      // The sibling whose headline went unread says why.
      expect(one.slides[3].text_geometry).toMatchObject({ headline_cap_unmeasured_reason: 'too_few_headline_words' })
      expect(one.slides[3].text_geometry).not.toHaveProperty('headline_cap_px')

      // ENG-2207 — none measured and no style-set size either: the deck and the slide say why.
      vi.clearAllMocks()
      await deck({}, unsizedProfile())
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      const none = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      expect(none.slides[1].headline_match).toEqual({ status: 'skipped', reason: 'no_size_source' })
      // OCR ran and read nothing: not "too few headline words".
      expect(none.slides[2].text_geometry).toMatchObject({ headline_cap_unmeasured_reason: 'no_ocr_words' })
      expect(none.completed.renderMetadata.template_headline_match).toEqual({ status: 'skipped', reason: 'no_size_source' })
    })

    it('ENG-2207 — prod 7fd8dab2: no painted sibling measured, so the style set\'s own headline size: raised, recorded as `style_set`', async () => {
      // The siblings paint but their headlines go unread: the set's reference sets 100 px type (70 px capitals).
      await deck({})
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100))
      const { slides, completed } = await render({ deckAnchor: true })
      expect(slides[2].text_geometry).toMatchObject({ target_headline_cap_px: 70 })
      expect(slides[2].text_geometry).not.toHaveProperty('headline_cap_px')
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      // 2.5× the drawn size (not twice: that guards one OCR reading); the same size-only compose, words and picture.
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 100, picture: PICTURE, sizeOnly: { fromPx: 40, bodyFontPx: 40, copy: COPY } })
      // No painted slide was measured: the ratio is 1 (the set's own size), read from no slide.
      expect(slides[1].headline_match).toEqual({
        status: 'matched', target_source: 'style_set', median_cap_px: 70, style_set_cap_px: 70, scale_ratio: 1, ratio_from_slides: [], wanted_px: 100, to_px: 100,
      })
      expect(slides[1]).toMatchObject({ model: 'html', headline_font_px: 100 })
      // Not matched TO PAINT: the legacy record stays off, and the deck did not stand down.
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(completed.renderMetadata).not.toHaveProperty('template_headline_match')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched.png')
    })

    it('ENG-2207 — every inner slide a template (no painted sibling at all): each matched to the style set\'s size, held at 112 px', async () => {
      await deck({}, sizedProfile(), { allTemplate: true })
      mocks.composeFallback.mockResolvedValue(composed(40))
      mocks.composeAtSize.mockResolvedValue(matchedResult(100))
      const { slides } = await render({ deckAnchor: true })
      const templates = [1, 2, 3].filter((index) => slides[index].model === 'html')
      expect(templates).toEqual([1, 2, 3])
      for (const index of templates) {
        expect(slides[index].headline_match).toMatchObject({ status: 'matched', target_source: 'style_set', median_cap_px: 70, style_set_cap_px: 70, wanted_px: 100, to_px: 100 })
      }

      vi.clearAllMocks()
      // A set whose reference sets 140 px type: never past the archetype's 112 px.
      const big = sizedProfile()
      ;(big.referenceSequence[0].layout as unknown as { headlineSlot: { typography: { sizePx: number } } }).headlineSlot.typography.sizePx = 140
      await deck({}, big, { allTemplate: true })
      mocks.composeFallback.mockResolvedValue(composed(50))
      mocks.composeAtSize.mockResolvedValue(matchedResult(112))
      const held = await render({ deckAnchor: true })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 112 })
      expect(held.slides[1].headline_match).toMatchObject({ status: 'matched', target_source: 'style_set', median_cap_px: 98, wanted_px: 112, to_px: 112, cap_applied: 112 })

      vi.clearAllMocks()
      // Review — and never past 2.5× the size the template first drew (40 px: 100 px), recorded when it binds.
      await deck({}, big, { allTemplate: true })
      mocks.composeFallback.mockResolvedValue(composed(40))
      mocks.composeAtSize.mockResolvedValue(matchedResult(100))
      const sane = await render({ deckAnchor: true })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 100 })
      expect(sane.slides[1].headline_match).toMatchObject({ status: 'matched', target_source: 'style_set', median_cap_px: 98, wanted_px: 100, to_px: 100, cap_applied: 'style_set_first_size' })
    })

    it('ENG-2219 — a template headline set smaller to clear what is under it: the 2.5× limit is read against its size before', async () => {
      const big = sizedProfile()
      ;(big.referenceSequence[0].layout as unknown as { headlineSlot: { typography: { sizePx: number } } }).headlineSlot.typography.sizePx = 140
      await deck({}, big, { allTemplate: true })
      mocks.composeFallback.mockResolvedValue(composed(36, { headlineClear: { outcome: 'smaller', fromPx: 40, toPx: 36, scale: 0.9 } }))
      mocks.composeAtSize.mockResolvedValue(matchedResult(100))
      const { slides } = await render({ deckAnchor: true })
      // The matched slide is not set smaller any more: nothing on its record says it is.
      expect(slides[1]).toMatchObject({ headline_match: { status: 'matched' } })
      expect(slides[1]).not.toHaveProperty('headline_clear')
      expect(slides[1].reason_codes).not.toContain('copy_fit_below_threshold')
      // 2.5 × 40, not 2.5 × 36; it searches up from the size drawn.
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 100, sizeOnly: { fromPx: 36, carry: { headlineClear: { outcome: 'smaller' } } } })
    })

    it('ENG-2207 — prod 94301260: the set\'s size scaled by how much the painter enlarged it in this deck (cover 58 px capitals on a 34 px target)', async () => {
      // The cover's STYLE reference sets 49 px type (34 px capitals); the inside reference 51 px (36 px capitals).
      const base = sizedProfile()
      const slotAt = (sizePx: number) => ({ ...(base.referenceSequence[0].layout as unknown as { headlineSlot: Record<string, unknown> }).headlineSlot, typography: { family: 'serif', sizePx, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 } })
      const profile = {
        ...base,
        referenceKind: 'reference_set',
        referenceCount: 2,
        referenceSequence: [
          { ...base.referenceSequence[0], layout: { ...base.referenceSequence[0].layout!, headlineSlot: slotAt(49) } },
          { ...base.referenceSequence[0], position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: { ...base.referenceSequence[0].layout!, headlineSlot: slotAt(51) } },
        ],
      } as CarouselStyleProfile
      await deck({}, profile, { allTemplate: true, styleUrls: ['https://storage.example/style-set-1.png', 'https://storage.example/style-set-2.png'] })
      await coverHeadline()
      // OCR reads the painted cover's headline ("Red Metro Hub") at 58 px capitals.
      mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: ['Red', 'Metro', 'Hub'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1058 } })) }] }] }] } })
      // The templates drew 51 / 40 / 51 px (prod: 36 / 28 / 36 px capitals).
      mocks.composeFallback.mockResolvedValueOnce(composed(51)).mockResolvedValueOnce(composed(40)).mockResolvedValueOnce(composed(51))
      mocks.composeAtSize.mockResolvedValue(matchedResult(88))
      const { slides } = await render({ deckAnchor: true })
      expect(slides[0].text_geometry).toMatchObject({ headline_cap_px: 58, target_headline_cap_px: 34 })
      // 58 / 34 = 1.71: the inside reference's 36 px capitals become 61 px — 88 px type, under 2.5× every first size.
      for (const index of [1, 2, 3]) {
        expect(slides[index].headline_match).toEqual({
          status: 'matched', target_source: 'style_set', median_cap_px: 61, style_set_cap_px: 36, scale_ratio: 1.71, ratio_from_slides: [1], wanted_px: 88, to_px: 88,
        })
      }
      expect(mocks.composeAtSize.mock.calls.map((call) => (call[0] as { headlineSizePx: number }).headlineSizePx)).toEqual([88, 88, 88])
    })

    it('ENG-2207 — the paint-to-reference ratio is held to 1–2.5×', async () => {
      // The cover painted at a quarter of its target's capitals (an OCR misread, say): never below the set's own size.
      await deck({}, sizedProfile(), { allTemplate: true })
      await coverHeadline()
      const coverRead = (capPx: number) => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: ['Red', 'Metro', 'Hub'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } })) }] }] }] } })
      mocks.recognize.mockResolvedValue(coverRead(20))
      mocks.composeFallback.mockResolvedValue(composed(60))
      mocks.composeAtSize.mockResolvedValue(matchedResult(100))
      const low = await render({ deckAnchor: true })
      expect(low.slides[1].headline_match).toMatchObject({ target_source: 'style_set', median_cap_px: 70, scale_ratio: 1, ratio_from_slides: [1], wanted_px: 100 })

      vi.clearAllMocks()
      // Three times its target: held at 2.5× (70 → 175 px capitals), then at the 112 px archetype maximum.
      await deck({}, sizedProfile(), { allTemplate: true })
      await coverHeadline()
      mocks.recognize.mockResolvedValue(coverRead(210))
      mocks.composeFallback.mockResolvedValue(composed(60))
      mocks.composeAtSize.mockResolvedValue(matchedResult(112))
      const high = await render({ deckAnchor: true })
      expect(high.slides[1].headline_match).toMatchObject({ target_source: 'style_set', median_cap_px: 175, scale_ratio: 2.5, wanted_px: 112, cap_applied: 112 })
    })

    it('ENG-2207 review — pass 2: a headline pass 1 raised to the style set past its painted siblings is set back down, and says so', async () => {
      // Pass 1: the siblings paint unread, so the style set's 100 px. Their lettering repaints then read 50 px capitals.
      await deck({}, noSpotProfile())
      // The deck check (after pass 1) reads slides 3 and 4 in another typeface: their repaints' headlines read clean.
      let repainting = false
      mocks.repeats.mockImplementationOnce((async () => {
        repainting = true
        return { status: 'checked', repeats: [], unrelated: [], pictures: [], typeMismatch: [{ position: 3 }, { position: 4 }] }
      }) as never)
      const read = (capPx: number) => [['Dubai', 'Metro', 'Harbor'], ['Abu', 'Dhabi', 'Rail']].flatMap((texts) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } })))
      mocks.recognize.mockImplementation(async () => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: repainting ? read(50) : [] }] }] }] } }))
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100)).mockResolvedValueOnce(matchedResult(71, { composite: Buffer.from('lowered'), background: Buffer.from('lowered-bg') }))
      const { slides, completed, lastUploadedAt } = await render({ deckAnchor: true })
      expect(slides[2].text_geometry).toMatchObject({ headline_cap_px: 50 })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(2)
      // Composed again from the FIRST compose: its size the floor, its layout the collision baseline.
      expect(mocks.composeAtSize.mock.calls[1][0]).toMatchObject({ headlineSizePx: 71, sizeOnly: { fromPx: 40, bodyFontPx: 40, copy: COPY, firstMetrics: composed(40).metrics } })
      expect(slides[1].headline_match).toMatchObject({
        status: 'lowered', target_source: 'painted_siblings', median_cap_px: 50, wanted_px: 71, to_px: 71, lowered_from_px: 100, second_pass: true,
        first_pass: { status: 'matched', target_source: 'style_set', wanted_px: 100, to_px: 100 },
      })
      expect(slides[1].headline_font_px).toBe(71)
      // Now matched to paint: the legacy record says so.
      expect(slides[1]).toMatchObject({ headline_matched_to_paint: { from_px: 40, to_px: 71, painted_median_cap_px: 50 } })
      expect(lastUploadedAt('slide-2-matched2.png')?.toString()).toBe('lowered')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched2.png')
    })

    it('ENG-2207 review — pass 2: ONE sibling at the style set\'s size is no reason to lower (its 2× raise cap is not its size)', async () => {
      // First compose 40 px; pass 1 raised it to the style set's 100 px; one sibling then reads 70 px capitals (100 px type).
      await deck({}, noSpotProfile())
      let repainting = false
      mocks.repeats.mockImplementationOnce((async () => {
        repainting = true
        return { status: 'checked', repeats: [], unrelated: [], pictures: [], typeMismatch: [{ position: 3 }] }
      }) as never)
      const read = (capPx: number) => ['Dubai', 'Metro', 'Harbor'].map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } }))
      mocks.recognize.mockImplementation(async () => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: repainting ? read(70) : [] }] }] }] } }))
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100))
      const { slides } = await render({ deckAnchor: true })
      expect(slides[2].text_geometry).toMatchObject({ headline_cap_px: 70 })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect(slides[1].headline_font_px).toBe(100)
      expect(slides[1].headline_match).toMatchObject({ status: 'skipped', reason: 'already_close', target_source: 'painted_siblings', median_cap_px: 70, second_pass: true, first_pass: { status: 'matched', target_source: 'style_set', to_px: 100 } })
    })

    it('ENG-2207 review — pass 2 sets an under-tint inner slide back down by the same rule (`overTint`)', async () => {
      // Slide 2's reference is the under-tint one; slides 3 and 4 paint from references with no photo spot (their lettering repaints may run).
      const base = noSpotProfile()
      const [entry] = base.referenceSequence
      const tinted = { ...entry.layout!, photoSpots: [{ box: SPOT, overlayRoles: [], pixelReading: { analysedBox: { x: 0, y: 0, width: 1, height: 0.636 }, runOn: 0, underTint: true } }] }
      const profile = {
        ...base, referenceKind: 'reference_set', referenceCount: 4,
        referenceSequence: [entry, ...[2, 3, 4].map((position) => ({ ...entry, position, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: position === 2 ? tinted : entry.layout }))],
      } as unknown as CarouselStyleProfile
      await deck({}, profile, { styleUrls: [1, 2, 3, 4].map((n) => `https://storage.example/style-set-${n}.png`) })
      let repainting = false
      mocks.repeats.mockImplementationOnce((async () => {
        repainting = true
        return { status: 'checked', repeats: [], unrelated: [], pictures: [], typeMismatch: [{ position: 3 }, { position: 4 }] }
      }) as never)
      const read = (capPx: number) => [['Dubai', 'Metro', 'Harbor'], ['Abu', 'Dhabi', 'Rail']].flatMap((texts) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } })))
      mocks.recognize.mockImplementation(async () => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: repainting ? read(50) : [] }] }] }] } }))
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100)).mockResolvedValueOnce(matchedResult(71))
      const { slides } = await render({ deckAnchor: true })
      expect(slides[1].headline_match).toMatchObject({ status: 'lowered', to_px: 71, lowered_from_px: 100 })
      expect(mocks.composeAtSize.mock.calls.map(([asked]) => [(asked as { headlineSizePx: number }).headlineSizePx, (asked as { sizeOnly: { overTint?: string } }).sizeOnly.overTint])).toEqual([[100, 'inner'], [71, 'inner']])
    })

    it('ENG-2207 review — pass 2: siblings no larger than the first compose put the first compose back (`reverted`)', async () => {
      await deck({}, noSpotProfile())
      // The deck check (after pass 1) reads slides 3 and 4 in another typeface: their repaints' headlines read clean.
      let repainting = false
      mocks.repeats.mockImplementationOnce((async () => {
        repainting = true
        return { status: 'checked', repeats: [], unrelated: [], pictures: [], typeMismatch: [{ position: 3 }, { position: 4 }] }
      }) as never)
      const read = (capPx: number) => [['Dubai', 'Metro', 'Harbor'], ['Abu', 'Dhabi', 'Rail']].flatMap((texts) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } })))
      mocks.recognize.mockImplementation(async () => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: repainting ? read(26) : [] }] }] }] } }))
      const first = { ...composed(40), composite: Buffer.from('first-composite') }
      mocks.composeFallback.mockResolvedValueOnce(first)
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100))
      const { slides, lastUploadedAt } = await render({ deckAnchor: true })
      // 26 px capitals want 37 px: under the first compose's 40, so no compose; the first ships again.
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect(slides[1].headline_match).toMatchObject({ status: 'reverted', target_source: 'painted_siblings', median_cap_px: 26, wanted_px: 37, to_px: 40, lowered_from_px: 100, second_pass: true })
      expect(slides[1].headline_font_px).toBe(40)
      expect(lastUploadedAt('slide-2-matched2.png')?.toString()).toBe('first-composite')
    })

    it('ENG-2207 — painted siblings, when measured, win over the style set\'s size', async () => {
      // The set's reference says 100 px type (70 px capitals); the painted siblings measure 50 px capitals.
      await deck({ three: 50, four: 50 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(71))
      const { slides } = await render({ deckAnchor: true })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 71 })
      expect(slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 50, wanted_px: 71, to_px: 71 })
      expect(slides[1]).toMatchObject({ headline_matched_to_paint: { from_px: 40, to_px: 71, painted_median_cap_px: 50 } })
    })

    describe('ENG-2318 — a cover that falls back to the template', () => {
      /** Prod 937bef38: the cover's STYLE reference sets 48 px type (34 px capitals); the inside reference 51 px (36 px capitals). */
      const coverProfile = (coverPx = 48, innerPx = 51) => {
        const base = sizedProfile()
        const slotAt = (sizePx: number) => ({ ...(base.referenceSequence[0].layout as unknown as { headlineSlot: Record<string, unknown> }).headlineSlot, typography: { family: 'serif', sizePx, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 } })
        return {
          ...base,
          referenceKind: 'reference_set',
          referenceCount: 2,
          referenceSequence: [
            { ...base.referenceSequence[0], layout: { ...base.referenceSequence[0].layout!, headlineSlot: slotAt(coverPx) } },
            { ...base.referenceSequence[0], position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content', layout: { ...base.referenceSequence[0].layout!, headlineSlot: slotAt(innerPx) } },
          ],
        } as unknown as CarouselStyleProfile
      }
      const COVER_COPY = { headline: 'Red Metro Hub', body: 'Cover body.' }
      const COVER = { composedCopy: COVER_COPY }
      /** The cover fails to paint (the template draws it); the inner slides paint. */
      const coverDeck = async (caps: { three?: number; four?: number; body?: number }, profile: CarouselStyleProfile) => {
        await deck(caps, profile, profile.referenceSequence.length > 1 ? { styleUrls: ['https://storage.example/style-set-1.png', 'https://storage.example/style-set-2.png'] } : {})
        await coverHeadline()
        const read = mocks.generate.getMockImplementation()!
        mocks.generate.mockImplementation(async (paintOptions: PaintOptions) => {
          const prompt = paintOptions.prompt(paintOptions.model)
          if (prompt.includes('Red Metro Hub') && !['Built for riders', 'Dubai Metro Harbor', 'Abu Dhabi Rail'].some((headline) => prompt.includes(headline))) throw new Error('OpenRouter Image API error: 500')
          if (prompt.includes('Built for riders')) return { ...(await read({ ...paintOptions, prompt: () => 'Dubai Metro Harbor' } as PaintOptions)) }
          return read(paintOptions)
        })
      }

      it('is raised to its OWN style-set size times the deck\'s paint-to-reference ratio, never its siblings\' size; its body is left alone', async () => {
        // The siblings paint 72 px capitals on a 36 px target: 2×. The cover's 34 px capitals become 68 — 97 px type (the siblings' is 103).
        await coverDeck({ three: 72, four: 72, body: 28 }, coverProfile())
        mocks.composeFallback.mockResolvedValueOnce(composed(48, { ...COVER, metrics: { headline: { fontSizePx: 48, truncated: false }, body: { fontSizePx: 21 } } }))
        mocks.composeAtSize.mockResolvedValueOnce(matchedResult(97, { ...COVER, metrics: { headline: { fontSizePx: 97, truncated: false }, body: { fontSizePx: 21 } } }))
        const { slides, completed, lastUploadedAt } = await render({ deckAnchor: true })
        expect(slides[0].model).toBe('html')
        expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
        const asked = mocks.composeAtSize.mock.calls[0][0] as { sizeOnly: Record<string, unknown> }
        expect(asked).toMatchObject({ headlineSizePx: 97, slide: { position: 1 }, sizeOnly: { fromPx: 48, bodyFontPx: 21, copy: COVER_COPY, overTint: 'cover' } })
        expect(asked.sizeOnly).not.toHaveProperty('bodySizePx')
        expect(slides[0].headline_match).toEqual({
          status: 'matched', target_source: 'style_set', median_cap_px: 68, style_set_cap_px: 34, scale_ratio: 2, ratio_from_slides: [3, 4], wanted_px: 97, to_px: 97,
        })
        expect(slides[0]).toMatchObject({ headline_font_px: 97, body_font_px: 21, body_match: { status: 'skipped', reason: 'not_inner' } })
        // Not matched to its painted siblings: the legacy record stays off.
        expect(slides[0]).not.toHaveProperty('headline_matched_to_paint')
        expect(completed.renderMetadata).not.toHaveProperty('template_headline_match')
        expect(lastUploadedAt('slide-1-matched.png')?.toString()).toBe('matched-composite')
        expect((completed as unknown as { imageUrls: string[] }).imageUrls[0]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-1-matched.png')
      })

      it('its own size stands when no slide was measured (ratio 1), and one already at 85% of it is left alone', async () => {
        await coverDeck({}, coverProfile(48, 100))
        mocks.composeFallback.mockResolvedValueOnce(composed(48, COVER))
        const { slides } = await render({ deckAnchor: true })
        expect(mocks.composeAtSize).not.toHaveBeenCalled()
        // Never the inside references' 100 px.
        expect(slides[0].headline_match).toEqual({ status: 'skipped', reason: 'already_close', target_source: 'style_set', median_cap_px: 34, style_set_cap_px: 34, scale_ratio: 1, ratio_from_slides: [], wanted_px: 49 })
      })

      it('with no style-set size of its own (prod 88cd00d4: no style set), it takes its painted siblings\' size', async () => {
        await coverDeck({ three: 73, four: 73 }, unsizedProfile())
        mocks.composeFallback.mockResolvedValueOnce(composed(78, COVER))
        mocks.composeAtSize.mockResolvedValueOnce(matchedResult(96, COVER))
        const { slides } = await render({ deckAnchor: true })
        expect(slides[0].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 73, wanted_px: 104, to_px: 96 })
      })

      it('review — measured siblings with no STYLE target give no ratio: the cover takes their own median, never ratio 1', async () => {
        // The inside reference sets no headline size; the siblings paint 72 px capitals.
        const profile = coverProfile()
        delete (profile.referenceSequence[1].layout as unknown as { headlineSlot: { typography?: unknown } }).headlineSlot.typography
        await coverDeck({ three: 72, four: 72 }, profile)
        mocks.composeFallback.mockResolvedValueOnce(composed(48, COVER))
        mocks.composeAtSize.mockResolvedValueOnce(matchedResult(103, COVER))
        const { slides } = await render({ deckAnchor: true })
        expect(slides[2].text_geometry).not.toHaveProperty('target_headline_cap_px')
        expect(slides[0].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 72, wanted_px: 103, to_px: 103 })
      })

      it.each([
        ['their ratio', { headline_cap_px: 72, target_headline_cap_px: 36 }, { target_source: 'style_set', median_cap_px: 68, style_set_cap_px: 34, scale_ratio: 2, ratio_from_slides: [2, 3, 4], wanted_px: 97 }],
        ['with no STYLE target, their median', { headline_cap_px: 72 }, { target_source: 'painted_siblings', median_cap_px: 72, wanted_px: 103 }],
      ])('review — a redo of the cover alone reads the kept slides\' records: %s', async (_name, text_geometry, wanted) => {
        await coverDeck({}, coverProfile())
        mocks.composeFallback.mockResolvedValueOnce(composed(48, COVER))
        mocks.composeAtSize.mockResolvedValueOnce(matchedResult(wanted.wanted_px, COVER))
        const { slides } = await render({
          redoCoverOf: {
            id: 'variant-source', image_urls: [1, 2, 3, 4].map((n) => `https://storage.example/source-${n}.png`),
            render_metadata: { width: 1080, height: 1350, slides: [{ position: 1, model: 'html' }, ...[2, 3, 4].map((position) => ({ position, model: 'gpt-image-2.5-flare', status: 'needs_review', reason_codes: [], text_geometry }))] },
          },
        })
        expect(slides[1]).toMatchObject({ kept_from_variant: 'variant-source' })
        expect(slides[0].headline_match).toEqual({ status: 'matched', ...wanted, to_px: wanted.wanted_px })
      })
    })

    it('ENG-2207 staging test switch — honoured only on a Vercel preview, for the one workspace it names', () => {
      const on = { A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: 'workspace-w', VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv
      expect(styleSetHeadlineForcedForTests('workspace-w', on)).toBe(true)
      expect(styleSetHeadlineForcedForTests('workspace-w', { ...on, A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: ' workspace-w ' })).toBe(true)
      // Production, a local run or script (no VERCEL_ENV), another workspace, the switch unset or blank: off.
      expect(styleSetHeadlineForcedForTests('workspace-w', { ...on, VERCEL_ENV: 'production' })).toBe(false)
      expect(styleSetHeadlineForcedForTests('workspace-w', { A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: 'workspace-w' } as unknown as NodeJS.ProcessEnv)).toBe(false)
      expect(styleSetHeadlineForcedForTests('workspace-other', on)).toBe(false)
      expect(styleSetHeadlineForcedForTests('workspace-w', { VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv)).toBe(false)
      expect(styleSetHeadlineForcedForTests('workspace-w', { ...on, A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: '  ' })).toBe(false)
      expect(styleSetHeadlineForcedForTests(null, on)).toBe(false)
    })

    it('ENG-2207 staging test switch — on: measured painted siblings count as unread, so the style set\'s target; the ratio still reads them', async () => {
      vi.stubEnv('VERCEL_ENV', 'preview')
      vi.stubEnv('A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE', 'workspace-w')
      await deck({ three: 50, four: 50 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(100))
      const { slides, completed } = await render({ deckAnchor: true })
      expect(slides[2].text_geometry).toMatchObject({ headline_cap_px: 50, target_headline_cap_px: 70 })
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 100 })
      // 50 / 70 measured on slides 3 and 4: under 1, held at 1.
      expect(slides[1].headline_match).toEqual({
        status: 'matched', target_source: 'style_set', median_cap_px: 70, style_set_cap_px: 70, scale_ratio: 1, ratio_from_slides: [3, 4],
        wanted_px: 100, to_px: 100, forced_for_test: true,
      })
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(completed.renderMetadata).not.toHaveProperty('template_headline_match')
    })

    it.each([
      { when: 'on production', env: { VERCEL_ENV: 'production', A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: 'workspace-w' } },
      { when: 'for another workspace', env: { VERCEL_ENV: 'preview', A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: 'workspace-other' } },
      { when: 'unset', env: { VERCEL_ENV: 'preview', A47_FORCE_STYLE_SET_HEADLINE_WORKSPACE: '' } },
    ])('ENG-2207 staging test switch — off $when: the painted siblings win as always', async ({ env }: { env: Record<string, string> }) => {
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
      await deck({ three: 50, four: 50 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(71))
      const { slides } = await render({ deckAnchor: true })
      expect(slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 50, wanted_px: 71, to_px: 71 })
    })

    it('never touches a slide whose words took the plain page, and says so', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, { textOnlyPage: true }))
      const { slides } = await render({ deckAnchor: true })
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(slides[1].headline_match).toMatchObject({ status: 'skipped', reason: 'not_picture_branch' })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
    })

    /** Renders with `deadlineAt` 110 s away, the clock moved on `skewMs` once the paint is over. */
    const renderLate = async (skewMs: number) => {
      const realNow = Date.now.bind(Date)
      const deadlineAt = realNow() + 110_000
      let skew = 0
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skew)
      // The clock moves once the three painted slides' word checks are in: the paint is over.
      const check = mocks.words.getMockImplementation()!
      let checked = 0
      mocks.words.mockImplementation(async (...args: unknown[]) => {
        const out = await check(...args)
        if (++checked === 3) skew = skewMs
        return out
      })
      try {
        return { ...(await render({ deckAnchor: true, deadlineAt })), deadlineAt }
      } finally {
        clock.mockRestore()
      }
    }

    it('ENG-2207 — prod: the paint ends with about 60 s left (none above the route headroom); pass 1 still runs, to 20 s before the deadline', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86))
      const { slides, deadlineAt } = await renderLate(50_000)
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect((mocks.composeAtSize.mock.calls[0][0] as { deadlineAt: number }).deadlineAt).toBe(deadlineAt - 20_000)
      expect(slides[1].headline_match).toMatchObject({ status: 'matched' })
      const leftMs = (slides[1].headline_match as { left_ms: number }).left_ms
      expect(leftMs).toBeGreaterThan(35_000)
      expect(leftMs).toBeLessThanOrEqual(40_000)
    })

    it('ENG-2207 — with time to spare, pass 1 runs first and leaves the repeat check its window, and the check runs', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86))
      // 50 s above the 60 s headroom: the repeat check's 20 s are kept back.
      const { slides, deadlineAt } = await renderLate(0)
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect((mocks.composeAtSize.mock.calls[0][0] as { deadlineAt: number }).deadlineAt).toBe(deadlineAt - 60_000 - 20_000)
      const leftMs = (slides[1].headline_match as { left_ms: number }).left_ms
      expect(leftMs).toBeGreaterThan(25_000)
      expect(leftMs).toBeLessThanOrEqual(30_000)
      expect(mocks.repeats).toHaveBeenCalled()
      // Before every review pass that ran (the readability look, the repeat check).
      const composedAt = mocks.composeAtSize.mock.invocationCallOrder[0]
      for (const pass of [mocks.coverReadable, mocks.repeats]) {
        for (const order of pass.mock.invocationCallOrder) expect(order).toBeGreaterThan(composedAt)
      }
    })

    it('ENG-2207 — under 8 s before its own end, pass 1 stands down: no_time', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      // 25 s left: no window for the repeat check, 5 s before the 20 s reserve.
      const { slides } = await renderLate(85_000)
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      expect(slides[1].headline_match).toMatchObject({ status: 'skipped', reason: 'no_time', median_cap_px: 60, wanted_px: 86 })
      expect((slides[1].headline_match as { left_ms: number }).left_ms).toBeLessThanOrEqual(5_000)
    })

    it('ENG-2207 — a deck not painted from raw references records nothing', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValue(composed(40))
      const { slides, completed } = await render({ deckAnchor: true, referenceMode: 'structured' })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      for (const slide of slides) expect(slide).not.toHaveProperty('headline_match')
      expect(completed.renderMetadata).not.toHaveProperty('template_headline_match')
    })

    it('ENG-2207 — a second match after the review passes, when their repaints set the painted siblings larger', async () => {
      await deck({ three: 40, four: 40 })
      // The siblings measure 40 px capitals until the type-size repaint, then 66 px.
      let repainting = false
      const paint = mocks.generate.getMockImplementation()!
      mocks.generate.mockImplementation(async (options: PaintOptions & { closingNote?: string }) => {
        if (options.closingNote?.includes('TYPE SIZE:')) repainting = true
        return paint(options)
      })
      const read = (capPx: number) => [['Dubai', 'Metro', 'Harbor'], ['Abu', 'Dhabi', 'Rail']].flatMap((texts) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: 100 + index * 200, y0: 1000, x1: 280 + index * 200, y1: 1000 + capPx } })))
      mocks.recognize.mockImplementation(async () => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words: read(repainting ? 66 : 40) }] }] }] } }))
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(57)).mockResolvedValueOnce(matchedResult(94, { composite: Buffer.from('matched-2'), background: Buffer.from('matched-2-bg') }))
      const { slides, completed, lastUploadedAt } = await render({ deckAnchor: true })
      expect(slides[2].text_geometry).toMatchObject({ headline_cap_px: 66 })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(2)
      // The second starts from the first match: its size, words and picture.
      expect(mocks.composeAtSize.mock.calls[1][0]).toMatchObject({ headlineSizePx: 94, picture: PICTURE, sizeOnly: { fromPx: 57, copy: COPY } })
      expect(slides[1].headline_match).toEqual({
        status: 'matched', target_source: 'painted_siblings', median_cap_px: 66, wanted_px: 94, to_px: 94, second_pass: true,
        first_pass: { status: 'matched', target_source: 'painted_siblings', median_cap_px: 40, wanted_px: 57, to_px: 57 },
      })
      // The legacy record: from the first compose's size to the one that ships.
      expect(slides[1]).toMatchObject({ headline_font_px: 94, headline_matched_to_paint: { from_px: 40, to_px: 94, painted_median_cap_px: 66 } })
      expect(lastUploadedAt('slide-2-matched2.png')?.toString()).toBe('matched-2')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched2.png')
      // One layout metric for the slide: the second match's.
      const metrics = (completed.renderMetadata.layout_metrics as Array<{ position: number; backgroundUrl: string }>).filter((metric) => metric.position === 2)
      expect(metrics.map((metric) => metric.backgroundUrl)).toEqual(['https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched2-bg.png'])
    })

    it('ENG-2207 — a later pass sees the matched slide: the repeat check is shown its composite', async () => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86))
      await render({ deckAnchor: true })
      expect(mocks.repeats).toHaveBeenCalled()
      const shown = mocks.repeats.mock.calls[0][0] as Array<{ position: number; png: Buffer }>
      expect(shown.find((slide) => slide.position === 2)?.png.toString()).toBe('matched-composite')
    })

    it.each([
      { when: 'no size fits', reason: 'no_size_fit', arrange: () => mocks.composeAtSize.mockResolvedValueOnce(null) },
      { when: 'the compose fails', reason: 'error', arrange: () => mocks.composeAtSize.mockRejectedValueOnce(new Error('satori exploded')) },
      { when: 'its words changed', reason: 'copy_changed', arrange: () => mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86, { composedCopy: { headline: 'Built for', body: COPY.body } })) },
      { when: 'one of its two uploads fails', reason: 'upload_failed', arrange: () => mocks.composeAtSize.mockResolvedValueOnce(matchedResult(86)), failUpload: 'slide-2-matched-bg.png' },
    ])('keeps the slide as it was when $when', async ({ arrange, reason, failUpload }: { arrange: () => void; reason: string; failUpload?: string }) => {
      await deck({ three: 60, four: 60 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40))
      arrange()
      const result = await render({ deckAnchor: true, ...(failUpload ? { failUpload } : {}) })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      expect(result.slides[1].headline_font_px).toBe(40)
      expect(result.slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(result.slides[1].headline_match).toEqual({ status: 'skipped', reason, target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86 })
      expect((result.completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2.png')
    })
  })

  describe('ENG-2208 — a template slide looks like its painted siblings', () => {
    const deck = async (caps: { headline?: number; body?: number }, profile = sizedProfile()) => {
      setup({ noAsk: true, profile, moreArtwork: 2 })
      mocks.probeAt.mockResolvedValue({ status: 'none' })
      const context = (await mocks.loadContext()) as { input: { slides: Array<Record<string, unknown>> } }
      context.input.slides[2] = { ...context.input.slides[2], headline: 'Dubai Metro Harbor' }
      context.input.slides[3] = { ...context.input.slides[3], headline: 'Abu Dhabi Rail' }
      const paint = mocks.generate.getMockImplementation()!
      mocks.generate.mockImplementation(async (options: PaintOptions) => {
        if (options.prompt(options.model).includes('Built for riders')) throw new Error('OpenRouter Image API error: 500')
        return paint(options)
      })
      const read = (texts: string[], capPx: number, y0: number, x0 = 100) => texts.map((text, index) => ({ text, confidence: 95, bbox: { x0: x0 + index * 200, y0, x1: x0 + 180 + index * 200, y1: y0 + capPx } }))
      const words = [...(caps.headline ? [...read(['Dubai', 'Metro', 'Harbor'], caps.headline, 1000, 90), ...read(['Abu', 'Dhabi', 'Rail'], caps.headline, 1000, 90)] : []), ...(caps.body ? read(['for', 'slide'], caps.body, 1120) : [])]
      mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } })
    }
    const COPY = { headline: 'Built for riders', body: 'Body copy for slide 2.' }
    const PICTURE = Buffer.from('the-rescue-picture')
    const SIGN = [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]
    const logo = { box: { x: 0.055, y: 0.044, width: 0.13, height: 0.05 }, alignX: 'left', alignY: 'top', source: 'workspace_logo_setting', movedOffText: false }
    const composed = (headlinePx: number, bodyPx: number, extra: Record<string, unknown> = {}) => ({
      composite: plainPaint, background: plainPaint, composedCopy: COPY, picture: PICTURE, pictureProtect: SIGN,
      metrics: {
        headline: { fontSizePx: headlinePx, truncated: false }, body: { fontSizePx: bodyPx, truncated: false },
        textBlocks: [{ slot: 'headline', left: 86, top: 940, right: 990, bottom: 1010 }, { slot: 'body', left: 86, top: 1030, right: 900, bottom: 1110 }],
        logo, logoBackingPlate: { color: '#111111', low_ink_share: 0.4, style: 'shadow' },
        photoFit: { edits: ['text_safe_crop'], scale: 1.2, protected: 1 },
        underCopyGradient: { scrims: [{ side: 'bottom', solidFrom: 940, solidTo: 1350, rampFrom: 670, opacity: 0.55, color: 'black' }], minContrast: 7.4 },
      },
      ...extra,
    })

    it('records the template\'s text geometry, photo crop, gradient and logo in the painted slides\' terms, and its crop keeps the photo\'s lettering', async () => {
      await deck({ headline: 30, body: 22 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 30))
      const { slides, completed } = await render({ deckAnchor: true })
      const call = mocks.composeFallback.mock.calls[0][0] as { photoProtect?: (picture: Buffer) => Promise<unknown> }
      expect(typeof call.photoProtect).toBe('function')
      expect(slides[1]).toMatchObject({
        model: 'html',
        template_text_geometry: { headline_cap_px: 28, body_cap_px: 21, copy_top_px: 940, copy_left_px: 86 },
        photo_fit: { edits: ['text_safe_crop'], scale: 1.2, protected: 1 },
        under_copy_gradient: { copy_scrims: [{ side: 'bottom', solidFrom: 940, solidTo: 1350, rampFrom: 670, opacity: 0.55, color: 'black' }], min_contrast: 7.4 },
        logo_stamp: { box: logo.box, moved_off_text: false, backing_plate: { color: '#111111', low_ink_share: 0.4, style: 'shadow' } },
      })
      // The painted siblings record the same terms: body capitals and where their copy starts (on the delivered
      // slide: read at row 1000 of the 1,440 px paint, 90 rows of it cropped off the top).
      expect(slides[2].text_geometry).toMatchObject({ headline_cap_px: 30, body_cap_px: 22, copy_top_px: 910, copy_left_px: 90 })
      // The export puts the logo where it was stamped.
      expect(completed.renderMetadata.layout_metrics).toEqual(expect.arrayContaining([
        expect.objectContaining({ position: 2, logoStamp: { box: logo.box, alignX: 'left', alignY: 'top', movedOffText: false, backingPlate: { color: '#111111', low_ink_share: 0.4, style: 'shadow' } } }),
      ]))
    })

    it('raises a template body under 85% of its painted siblings\' median, the headline held, under its own name; the export takes the size', async () => {
      // Headline capitals 30 px: the template's 40 px headline (28 px capitals) is already close. Body capitals 28 px: 40 px type.
      await deck({ headline: 30, body: 28 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      mocks.composeAtSize.mockResolvedValueOnce({ ...composed(40, 40), composite: Buffer.from('body-composite'), background: Buffer.from('body-bg') })
      const { slides, completed, lastUploadedAt } = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      // The headline is already close: held at 40 px; the body searched from 40 down, never under 30 (a 15% gain).
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({
        headlineSizePx: 40, picture: PICTURE, pictureProtect: SIGN,
        sizeOnly: { fromPx: 40, bodyFontPx: 26, bodySizePx: 40, minBodyPx: 30, copy: COPY },
      })
      expect(mocks.composeAtSize.mock.calls[0][0].sizeOnly).not.toHaveProperty('minHeadlinePx')
      expect(slides[1].headline_match).toMatchObject({ status: 'skipped', reason: 'already_close' })
      expect(slides[1].body_match).toEqual({ status: 'matched', median_cap_px: 28, wanted_px: 40, from_px: 26, to_px: 40 })
      expect(slides[1]).toMatchObject({ headline_font_px: 40, body_font_px: 40 })
      expect(slides[1]).not.toHaveProperty('headline_matched_to_paint')
      expect(lastUploadedAt('slide-2-matched.png')?.toString()).toBe('body-composite')
      expect((completed as unknown as { imageUrls: string[] }).imageUrls[1]).toBe('https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched.png')
      const metric = (completed.renderMetadata.layout_metrics as Array<Record<string, unknown>>).find((entry) => entry.position === 2)!
      expect(metric).toMatchObject({ backgroundUrl: 'https://storage.example/CarouselVariants/run-w/variant-w/slide-2-matched-bg.png', bodyFontPx: 40 })
      expect(metric).not.toHaveProperty('headlineFontPx')
    })

    it('leaves a template body already at 85% of the painted median alone', async () => {
      await deck({ headline: 30, body: 28 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 36))
      const close = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      expect(close.slides[1].body_match).toEqual({ status: 'skipped', reason: 'already_close', median_cap_px: 28, wanted_px: 40, from_px: 36 })
    })

    it('a compose whose body came back no larger is no match: the slide stays as it was', async () => {
      await deck({ headline: 30, body: 28 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      mocks.composeAtSize.mockResolvedValueOnce(composed(40, 26))
      const same = await render({ deckAnchor: true })
      expect(same.slides[1].body_match).toEqual({ status: 'skipped', reason: 'no_size_fit', median_cap_px: 28, wanted_px: 40, from_px: 26 })
      expect(same.slides[1].body_font_px).toBe(26)
      expect(same.uploadedAt('slide-2-matched.png')).toBeUndefined()
    })

    it('with no painted body measured the slide says why', async () => {
      await deck({ headline: 30 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      const unmeasured = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).not.toHaveBeenCalled()
      expect(unmeasured.slides[1].body_match).toEqual({ status: 'skipped', reason: 'too_few_measured' })
    })

    it('review — the body match stands on its own siblings\' measures: no headline size at all, the body still matches', async () => {
      await deck({ body: 28 }, unsizedProfile())
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      mocks.composeAtSize.mockResolvedValueOnce({ ...composed(40, 40), composite: Buffer.from('body-composite') })
      const { slides, completed } = await render({ deckAnchor: true })
      expect(slides[1].headline_match).toEqual({ status: 'skipped', reason: 'no_size_source' })
      expect(completed.renderMetadata.template_headline_match).toEqual({ status: 'skipped', reason: 'no_size_source' })
      expect(slides[1].body_match).toEqual({ status: 'matched', median_cap_px: 28, wanted_px: 40, from_px: 26, to_px: 40 })
      expect(slides[1].body_font_px).toBe(40)
    })

    it('ENG-2208 review — headline and body are searched in ONE compose, each never under what would ship alone, both shipped together', async () => {
      await deck({ headline: 60, body: 28 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      mocks.composeAtSize.mockResolvedValueOnce({ ...composed(86, 40), composite: Buffer.from('both-composite') })
      const { slides, completed, lastUploadedAt } = await render({ deckAnchor: true })
      expect(mocks.composeAtSize).toHaveBeenCalledTimes(1)
      // 60 px capitals: 86 px wanted, 73 px the least that matches but 46 px a 15% gain; 28 px body capitals: 40 px, 30 px.
      expect(mocks.composeAtSize.mock.calls[0][0]).toMatchObject({ headlineSizePx: 86, sizeOnly: { fromPx: 40, bodyFontPx: 26, bodySizePx: 40, minHeadlinePx: 46, minBodyPx: 30 } })
      expect(slides[1].headline_match).toEqual({ status: 'matched', target_source: 'painted_siblings', median_cap_px: 60, wanted_px: 86, to_px: 86 })
      expect(slides[1].body_match).toEqual({ status: 'matched', median_cap_px: 28, wanted_px: 40, from_px: 26, to_px: 40 })
      expect(slides[1]).toMatchObject({ headline_font_px: 86, body_font_px: 40, headline_matched_to_paint: { from_px: 40, to_px: 86 } })
      expect(lastUploadedAt('slide-2-matched.png')?.toString()).toBe('both-composite')
      const metrics = (completed.renderMetadata.layout_metrics as Array<Record<string, unknown>>).filter((entry) => entry.position === 2)
      expect(metrics).toHaveLength(1)
      expect(metrics[0]).toMatchObject({ headlineFontPx: 86, bodyFontPx: 40 })
    })

    it('ENG-2208 review — one slot that changed without reaching its own bar holds the other back: nothing ships', async () => {
      await deck({ headline: 60, body: 28 })
      mocks.composeFallback.mockResolvedValueOnce(composed(40, 26))
      mocks.composeAtSize.mockResolvedValueOnce(composed(41, 40))
      const { slides, uploadedAt } = await render({ deckAnchor: true })
      expect(slides[1].headline_match).toMatchObject({ status: 'skipped', reason: 'too_little_gain', to_px: 41 })
      expect(slides[1].body_match).toMatchObject({ status: 'skipped', reason: 'held_by_other', to_px: 40 })
      expect(slides[1]).toMatchObject({ headline_font_px: 40, body_font_px: 26 })
      expect(uploadedAt('slide-2-matched.png')).toBeUndefined()
    })
  })

  it('paintedTypeTooSmall: with a STYLE target, under 65% of it only; with none, under 70% of three or more inner siblings', () => {
    expect(paintedTypeTooSmall({ capPx: 45, targetCapPx: 70, siblingCapsPx: [] })).toEqual({ small: true, wantedCapPx: 70 })
    expect(paintedTypeTooSmall({ capPx: 46, targetCapPx: 70, siblingCapsPx: [] })).toEqual({ small: false, wantedCapPx: 70 })
    // Review — a slide that meets its own target is never flagged, however large the rest of the deck is.
    expect(paintedTypeTooSmall({ capPx: 50, targetCapPx: 70, siblingCapsPx: [90, 90, 90] })).toEqual({ small: false, wantedCapPx: 70 })
    // No reference size: the median of the OTHER inner slides, read only from three of them.
    expect(paintedTypeTooSmall({ capPx: 30, targetCapPx: undefined, siblingCapsPx: [60, 64] })).toBeNull()
    expect(paintedTypeTooSmall({ capPx: 30, targetCapPx: undefined, siblingCapsPx: [60, 64, 70] })).toEqual({ small: true, wantedCapPx: 64, deckMedianCapPx: 64 })
    expect(paintedTypeTooSmall({ capPx: 50, targetCapPx: undefined, siblingCapsPx: [60, 64, 70] })).toEqual({ small: false, wantedCapPx: 64, deckMedianCapPx: 64 })
    expect(paintedTypeTooSmall({ capPx: undefined, targetCapPx: 70, siblingCapsPx: [80, 80, 80] })).toBeNull()
  })

  it('review — a painted end card is never checked for its size', async () => {
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    // The loaded context, with slide 2 made the deck's end card.
    const context = (await mocks.loadContext()) as { input: { slides: Array<Record<string, unknown>> } }
    context.input.slides[1] = { ...context.input.slides[1], endCard: true }
    readAs(30, 66)
    const { slides } = await render({ deckAnchor: true })
    expect(mocks.generate.mock.calls.filter((call) => noteOf(call).includes('TYPE SIZE:'))).toHaveLength(0)
    expect(slides[1]).not.toHaveProperty('type_size')
  })

  it('review — the repaint keeps the slide\'s typeface brief, and a legibility note never contradicts its wrapping', async () => {
    setup({ noAsk: true, profile: sizedProfile() })
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    mocks.coverReadable
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
      .mockResolvedValueOnce({ status: 'checked', looked: ['Built for riders'], hardToRead: ['Built for riders'], unmeasured: [] })
      .mockResolvedValueOnce({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })
    readAs(30, 66)
    const { slides, uploadedAt } = await render({ deckAnchor: true })
    // The legibility repaint ran (and was kept) first.
    expect(uploadedAt('slide-2-legible.png')).toBeDefined()
    const repaint = slideCalls().find((call) => noteOf(call).includes('TYPE SIZE:'))!
    expect(noteOf(repaint)).not.toContain('READABLE WORDS')
    expect(noteOf(repaint)).not.toContain('layout as they are')
    expect(slides[1].type_size).toMatchObject({ repaint: { status: 'kept' } })
  })
})
