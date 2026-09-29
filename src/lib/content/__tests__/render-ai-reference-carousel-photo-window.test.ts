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

const mocks = vi.hoisted(() => ({
  loadContext: vi.fn(),
  generate: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
  composeFallback: vi.fn(),
  recognize: vi.fn(),
  probeAt: vi.fn(),
  probe: vi.fn(),
  figure: vi.fn(),
  download: vi.fn(),
  words: vi.fn(),
}))

vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
  composeHtmlFallbackSlide: (...args: unknown[]) => mocks.composeFallback(...args),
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
vi.mock('@/lib/content/extract-carousel-media-layer', async (original) => ({
  ...(await original<typeof import('@/lib/content/extract-carousel-media-layer')>()),
  probeCarouselSlideMediaAt: (...args: unknown[]) => mocks.probeAt(...args),
  probeCarouselSlideMedia: (...args: unknown[]) => mocks.probe(...args),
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
  CAROUSEL_COPY_REPAINT_USAGE_TAG,
  preferPaint,
  PHOTO_WINDOW_CONTENT_USAGE_TAG,
  PHOTO_WINDOW_REPAINT_USAGE_TAG,
  renderAiReferenceCarouselForRun,
} from '@/lib/content/render-ai-reference-carousel'
import { PHOTO_DESK_NO_PHOTO_ARTWORK } from '@/lib/content/carousel-photo-desk'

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
/** GPT paints 1080x1440; the window is asked for from the top edge to 855 px (45 trimmed + 60% of 1350). */
const windowPaint = (key: [number, number, number], bottom = 855) => png(1080, 1440, (_x, y) => (y < bottom ? key : [18, 18, 22]))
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
  second?: 'artwork'
  /** The artwork slide names a CONFIRMED person: ENG-889's figure ban, set by the context load. */
  secondFigureBan?: true
  /** The brand's logo is stamped (ENG-803): a mark and a placement. */
  logo?: true
  /** A deck with no photo ask (the desk ran for its photo-spot slides only). */
  noAsk?: true
  /** The operator attached their own photos (no policy): the loader reads that as a photo ask. */
  operatorAsk?: true
  /** The cover photo's credit (a Commons CC BY-SA photo, say). */
  coverCredit?: string
}) {
  const photoData = `data:image/png;base64,${PHOTO.toString('base64')}`
  const slides = [
    {
      position: 1, kind: 'cover', headline: 'Blue Line opens', body: 'The 30 km line links Mirdif and Al Warqa.',
      resolvedImageUrl: photoData,
      asset: {
        assetType: 'real_photo', reasonCode: 'web_search_relevant_image', sourceUrl: 'https://news.example/blue-line', credit: options.coverCredit ?? 'Photo: news.example',
        candidateId: 'visual-search-image-1', reasonCodes: ['web_photo_placed'],
        photoDesk: { outcome: 'placed', candidate_id: 'visual-search-image-1', source_url: 'https://news.example/blue-line', scores: { total: 0.9, semantic: 0.9, entity: 0.2, same_event: true }, checks: {}, checks_passed: ['size', 'sharpness'] },
      },
    },
    {
      position: 2, kind: 'body', headline: 'Built for riders', body: 'Body copy for slide 2.',
      asset: options.second === 'artwork'
        ? { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: [PHOTO_DESK_NO_PHOTO_ARTWORK], ...(options.secondFigureBan ? { figureBan: 'slide' } : {}) }
        : { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' },
    },
  ] as unknown as CarouselRenderSlide[]
  const prepared = {
    image: { base64: REFERENCE.toString('base64'), mimeType: 'image/png' },
    trace: { index: 0, label: 'style', host: 'storage.example', status: 'loaded', facesDetected: 0, facesMasked: 0 },
    styleSummary: `STYLE, DESCRIBED — this is what to take from the STYLE reference:\n- Palette: #111111, #ffffff, #b45a3c\n- Typography: heavy serif\n- Composition: picture on top\n- Treatment: ${options.treatment ?? 'photographic, full colour'}`,
  }
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-w', contentOutputId: 'output-w', width: 1080, height: 1350,
      theme: {
        background: '#111111', surface: '#1a1a1a', foreground: '#ffffff', muted: '#888888', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter', brandName: 'A47',
        ...(options.logo ? { brandMarkUrl: LOGO_URL, logoPlacement: { position: 'top-left', size: 'large' } } : {}),
      },
      styleProfile: options.profile ?? profileWithSpots([SPOT]),
      slides,
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    adHocStyleReferenceUrls: [STYLE_URL],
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
    ...(options.noAsk ? {} : { photoPolicy: 'real_photos', noIllustrations: true }),
    // The loader's one reading of the ask (`carouselPhotoAsk`): the operator's own photos count too.
    ...(options.operatorAsk ? { photoAsk: true } : {}),
    photoDesk: { scope: options.noAsk ? 'photo_spots' : 'photo_ask', desk_slides: [1], windows: {}, candidates: 3, measured: 3, web_searches: [], commons: { status: 'completed', queries: [], photos: 1 }, pairs_checked: 3, pairs_passed: 1, duplicate_groups: 0, subject_repeat_penalties: [] },
    referencePrewarm: {
      warm: () => {},
      take: (url: string) => (url === STYLE_URL ? Promise.resolve(prepared) : undefined),
      snapshot: () => ({ references: 1, startedAt: null, finishedAt: null }),
    },
  })
}

async function render(options: { deckAnchor?: boolean; referenceMode?: 'raw' | 'structured'; deadlineAt?: number } = {}) {
  const storageApi = {
    upload: vi.fn().mockResolvedValue({ error: null }),
    getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
    createSignedUrl: vi.fn().mockResolvedValue({ data: { signedUrl: CONTENT_URL }, error: null }),
  }
  const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient
  await renderAiReferenceCarouselForRun({ runId: 'run-w', serviceClient, expectedWorkspaceId: 'workspace-w', referenceMode: options.referenceMode ?? 'raw', deckAnchor: options.deckAnchor ?? false, ...(options.deadlineAt ? { deadlineAt: options.deadlineAt } : {}) })
  const completed = mocks.completeVariant.mock.calls.at(-1)![0] as {
    qaSnapshot: { reasonCodes: string[] }
    renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> }
  }
  const uploaded = (index: number) => storageApi.upload.mock.calls.find((call) => call[0] === `CarouselVariants/run-w/variant-w/slide-${index + 1}.png`)?.[1] as Buffer | undefined
  const anchorUploads = () => storageApi.upload.mock.calls.filter((call) => call[0] === 'CarouselVariants/run-w/variant-w/references/deck-anchor.png').map((call) => call[1] as Buffer)
  return { completed, slides: completed.renderMetadata.slides, uploaded, anchorUploads }
}

/** OCR reads the cover's words inside the window's box: a hard composite there would cover the copy. */
const wordsInWindow = () => {
  const words = ['Blue', 'Line', 'opens', 'The', '30', 'km', 'line', 'links', 'Mirdif', 'and', 'Al', 'Warqa.'].map((text, index) => ({
    text, confidence: 95, bbox: { x0: 120 + (index % 6) * 140, y0: 300 + Math.floor(index / 6) * 60, x1: 240 + (index % 6) * 140, y1: 340 + Math.floor(index / 6) * 60 },
  }))
  return { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } }
}
const coverCalls = () => mocks.generate.mock.calls.filter((call) => promptOf(call).includes('Blue Line opens'))
const keyOf = (prompt: string): [number, number, number] => (prompt.includes('flat solid colour, #00FF66') ? GREEN : MAGENTA)

beforeEach(() => {
  vi.clearAllMocks()
  // ENG-889 — the painted words are read (it needs a key) and pass their check, unless a test says
  // otherwise: an unread paint never beats the paint standing (review, 1 Oct).
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.words.mockResolvedValue({ status: 'match', cutAtEdge: [] })
  mocks.createVariant.mockResolvedValue({ id: 'variant-w', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({ id: 'variant-w', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls }))
  mocks.composeFallback.mockResolvedValue({ composite: plainPaint, background: plainPaint })
  mocks.recognize.mockResolvedValue({ data: { blocks: null } })
  mocks.probeAt.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
  mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
  mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
  mocks.download.mockImplementation(async (url: string) => (url === LOGO_URL ? { base64: LOGO.toString('base64'), mime: 'image/png' } : null))
  // Every window paint puts the window where it was asked for, in the key the prompt names.
  mocks.generate.mockImplementation(async (options: PaintOptions) => {
    const prompt = options.prompt(options.model)
    const bytes = prompt.includes('PHOTO WINDOW — HARD CONSTRAINT') ? await windowPaint(keyOf(prompt)) : plainPaint
    return { bytes, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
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
    const second = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    expect(optionsOf(second).referenceImageUrls).toContain('https://storage.example/CarouselVariants/run-w/variant-w/references/deck-anchor.png')
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, anchored_slides: 1, source: { position: 1, paint: 'first', word_check: 'match' } })
  })

  it('ENG-889 — a window cover with nothing placeable on its first paint anchors the deck with what it shipped, never the keyed paint', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    // No photo ask: the desk's photo may be redrawn when no window can take it.
    setup({ noAsk: true })
    // Every paint forgets the window, and OCR puts the copy in the window's box, so neither the
    // window nor the hard composite can place the photo: the cover ships its redrawing.
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    const words = ['Blue', 'Line', 'opens', 'The', '30', 'km', 'line', 'links', 'Mirdif', 'and', 'Al', 'Warqa.'].map((text, index) => ({
      text, confidence: 95, bbox: { x0: 120 + (index % 6) * 140, y0: 300 + Math.floor(index / 6) * 60, x1: 240 + (index % 6) * 140, y1: 340 + Math.floor(index / 6) * 60 },
    }))
    mocks.recognize.mockResolvedValue({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: '', words }] }] }] } })
    const { completed, slides, anchorUploads } = await render({ deckAnchor: true })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'redraw' })
    expect(anchorUploads()).toHaveLength(1)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, source: { paint: 'photo_window', word_check: 'match' } })
    // The shipped paint's words were read again before it could anchor the deck.
    expect((slides[0].word_check as { attempts: Array<{ attempt: string }> }).attempts.map((entry) => entry.attempt)).toContain('photo_window')
    // The anchor went up once the chain had finished: slide 2 was painted after the content paint.
    const calls = mocks.generate.mock.calls
    const contentAt = calls.findIndex((call) => optionsOf(call).usageTag === PHOTO_WINDOW_CONTENT_USAGE_TAG)
    const secondAt = calls.findIndex((call) => promptOf(call).includes('Built for riders'))
    expect(secondAt).toBeGreaterThan(contentAt)
  })

  it('never ships garbled words to rescue a window: a window repaint whose words fail loses to the first paint, hard-composited (review, 1 Oct)', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    setup({})
    // The first paint forgets its window but paints the words right; the other-key repaint gets the
    // window right and garbles the words.
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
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
      return { bytes, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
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
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    let coverChecks = 0
    mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => {
      if (!params.expected.includes('Blue Line opens')) return { status: 'match', cutAtEdge: [] }
      coverChecks += 1
      // The paint and its window repaint read right; the pasted slide has lost a line.
      return coverChecks === 3 ? { status: 'mismatch', misspelled: [], missing: ['The 30 km line links Mirdif and Al Warqa.'], unexpectedText: [], cutAtEdge: [] } : { status: 'match', cutAtEdge: [] }
    })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'hard_composite', refused: 'words_after_paste' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
  })

  it('no OCR on the paint: the hard composite is refused, never pasted blind (review, 1 Oct)', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockRejectedValue(new Error('ocr down'))
    const { slides } = await render()
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'hard_composite', refused: 'ocr_unavailable' })
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
  })

  it('no time for the window repaint AND its word check: it is skipped, and the redraw too (review, 1 Oct)', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    // 110 s to the deadline: about 50 s for the slide — past the 45 s rung reserve, short of it plus the 10 s check floor.
    const { slides } = await render({ deadlineAt: Date.now() + 110_000 })
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG)).toBe(false)
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_CONTENT_USAGE_TAG)).toBe(false)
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
      return { bytes, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
    })
    const { slides } = await render()
    expect(windowPaints).toBeGreaterThanOrEqual(2)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect(preferPaint({ words: { status: 'unavailable', reason: 'x' }, windowUsable: true }, { words: { status: 'mismatch', misspelled: ['a'], missing: [], unexpectedText: [], cutAtEdge: [] }, windowUsable: false })).toBe(false)
    expect(preferPaint({ words: { status: 'match', cutAtEdge: [] }, windowUsable: true }, { words: { status: 'match', cutAtEdge: [] }, windowUsable: false })).toBe(true)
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

  it('the window repaint and the redraw are pinned to the model that painted the slide: no ladder (review, 1 Oct)', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'seedream-5-lite', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    await render()
    for (const tag of [PHOTO_WINDOW_REPAINT_USAGE_TAG, PHOTO_WINDOW_CONTENT_USAGE_TAG]) {
      const call = coverCalls().find((entry) => optionsOf(entry).usageTag === tag)!
      expect(optionsOf(call)).toMatchObject({ model: 'seedream-5-lite', fallbackModels: [] })
    }
  })

  it('a CC BY-SA photo is never redrawn: with no window for it, the template places it untouched (review, 1 Oct)', async () => {
    setup({ noAsk: true, coverCredit: 'Photo: Rob Dammers / Wikimedia Commons, CC BY-SA 4.0' })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_CONTENT_USAGE_TAG)).toBe(false)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: Rob Dammers / Wikimedia Commons, CC BY-SA 4.0' })
  })

  it('structured mode has no photo window: a real-photos ask places the photo with the template, never as a CONTENT repaint (review, 1 Oct)', async () => {
    setup({})
    const { slides } = await render({ referenceMode: 'structured' })
    expect(coverCalls()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ mode: 'template', reason: 'structured_mode_has_no_photo_window' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo' })
  })

  it('a window that fails the gate is repainted once with the OTHER key, pre-keyed', async () => {
    setup({})
    let windowPaints = 0
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const prompt = options.prompt(options.model)
      if (!prompt.includes('PHOTO WINDOW')) return { bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
      windowPaints += 1
      // The first key's paint forgets the window; the repaint gets it right.
      const bytes = options.usageTag === PHOTO_WINDOW_REPAINT_USAGE_TAG ? await windowPaint(keyOf(prompt)) : plainPaint
      return { bytes, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }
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
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    const { slides, uploaded } = await render()
    expect(slides[0].photo_window).toMatchObject({ outcome: 'hard_composite' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_window', 'photo_window_hard_composite', 'photo_window_gate_failed']))
    const inBox = await pixel(uploaded(0)!, 200, 200)
    expect(inBox).not.toEqual([18, 18, 22])
  })

  it('a real-photos ask: when neither the window nor the hard composite can place the photo, the template places it untouched — never a repaint', async () => {
    setup({})
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    expect(coverCalls().some((call) => optionsOf(call).usageTag === PHOTO_WINDOW_CONTENT_USAGE_TAG)).toBe(false)
    expect(slides[0].photo_window).toMatchObject({ outcome: 'template' })
    expect((slides[0].photo_window as { attempts: Array<Record<string, unknown>> }).attempts).toContainEqual({ attempt: 'hard_composite', refused: 'covers_copy' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template', 'photo_window_gate_failed']))
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', credit: 'Photo: news.example' })
    // The template was handed the real photo itself.
    const composed = mocks.composeFallback.mock.calls[0][0] as { slide: { resolvedImageUrl?: string } }
    expect(composed.slide.resolvedImageUrl).toMatch(/^data:image\/png;base64,/)
  })

  it('no photo ask: a DESK photo no window can take is redrawn in the set\'s medium, recorded and credited as an illustration', async () => {
    setup({ noAsk: true })
    mocks.generate.mockImplementation(async () => ({ bytes: plainPaint, model: 'gpt-image-2', fellBackFrom: [], referenceTrace: [] }))
    mocks.recognize.mockResolvedValue(wordsInWindow())
    const { slides } = await render()
    const redraw = coverCalls().find((call) => optionsOf(call).usageTag === PHOTO_WINDOW_CONTENT_USAGE_TAG)!
    expect(optionsOf(redraw).referenceLabels).toContain('content')
    expect(optionsOf(redraw).referenceImageUrls).toContain(CONTENT_URL)
    expect(promptOf(redraw)).toContain('REDRAW, DO NOT REPRODUCE')
    expect(promptOf(redraw)).not.toContain('Preserve its real subject, scene, identity')
    expect(slides[0].photo_window).toMatchObject({ outcome: 'redraw' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['photo_redrawn_in_style', 'photo_window_gate_failed']))
    // Recorded as what it is: an illustration based on the photo (the caption credits it so).
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'ai_fallback', image_register: 'illustration', redraw_source: { source_url: 'https://news.example/blue-line', web_photo: true } })
    expect(slides[0].content_asset).not.toHaveProperty('credit')
  })
})

describe('ENG-891 — sets with no photo window', () => {
  it('a set with no photo spot anywhere redraws a DESK photo in its own medium, and records it as a redrawing', async () => {
    setup({ profile: profileWithSpots([]), noAsk: true })
    const { slides } = await render()
    const [call] = coverCalls()
    expect(optionsOf(call).referenceLabels).toContain('content')
    const prompt = promptOf(call)
    expect(prompt).toContain('REDRAW, DO NOT REPRODUCE')
    expect(prompt).toContain('to be REDRAWN in STYLE\'s medium')
    expect(prompt).not.toContain('Preserve its real subject, scene, identity')
    expect(prompt).not.toContain('PHOTO WINDOW')
    expect(slides[0].reason_codes).toContain('photo_redrawn_in_style')
    expect(slides[0].photo_window).toMatchObject({ mode: 'redraw', reason: 'set_has_no_photo_spot' })
    // A redrawing is not the photo: no "Photo:" credit, and it names its source.
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'ai_fallback', image_register: 'illustration', reason_code: 'photo_redrawn_in_style', redraw_source: { source_url: 'https://news.example/blue-line', credit: 'Photo: news.example', web_photo: true } })
    expect(slides[0].content_asset).not.toHaveProperty('credit')
    expect((slides[0].content_asset as { reason_codes: string[] }).reason_codes).not.toContain('web_photo_placed')
  })

  it('a redrawing that comes out as a photoreal person is flagged painted_person_without_source (review, 1 Oct)', async () => {
    setup({ profile: profileWithSpots([]), noAsk: true })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', confidence: 0.9 })
    mocks.figure.mockResolvedValue({ status: 'figure', confidence: 0.9 })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ mode: 'redraw' })
    expect(slides[0].reason_codes).toContain('painted_person_without_source')
    expect(mocks.figure).toHaveBeenCalled()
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

  it('a cut-out set (Aurum) redraws a DESK photo too, even where a reference has a photo spot; a real-photos ask still gets the window', async () => {
    setup({ treatment: 'cutout collage of figures on flat colour blobs', noAsk: true })
    const { completed, slides } = await render()
    expect(completed.renderMetadata.photo_windows).toMatchObject({ cutout_set: true })
    expect(slides[0].photo_window).toMatchObject({ mode: 'redraw', reason: 'cutout_set' })
    expect(promptOf(coverCalls()[0])).toContain('REDRAW, DO NOT REPRODUCE')
  })

  it('a cut-out set on a real-photos ask still puts the untouched photo in the window', async () => {
    setup({ treatment: 'cutout collage of figures on flat colour blobs' })
    const { slides } = await render()
    expect(slides[0].photo_window).toMatchObject({ mode: 'window', reason: 'reference_has_photo_spot', outcome: 'window' })
  })

  it('a named person\'s photo with people in it is never redrawn and never dropped: the template keeps it real, with the reason (review, 1 Oct)', async () => {
    setup({ profile: profileWithSpots([]), cover: 'photo_named_person', noAsk: true })
    const { slides } = await render()
    expect(coverCalls()).toHaveLength(0)
    expect(slides[0].photo_window).toMatchObject({ mode: 'template', reason: 'named_person_never_redrawn' })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_placed_in_template']))
    expect(slides[0].reason_codes).not.toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
    expect(slides[0].content_asset).toMatchObject({ asset_type: 'real_photo', source_url: 'https://news.example/blue-line', credit: 'Photo: news.example' })
    expect(slides[0].photo_desk).toMatchObject({ outcome: 'placed', candidate_id: 'visual-search-image-1' })
  })

  it('ENG-889 — an artwork slide naming a confirmed person paints no people at all', async () => {
    setup({ second: 'artwork', secondFigureBan: true })
    await render()
    const prompt = promptOf(mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!)
    expect(prompt).toContain('NO PEOPLE AT ALL in that picture')
    expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
  })

  it('a slide no photo passed the desk for paints the set\'s picture as artwork, never text-only', async () => {
    setup({ second: 'artwork' })
    const { completed, slides } = await render()
    const second = mocks.generate.mock.calls.find((call) => promptOf(call).includes('Built for riders'))!
    const prompt = promptOf(second)
    expect(prompt).toContain('KEEP STYLE\'S PICTURE')
    expect(prompt).toContain('PAINTED ARTWORK, NOT A PHOTOGRAPH')
    // No figure ban here: any people are anonymous and incidental.
    expect(prompt).toContain('anonymous and incidental')
    expect(prompt).not.toContain('TEXT-ONLY SLIDE')
    expect(slides[1].reason_codes).toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
    expect(completed.qaSnapshot.reasonCodes).toContain(PHOTO_DESK_NO_PHOTO_ARTWORK)
  })
})
