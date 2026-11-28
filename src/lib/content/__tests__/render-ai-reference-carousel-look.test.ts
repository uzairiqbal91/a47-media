/**
 * ENG-889 — the painted carousel's LOOK and WORDS, wired into the renderer:
 *  - the deck constants block rides on every raw prompt, byte-identical;
 *  - the cover is painted first and, once its word check is back, handed to slides 2..n as their
 *    DECK ANCHOR (and to its own repaint); the fan-out never passes eight paints, second paints
 *    included, and no slide's budget is cut for the anchor;
 *  - ENG-708's vision judge reads the painted words against the copy: a mismatch buys ONE repaint
 *    told the correct lines, on the model that painted; "unavailable" is never a pass; a painted
 *    placeholder is a mismatch; the brand's own text never is;
 *  - a slide with no story picture whose STYLE reference shows one, painted with none, is flagged
 *    `style_text_only_slide`; a photographic paint of a person with no REAL photo behind it (none,
 *    or one we generated), `painted_person_without_source`.
 */
import sharp from 'sharp'
import { STYLE_REFERENCE_CLEANED_CLOSING_NOTE } from '@/lib/content/carousel-style-reference-clean'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

const mocks = vi.hoisted(() => ({
  coverReadable: vi.fn(async (..._args: unknown[]): Promise<{ status: 'checked'; looked: string[]; hardToRead: string[]; unmeasured: string[] } | { status: 'unavailable'; reason: string }> => ({ status: 'checked', looked: [], hardToRead: [], unmeasured: [] })),
  repeats: vi.fn(async (..._args: unknown[]) => ({ status: 'checked' as const, repeats: [] as Array<{ positions: number[]; subject?: string }>, unrelated: [] as Array<{ position: number; picture?: string }>, pictures: [] as Array<{ position: number; shows: string }> })),
  describe: vi.fn(async (..._args: unknown[]) => ({ summary: '', palette: [] as string[], typography: '', composition: '', treatment: '', excludedSubjects: [] as string[] })),
  loadContext: vi.fn(),
  generate: vi.fn(),
  createVariant: vi.fn(),
  completeVariant: vi.fn(),
  composeFallback: vi.fn(),
  recognize: vi.fn(),
  probeAt: vi.fn(),
  probe: vi.fn(),
  figure: vi.fn(),
  words: vi.fn(),
  download: vi.fn(),
  anchorPlan: vi.fn(),
}))

// ENG-2444 — the picture brief is a model call: these renders run without one.
vi.mock('@/lib/content/carousel-picture-brief', async (original) => ({
  ...(await original<typeof import('@/lib/content/carousel-picture-brief')>()),
  planCarouselPictureBriefs: async () => ({ status: 'skipped', briefs: [] }),
}))
// ENG-2241 — the deck's picture plan has its own tests (carousel-picture-plan.test.ts); here it plans nothing.
vi.mock('@/lib/content/carousel-picture-plan', () => ({ planCarouselPictures: vi.fn(async () => ({ status: 'skipped', bySlide: new Map() })) }))
vi.mock('@/lib/content/carousel-ai-models', async (original) => {
  const actual = await original<typeof import('@/lib/content/carousel-ai-models')>()
  return {
    ...actual,
    // A test may set the anchor's wait; otherwise the real plan.
    carouselDeckAnchorPlan: (...args: Parameters<typeof actual.carouselDeckAnchorPlan>) =>
      mocks.anchorPlan(...args) ?? actual.carouselDeckAnchorPlan(...args),
  }
})

vi.mock('@/lib/content/render-html-carousel', () => ({
  loadHtmlCarouselContext: (...args: unknown[]) => mocks.loadContext(...args),
  composeHtmlFallbackSlide: (...args: unknown[]) => mocks.composeFallback(...args),
}))
vi.mock('@/lib/ai/generate-graphic-image', () => ({
  generateGraphicImage: (...args: unknown[]) => mocks.generate(...args),
  GraphicModerationError: class GraphicModerationError extends Error {
    constructor(public readonly model: string, message: string, public readonly fellBackFrom: unknown[] = []) {
      super(message)
      this.name = 'GraphicModerationError'
    }
  },
  GraphicLadderExhaustedError: class GraphicLadderExhaustedError extends Error {
    constructor(public readonly fellBackFrom: Array<{ model: string; error: string }>) {
      super('every provider failed')
      this.name = 'GraphicLadderExhaustedError'
    }
  },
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
}))
// Item 16 — the cover's picture subject, read once off the anchor: no model call in this file.
vi.mock('@/lib/ai/describe-style-reference', async (original) => ({
  ...(await original<typeof import('@/lib/ai/describe-style-reference')>()),
  describeStyleReference: (...args: unknown[]) => mocks.describe(...args),
}))
vi.mock('@/lib/content/generated-figure-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/generated-figure-check')>()),
  checkGeneratedFigure: (...args: unknown[]) => mocks.figure(...args),
}))
vi.mock('@/lib/content/graphic-word-check', async (original) => ({
  ...(await original<typeof import('@/lib/content/graphic-word-check')>()),
  checkGraphicWords: (...args: unknown[]) => mocks.words(...args),
}))

import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'
import { carouselAiSlidePlan, CAROUSEL_AI_PAINT_CONCURRENCY, carouselAiProviderWindowMs } from '@/lib/content/carousel-ai-models'
import { END_CARD_COVER_LOOK_CLOSING_NOTE, END_CARD_SET_ENDING_CLOSING_NOTE, NO_CONTENT_PICTURE_RULE, NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE, NO_PICTURE_CLOSING_NOTE, PROPS_CARRY_NO_TEXT_RULE } from '@/lib/content/carousel-ai-reference-prompt'
import { CAROUSEL_PAINT_HEDGE_USAGE_TAG } from '@/lib/content/carousel-paint-hedge'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { aiPictureCaptionLines } from '@/lib/content/photo-credits'
import { CAROUSEL_COPY_REPAINT_USAGE_TAG, CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG, CAROUSEL_REFUSAL_DECK_REPAINT_USAGE_TAG, CAROUSEL_PAINT_USAGE_TAG, CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG, ILLUSTRATED_REPAINT_RESERVE_MS, PAINTED_PICTURE_UNCHECKED_CODE, renderAiReferenceCarouselForRun, transientProbeFailure } from '@/lib/content/render-ai-reference-carousel'
import { PHOTOGRAPHIC_REPAINT_CLOSING_NOTE, PHOTOGRAPHIC_REPAINT_RULE, PHOTOREAL_REPAINT_CLOSING_NOTE, PHOTOREAL_REPAINT_RULE, SIMPLIFIED_REPAINT_RULE } from '@/lib/content/carousel-photo-window'

/** A slide-sized PNG, so the OCR boxes below are delivered-slide coordinates with no crop. */
const SLIDE_PNG = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#223344' } }).png().toBuffer()
const STYLE_URL = 'https://storage.example/style-set-1.png'
const ANCHOR_URL = 'https://storage.example/CarouselVariants/run-l/variant-l/references/deck-anchor.png'

interface PaintOptions {
  prompt: (model: string) => string
  model: string
  fallbackModels: string[]
  referenceImageUrls: string[]
  referenceLabels: string[]
  budgetMs: number
  usageTag?: string
  signal?: AbortSignal
  onProviderCall?: (model: string) => void
}
const optionsOf = (call: unknown[]) => call[0] as PaintOptions
const promptOf = (call: unknown[]) => optionsOf(call).prompt(optionsOf(call).model)
const painted = (model = 'gpt-image-2.5-flare') => ({ bytes: SLIDE_PNG, model, fellBackFrom: [], referenceTrace: [] })
const firstPaints = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_PAINT_USAGE_TAG)

/** One OCR recognition reading these words, laid out in rows well inside the safe area. */
function reads(text: string, confidence = 94) {
  const words = text.split(/\s+/).filter(Boolean).map((word, index) => {
    const x0 = 120 + (index % 6) * 140
    const y0 = 260 + Math.floor(index / 6) * 60
    return { text: word, confidence, bbox: { x0, y0, x1: x0 + 120, y1: y0 + 40 } }
  })
  return { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text, bbox: { x0: 0, y0: 0, x1: 1080, y1: 1350 }, lines: [{ text, words }] }] }] } }
}

const HEADLINE = 'Payment merchants face new fees'
const BODY = 'The central bank said the new rules take effect in March for every card network.'
const CLEAN = { status: 'match', cutAtEdge: [] }
const mismatch = (fields: { misspelled?: string[]; missing?: string[]; unexpectedText?: string[] }) => ({
  status: 'mismatch', misspelled: [], missing: [], unexpectedText: [], cutAtEdge: [], ...fields,
})

/**
 * ENG-1358 — the deck's picture ask. A describe that pins the ILLUSTRATED ladder (ENG-985 / 1132 / 1346)
 * sets "illustrations only", the register that keeps it; with none, a no-photo slide is photographic.
 */
let deckPhotoPolicy: string | undefined

function deck(slideCount: number, options: {
  contentOnFirst?: boolean
  generatedPictures?: boolean
  brandName?: string
  brandMarkUrl?: string
  /** Copy the deck pass left on a slide, by index. */
  overrides?: Record<number, Partial<CarouselRenderSlide>>
  /** ENG-1358 — the loader's photo policy (absent: `deckPhotoPolicy`). */
  photoPolicy?: string
  /** ENG-1903 — the set's measured profile (absent: the default, which measured no layouts). */
  styleProfile?: CarouselRenderInput['styleProfile']
} = {}) {
  const photoPolicy = options.photoPolicy ?? deckPhotoPolicy
  const slides = Array.from({ length: slideCount }, (_, index) => ({
    position: index + 1,
    kind: index === 0 ? 'cover' : 'body',
    headline: index === 0 ? HEADLINE : `Headline ${index + 1}`,
    body: index === 0 ? BODY : `Body copy for slide ${index + 1}.`,
    ...(options.contentOnFirst && index === 0
      ? { resolvedImageUrl: 'https://storage.example/story.jpg', asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' } }
      : options.generatedPictures
        // A story picture WE generated: the painter's CONTENT reference, but no source behind it.
        ? { resolvedImageUrl: `https://storage.example/generated-${index + 1}.png`, asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration' } }
        : { asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } }),
    ...options.overrides?.[index],
  } as unknown as CarouselRenderSlide))
  mocks.loadContext.mockResolvedValue({
    input: {
      runId: 'run-l', contentOutputId: 'output-l', width: 1080, height: 1350,
      theme: {
        background: '#111111', surface: '#1a1a1a', foreground: '#ffffff', muted: '#888888', accent: '#ff5a1f',
        colorProvenance: { background: 'selected_style', text: 'selected_style', accent: 'manual' },
        headingFont: 'Fraunces', bodyFont: 'Inter', brandName: options.brandName ?? 'A47',
        ...(options.brandMarkUrl ? { brandMarkUrl: options.brandMarkUrl } : {}),
      },
      styleProfile: options.styleProfile ?? DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides,
    } as unknown as CarouselRenderInput,
    styleReferenceAssetIds: [],
    adHocStyleReferenceUrls: [STYLE_URL],
    ...(photoPolicy ? { photoPolicy } : {}),
    subjectRequirements: [],
    semanticAssignments: [],
    imageMatch: { model: 'test', status: 'matched', analyses: [], scores: [], gateResults: [], assignments: [] },
  })
}

async function render(options: {
  deckAnchor?: boolean
  referenceMode?: 'raw' | 'structured'
  deadlineAt?: number
  imageModel?: 'auto' | 'gpt-image-2.5-flare'
  upload?: (path: string) => Promise<{ error: null }>
} = {}) {
  const storageApi = {
    upload: options.upload ? vi.fn().mockImplementation(options.upload) : vi.fn().mockResolvedValue({ error: null }),
    getPublicUrl: vi.fn().mockImplementation((path: string) => ({ data: { publicUrl: `https://storage.example/${path}` } })),
    createSignedUrl: vi.fn(),
  }
  const serviceClient = { storage: { from: () => storageApi } } as unknown as SupabaseClient
  await renderAiReferenceCarouselForRun({
    runId: 'run-l', serviceClient, expectedWorkspaceId: 'workspace-l', referenceMode: options.referenceMode ?? 'raw',
    ...(options.deckAnchor === undefined ? {} : { deckAnchor: options.deckAnchor }),
    ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
    ...(options.imageModel ? { imageModel: options.imageModel } : {}),
  })
  const completed = mocks.completeVariant.mock.calls.at(-1)![0] as {
    qaSnapshot: { reasonCodes: string[]; safeSummary: string }
    renderMetadata: Record<string, unknown> & { slides: Array<Record<string, unknown>> }
  }
  return { completed, slides: completed.renderMetadata.slides, storageApi }
}

/** A paint that takes `ms` and, like the real provider, is cancelled by its abort signal. */
function paintTaking(options: PaintOptions, ms: number, model = 'gpt-image-2.5-flare', honourAbort = true) {
  return new Promise<ReturnType<typeof painted>>((resolve, reject) => {
    const timer = setTimeout(() => resolve(painted(model)), ms)
    if (honourAbort) {
      options.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(options.signal!.reason)
      })
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  deckPhotoPolicy = undefined
  mocks.anchorPlan.mockReset()
  // The judge and the probes are mocked; the key only lets the renderer call them.
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
  mocks.createVariant.mockResolvedValue({ id: 'variant-l', status: 'rendering' })
  mocks.completeVariant.mockImplementation(async (params: { status: string; imageUrls: string[] }) => ({
    id: 'variant-l', method: 'ai_reference', status: params.status, imageUrls: params.imageUrls,
  }))
  mocks.composeFallback.mockResolvedValue({ composite: SLIDE_PNG, background: SLIDE_PNG })
  mocks.generate.mockImplementation(async () => painted())
  mocks.recognize.mockResolvedValue({ data: { blocks: null } })
  mocks.probeAt.mockResolvedValue({ status: 'unavailable', reason: 'not configured in this test' })
  // ENG-1358 — a clean read by default (a made picture, no people, signs or buildings): an unread
  // photographic paint never ships, so the tests that need one say so.
  mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: false, signage: false, buildings: false, writing: false })
  mocks.figure.mockResolvedValue({ status: 'clear', confidence: 0.9 })
  mocks.words.mockResolvedValue(CLEAN)
  mocks.download.mockResolvedValue(null)
})

afterEach(() => vi.unstubAllEnvs())

describe('ENG-889 — deck constants and the deck anchor', () => {
  it('paints the cover first, then hands it to slides 2..n as the DECK ANCHOR, with one constants block on every prompt', async () => {
    deck(3)
    const { completed, slides, storageApi } = await render()

    const calls = mocks.generate.mock.calls
    expect(calls).toHaveLength(3)
    // The cover is painted alone, first, with no anchor.
    expect(promptOf(calls[0])).toContain(HEADLINE)
    expect(optionsOf(calls[0]).referenceImageUrls).not.toContain(ANCHOR_URL)
    expect(promptOf(calls[0])).not.toContain('DECK ANCHOR')
    // The unstamped cover is uploaded where slides 2..n can fetch it.
    expect(storageApi.upload).toHaveBeenCalledWith('CarouselVariants/run-l/variant-l/references/deck-anchor.png', expect.any(Buffer), expect.anything())
    for (const call of calls.slice(1)) {
      const options = optionsOf(call)
      const anchorAt = options.referenceImageUrls.indexOf(ANCHOR_URL)
      expect(anchorAt).toBeGreaterThan(-1)
      expect(options.referenceLabels[anchorAt]).toBe('style')
      expect(promptOf(call)).toContain(`Reference ${anchorAt + 1}: STYLE — DECK ANCHOR`)
      expect(promptOf(call)).toContain('Match its typeface, weight and case, and its palette')
    }
    // The constants block is the same bytes on every slide; only the hand-set brand colour is exact.
    const block = (prompt: string) => prompt.slice(prompt.indexOf('DECK CONSTANTS'), prompt.indexOf('Slide position:'))
    const blocks = calls.map((call) => block(promptOf(call)))
    expect(blocks[0]).toContain('- Brand colours, set by the brand — use them exactly: accent #ff5a1f.')
    expect(blocks[0]).not.toContain('#111111')
    expect(new Set(blocks).size).toBe(1)

    expect(completed.renderMetadata.deck_anchor).toMatchObject({
      enabled: true, used: true, cover_ready: true, anchored_slides: 2,
      // The anchor is the cover's first paint, which passed its word check and is the cover that shipped.
      source: { position: 1, paint: 'first', word_check: 'match' },
    })
    expect(completed.renderMetadata.deck_constants).toMatchObject({ version: 2, source: 'brand_theme' })
    expect((slides[1].reference_manifest as { entries: Array<Record<string, unknown>> }).entries)
      .toContainEqual(expect.objectContaining({ role: 'style', deck_anchor: true }))
  })

  it('ENG-1910 (prod, 6 Nov) — a slide refused with the example and again with its words blurred is painted from the deck anchor alone, not shipped text-only', async () => {
    deck(3)
    // Prod run ea2a17bc slide 5: every paint that still carried another publisher's news post was refused.
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.referenceImageUrls.includes(ANCHOR_URL) && options.referenceImageUrls.includes(STYLE_URL)) {
        throw new GraphicModerationError('gpt-image-2.5-flare', 'rejected by the safety system')
      }
      return painted()
    })
    const { slides } = await render()
    const deckPaints = mocks.generate.mock.calls.map(optionsOf).filter((options) => options.usageTag === CAROUSEL_REFUSAL_DECK_REPAINT_USAGE_TAG)
    // One per refused slide (2 and 3), same model, no other vendor, the anchor and never the example.
    expect(deckPaints).toHaveLength(2)
    for (const options of deckPaints) {
      expect(options).toMatchObject({ model: 'gpt-image-2.5-flare', fallbackModels: [] })
      expect(options.referenceImageUrls).toContain(ANCHOR_URL)
      expect(options.referenceImageUrls).not.toContain(STYLE_URL)
    }
    expect(mocks.composeFallback).not.toHaveBeenCalled()
    for (const slide of slides.slice(1)) {
      expect(slide.model).not.toBe('html')
      expect(slide.reason_codes).toEqual(expect.arrayContaining(['image_model_refused_repainted', 'image_model_refused_repainted_from_deck']))
    }
    // The cover was never refused: it has neither code.
    expect(slides[0].reason_codes).not.toContain('image_model_refused_repainted_from_deck')
  })

  it('ENG-1910 — a deck-anchor-only paint that is refused too leaves the refusal: the template rescue follows', async () => {
    deck(2)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.referenceImageUrls.includes(ANCHOR_URL)) throw new GraphicModerationError('gpt-image-2.5-flare', 'rejected by the safety system')
      return painted()
    })
    const { slides } = await render()
    expect(mocks.generate.mock.calls.map(optionsOf).filter((options) => options.usageTag === CAROUSEL_REFUSAL_DECK_REPAINT_USAGE_TAG)).toHaveLength(1)
    expect(slides[1].model).toBe('html')
    expect(slides[1].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'image_model_refused']))
    expect(slides[1].reason_codes).not.toContain('image_model_refused_repainted_from_deck')
  })

  it('slides 2..n wait for the cover\'s word check, then paint against it', async () => {
    deck(3)
    let releaseCoverCheck!: () => void
    const coverCheck = new Promise<void>((resolve) => { releaseCoverCheck = resolve })
    mocks.words.mockImplementationOnce(async () => {
      await coverCheck
      return CLEAN
    })
    const rendering = render()
    await vi.waitFor(() => expect(mocks.words).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 50))
    // The cover's word check is still out: nothing else has been painted.
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    releaseCoverCheck()
    const { completed } = await rendering
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    for (const call of mocks.generate.mock.calls.slice(1)) expect(optionsOf(call).referenceImageUrls).toContain(ANCHOR_URL)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, anchored_slides: 2 })
  })

  it('slides 2..n start once the cover\'s anchor exists, not after the cover\'s own upload', async () => {
    deck(3)
    let releaseCoverUpload!: () => void
    const coverUpload = new Promise<void>((resolve) => { releaseCoverUpload = resolve })
    const rendering = render({
      upload: async (path) => {
        if (path.endsWith('/slide-1.png')) await coverUpload
        return { error: null }
      },
    })
    // The cover's slide upload is still out, and slides 2..n are already painted against its anchor.
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(3))
    for (const call of mocks.generate.mock.calls.slice(1)) expect(optionsOf(call).referenceImageUrls).toContain(ANCHOR_URL)
    releaseCoverUpload()
    const { completed } = await rendering
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, cover_ready: true, anchored_slides: 2 })
  })

  it('ENG-1366 — a slide whose headline was painted twice is repainted once, told to paint each line once; the clean repaint ships', async () => {
    deck(1)
    mocks.words
      .mockResolvedValueOnce({ ...mismatch({}), repeated: [HEADLINE.toUpperCase()] })
      .mockResolvedValue(CLEAN)
    const { slides } = await render()
    const calls = mocks.generate.mock.calls
    expect(calls).toHaveLength(2)
    expect(optionsOf(calls[1]).usageTag).toBe(CAROUSEL_COPY_REPAINT_USAGE_TAG)
    expect(promptOf(calls[1])).toContain(`The last paint set this line twice: "${HEADLINE}". Paint each line of the copy ONCE, in one place only.`)
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint' } } })
  })

  it('ENG-1366 — OCR reading a story slide\'s headline twice fails the paint even when the judge says match; the repaint is told to paint it once', async () => {
    deck(1)
    mocks.recognize.mockResolvedValueOnce(reads(`${HEADLINE} ${HEADLINE} ${BODY}`)).mockResolvedValue(reads(`${HEADLINE} ${BODY}`))
    const { slides } = await render()
    const calls = mocks.generate.mock.calls
    expect(calls).toHaveLength(2)
    expect(promptOf(calls[1])).toContain(`The last paint set this line twice: "${HEADLINE}".`)
    expect(promptOf(calls[1])).not.toContain('no logo, sign, placeholder word or stray lettering')
    expect(slides[0]).toMatchObject({
      word_check: { attempts: [{ attempt: 'first', verdict: 'mismatch', unexpected_text: [], repeated: [HEADLINE] }, expect.objectContaining({ attempt: 'repaint', verdict: 'match' })], repaint: { kept: 'repaint' } },
    })
  })

  it('round 3 — a cover that fails its word check is never an anchor: its repaint is painted from the slide\'s own references, and anchors the deck once IT passes', async () => {
    deck(3)
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValue(CLEAN)
    const { completed, slides, storageApi } = await render()

    const calls = mocks.generate.mock.calls
    // The cover, its repaint, then the two others.
    expect(optionsOf(calls[1]).usageTag).toBe(CAROUSEL_COPY_REPAINT_USAGE_TAG)
    expect(optionsOf(calls[1]).referenceImageUrls).not.toContain(ANCHOR_URL)
    expect(promptOf(calls[1])).not.toContain('DECK ANCHOR')
    // Slides 2..n started only after the repaint passed, against it: one anchor upload, the repaint.
    for (const call of calls.slice(2)) expect(optionsOf(call).referenceImageUrls).toContain(ANCHOR_URL)
    const anchorUploads = storageApi.upload.mock.calls.filter(([path]) => String(path).endsWith('references/deck-anchor.png'))
    expect(anchorUploads).toHaveLength(1)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({
      used: true, anchored_slides: 2, source: { position: 1, paint: 'repaint', word_check: 'match' },
    })
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint' } } })
    expect((slides[0].reference_manifest as { entries: Array<Record<string, unknown>> }).entries)
      .not.toContainEqual(expect.objectContaining({ deck_anchor: true }))
  })

  it('a cover whose repaint lands inside the wait anchors slides 2..n, however long the repaint took', async () => {
    deck(3)
    mocks.anchorPlan.mockReturnValue({ use: true, waitMs: 5_000, spareMs: 5_000 })
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValue(CLEAN)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.usageTag === CAROUSEL_COPY_REPAINT_USAGE_TAG) await new Promise((resolve) => setTimeout(resolve, 250))
      return painted()
    })
    const { completed } = await render()

    for (const call of firstPaints().slice(1)) expect(optionsOf(call).referenceImageUrls).toContain(ANCHOR_URL)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({
      used: true, cover_ready: true, anchored_slides: 2, wait_ms: 5_000, spare_ms: 5_000,
      source: { position: 1, paint: 'repaint', word_check: 'match' },
    })
  })

  it('a cover still working when the wait runs out: slides 2..n paint without it, and the record says why', async () => {
    deck(3)
    mocks.anchorPlan.mockReturnValue({ use: true, waitMs: 40, spareMs: 40 })
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValue(CLEAN)
    // The cover's repaint finishes only once slides 2..n have started — after the wait ran out.
    let slidesStarted!: () => void
    const started = new Promise<void>((resolve) => { slidesStarted = resolve })
    let plainPaints = 0
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.usageTag === CAROUSEL_COPY_REPAINT_USAGE_TAG) await started
      else if (options.usageTag === CAROUSEL_PAINT_USAGE_TAG && ++plainPaints > 1) slidesStarted()
      return painted()
    })
    const { completed } = await render()

    for (const call of firstPaints().slice(1)) expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: false, cover_ready: false, anchored_slides: 0, reason: 'cover_not_ready', wait_ms: 40 })
  })

  it.each([
    ['its repaint fails the check too', [mismatch({ missing: [BODY] }), mismatch({ missing: [BODY] })], 'cover_failed_word_check'],
    ['its check could not run', [{ status: 'unavailable', reason: 'timeout' }], 'cover_word_check_unavailable'],
  ])('round 3 — a cover whose %s is no anchor: the deck paints with its constants alone', async (_label, verdicts, reason) => {
    deck(3)
    for (const verdict of verdicts) mocks.words.mockResolvedValueOnce(verdict)
    mocks.words.mockResolvedValue(CLEAN)
    const { completed, storageApi } = await render()
    for (const call of mocks.generate.mock.calls) {
      expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
      expect(promptOf(call)).toContain('DECK CONSTANTS')
    }
    expect(storageApi.upload.mock.calls.some(([path]) => String(path).endsWith('references/deck-anchor.png'))).toBe(false)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ enabled: true, used: false, anchored_slides: 0, reason })
  })

  it('round 3 — a refused cover lets slides 2..n start at once, not after its template rescue', async () => {
    deck(3)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.prompt(options.model).includes(HEADLINE)) throw new GraphicModerationError('gpt-image-2.5-flare', 'refused')
      return painted()
    })
    let finishRescue!: () => void
    const rescue = new Promise<void>((resolve) => { finishRescue = resolve })
    mocks.composeFallback.mockImplementation(async () => {
      await rescue
      return { composite: SLIDE_PNG, background: SLIDE_PNG }
    })
    const rendering = render()
    // The cover's template rescue is still out (after its one words-blurred repaint, ENG-1910); the
    // other two are already painting.
    await vi.waitFor(() => expect(mocks.generate).toHaveBeenCalledTimes(4))
    expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
    finishRescue()
    const { completed } = await rendering
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: false, reason: 'cover_refused' })
  })

  it('round 3 — a cover that throws outside its own recovery never leaves an unhandled rejection', async () => {
    // A cover whose copy cannot even be read (a number where text belongs) throws before it paints.
    deck(3, { overrides: { 0: { secondaryBody: 42 as unknown as string } } })
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const { completed } = await render()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(unhandled).not.toHaveBeenCalled()
      expect(completed).toMatchObject({ status: 'failed' })
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
  it.each([9, 10])('a %i-slide deck: never more than eight paints in flight, second paints included, and no slide\'s budget is cut', async (slideCount) => {
    // Every slide carries a story picture, so every slide's second paint starts at once; the cover's
    // second paint is slow and ignores its abort, and the cover's words need their repaint — the
    // moment a fan-out that did not count the cover's second paint would run nine.
    deck(slideCount, { generatedPictures: true })
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValue(CLEAN)
    // ENG-1911 — counted per render. Every paint carries its render's own cost attribution (one
    // object per render), so a paint still settling from an earlier test's render (this test's cover
    // second paint, for one, ignores its abort and outlives the render) cannot be counted as this
    // deck's ninth. Under a loaded run (two suites at once) such a call landed in this count once in
    // ~24 runs; a ninth paint from THIS render still fails the assertion.
    const inFlight = new Map<unknown, number>()
    const maxInFlight = new Map<unknown, number>()
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      const owner = (options as PaintOptions & { attribution?: unknown }).attribution
      inFlight.set(owner, (inFlight.get(owner) ?? 0) + 1)
      maxInFlight.set(owner, Math.max(maxInFlight.get(owner) ?? 0, inFlight.get(owner)!))
      try {
        options.onProviderCall?.(options.model)
        const coverHedge = options.usageTag === CAROUSEL_PAINT_HEDGE_USAGE_TAG && options.prompt(options.model).includes(HEADLINE)
        return await paintTaking(options, coverHedge ? 300 : 25, 'gpt-image-2.5-flare', !coverHedge)
      } finally {
        inFlight.set(owner, inFlight.get(owner)! - 1)
      }
    })
    const deadlineAt = Date.now() + 400_000
    const { completed } = await render({ deadlineAt })

    // This deck's paints are the ones its first paints were made under.
    const thisRender = (optionsOf(firstPaints()[0]) as PaintOptions & { attribution?: unknown }).attribution
    expect(thisRender).toBeDefined()
    for (const call of firstPaints()) expect((optionsOf(call) as PaintOptions & { attribution?: unknown }).attribution).toBe(thisRender)
    expect(maxInFlight.get(thisRender)).toBeLessThanOrEqual(CAROUSEL_AI_PAINT_CONCURRENCY)
    expect(maxInFlight.get(thisRender)).toBeGreaterThanOrEqual(CAROUSEL_AI_PAINT_CONCURRENCY - 1)
    expect(firstPaints()).toHaveLength(slideCount)
    // Every slide's first paint keeps the plan's whole per-slide budget: 120 s, two waves of 240 s.
    const plan = carouselAiSlidePlan(slideCount, 'gpt-image-2.5-flare', { windowMs: carouselAiProviderWindowMs({ deadlineAt }) })
    expect(plan.budgetMs).toBe(120_000)
    for (const call of firstPaints()) expect(optionsOf(call).budgetMs).toBe(plan.budgetMs)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: true, anchored_slides: slideCount - 1 })
    expect((completed.renderMetadata.slides as unknown[]).length).toBe(slideCount)
  })

  it('with no deadline, a deck whose later slides fill the provider window gets no anchor wait', async () => {
    deck(9)
    const { completed } = await render()
    expect(completed.renderMetadata.deck_anchor).toEqual({ enabled: false, used: false, reason: 'no_time_to_wait' })
    for (const call of mocks.generate.mock.calls) expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
  })

  it('switched off, every slide paints at once with no anchor — the constants still ride along', async () => {
    deck(3)
    const { completed } = await render({ deckAnchor: false })
    for (const call of mocks.generate.mock.calls) {
      expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
      expect(promptOf(call)).not.toContain('DECK ANCHOR')
      expect(promptOf(call)).toContain('DECK CONSTANTS')
    }
    expect(completed.renderMetadata.deck_anchor).toEqual({ enabled: false, used: false, reason: 'disabled' })
  })

  it('a cover the model refused (drawn by the template) is no anchor: the rest paint without one, and the record says why', async () => {
    deck(3)
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.prompt(options.model).includes(HEADLINE)) throw new GraphicModerationError('gpt-image-2.5-flare', 'refused')
      return painted()
    })
    const { completed } = await render()
    for (const call of mocks.generate.mock.calls.slice(1)) expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ enabled: true, used: false, cover_ready: true, reason: 'cover_refused' })
  })
})

describe('ENG-889 — the vision judge reads the painted words; a mismatch buys one repaint', () => {
  it('a garbled first paint is repainted, told the CORRECT lines, and the clean repaint is the slide', async () => {
    deck(1)
    mocks.words
      .mockResolvedValueOnce(mismatch({ misspelled: ['paymab MERCMENTS face new fees'] }))
      .mockResolvedValueOnce(CLEAN)
    const { slides } = await render()

    // The judge is told the brand's name and its handle.
    expect(mocks.words.mock.calls[0][1]).toMatchObject({ expected: [HEADLINE, BODY], allowed: ['A47', '@a47'], wordless: false })
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    const repaint = optionsOf(mocks.generate.mock.calls[1])
    expect(repaint.usageTag).toBe(CAROUSEL_COPY_REPAINT_USAGE_TAG)
    expect(repaint.fallbackModels).toEqual([])
    const prompt = promptOf(mocks.generate.mock.calls[1])
    expect(prompt).toContain(`Paint these lines exactly as written, letter for letter, and complete: "${HEADLINE}"; "${BODY}".`)
    expect(prompt).not.toContain('paymab')
    expect(slides[0]).toMatchObject({
      word_check: {
        expected_lines: [HEADLINE, BODY],
        attempts: [{ attempt: 'first', verdict: 'mismatch' }, { attempt: 'repaint', verdict: 'match' }],
        repaint: { status: 'painted', kept: 'repaint', model: 'gpt-image-2.5-flare' },
      },
    })
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
  })

  it('the repaint is pinned to the model that painted the kept paint — a fallback rung, or the `auto` ladder\'s', async () => {
    deck(1)
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    // The availability fallback painted the slide: the repaint goes to it, not back to GPT.
    mocks.generate.mockResolvedValueOnce({ ...painted('nano-banana-pro'), fellBackFrom: [{ model: 'gpt-image-2.5-flare', error: 'unavailable' }] })
    await render()
    expect(optionsOf(mocks.generate.mock.calls[1])).toMatchObject({ model: 'nano-banana-pro', fallbackModels: [], usageTag: CAROUSEL_COPY_REPAINT_USAGE_TAG })

    mocks.generate.mockClear()
    mocks.words.mockReset()
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    mocks.generate.mockResolvedValueOnce(painted('seedream'))
    await render({ imageModel: 'auto' })
    expect(optionsOf(mocks.generate.mock.calls[0]).model).toBe('auto')
    // No ladder for the repaint: the rung that painted, alone.
    expect(optionsOf(mocks.generate.mock.calls[1])).toMatchObject({ model: 'seedream', fallbackModels: [] })
  })

  describe('ENG-1903 — the painter is shown its STYLE reference cleaned', () => {
    type Hooked = PaintOptions & { maskReferenceText?: { indexes: number[]; note?: string; mask: (bytes: Buffer, mimeType: string, index: number) => Promise<{ bytes: Buffer; mimeType: string; masked: number }> } }
    const measured = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{
        ...(DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence[0] ?? {}),
        position: 1,
        layout: { logoSlot: { box: { x: 0.05, y: 0.05, width: 0.2, height: 0.1 }, confidence: 0.9 } },
      }],
    } as unknown as CarouselRenderInput['styleProfile']

    it("a reference that shows a publisher's mark goes to the first paint with the mark filled, and no words note", async () => {
      deck(1, { styleProfile: measured })
      await render()
      const first = optionsOf(mocks.generate.mock.calls[0]) as Hooked
      const styleAt = first.referenceImageUrls.indexOf(STYLE_URL)
      expect(first.maskReferenceText?.indexes).toEqual([styleAt])
      const page = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ffffff' } })
        .composite([{ input: { create: { width: 10, height: 10, channels: 3, background: '#000000' } }, left: 10, top: 8 }])
        .png().toBuffer()
      // Told (once a reference really is cleaned, before the slide's own last word) that the blur and
      // the filled mark are not a look to copy.
      expect((first.maskReferenceText as { cleanedNote?: string } | undefined)?.cleanedNote).toBe(STYLE_REFERENCE_CLEANED_CLOSING_NOTE)
      const shown = await first.maskReferenceText!.mask(page, 'image/png', styleAt)
      expect(shown.masked).toBe(0)
      expect((shown as { cleaned?: number }).cleaned).toBe(1)
      const { data } = await sharp(shown.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      expect([data[(12 * 100 + 14) * 3], data[(12 * 100 + 14) * 3 + 1], data[(12 * 100 + 14) * 3 + 2]]).toEqual([255, 255, 255])
    })

    it('a set whose profile measured no layouts is painted exactly as before', async () => {
      deck(1)
      await render()
      const first = optionsOf(mocks.generate.mock.calls[0]) as Hooked & { closingNote?: string }
      expect(first.maskReferenceText).toBeUndefined()
      expect(first.closingNote ?? '').not.toContain('covered on purpose')
    })
  })

  describe('ENG-1822 — stray words and words outside their panel', () => {
    type Masked = PaintOptions & { maskReferenceText?: { indexes: number[]; note?: string }; closingNote?: string }
    const masked = (call: unknown[]) => optionsOf(call) as Masked

    it('stray words (staging 5c140015): the repaint is handed its STYLE reference with the words blurred, and told so last', async () => {
      deck(1)
      mocks.words.mockResolvedValueOnce(mismatch({ unexpectedText: ['VIBE CODING YOUR PORTFOLIO'] })).mockResolvedValue(CLEAN)
      const { slides } = await render()
      expect(mocks.generate).toHaveBeenCalledTimes(2)
      // The first paint goes as it always did.
      expect(masked(mocks.generate.mock.calls[0]).maskReferenceText).toBeUndefined()
      const repaint = masked(mocks.generate.mock.calls[1])
      const styleAt = repaint.referenceImageUrls.indexOf(STYLE_URL)
      expect(styleAt).toBeGreaterThanOrEqual(0)
      expect(repaint.maskReferenceText?.indexes).toEqual([styleAt])
      // Said only when a word was really blurred: the note rides with the mask, not the closing note.
      expect(repaint.maskReferenceText?.note).toContain("WORDS: this slide's own STYLE reference has its words blurred out on purpose")
      expect(repaint.closingNote ?? '').not.toContain('blurred out')
      expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint' } } })
    })

    it('a slide\'s deck anchor is never blurred: its lettering is the deck\'s', async () => {
      deck(2)
      mocks.words.mockImplementation(async (_png: Buffer, params: { expected: string[] }) => (
        params.expected.includes('Headline 2') && mocks.words.mock.calls.filter((call) => (call[1] as { expected: string[] }).expected.includes('Headline 2')).length === 1
          ? mismatch({ unexpectedText: ['OLD POST TITLE'] })
          : CLEAN
      ))
      await render({ deckAnchor: true })
      const repaint = mocks.generate.mock.calls.map((call) => masked(call)).find((options) => options.maskReferenceText)
      expect(repaint).toBeDefined()
      const anchorAt = repaint!.referenceImageUrls.indexOf(ANCHOR_URL)
      expect(anchorAt).toBeGreaterThanOrEqual(0)
      expect(repaint!.maskReferenceText!.indexes).not.toContain(anchorAt)
      expect(repaint!.maskReferenceText!.indexes.length).toBeGreaterThan(0)
    })

    it('stray words still there after the repaint buy one more (words only, never the simplified illustration), never a third', async () => {
      deck(1)
      mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['VIBE CODING YOUR PORTFOLIO'] }))
      const { slides } = await render()
      expect(mocks.generate).toHaveBeenCalledTimes(3)
      const second = masked(mocks.generate.mock.calls[2])
      expect(second.usageTag).toBe(CAROUSEL_COPY_REPAINT_USAGE_TAG)
      expect(second.maskReferenceText?.indexes.length).toBeGreaterThan(0)
      expect(promptOf(mocks.generate.mock.calls[2])).toContain('Paint no words that are not in the VISIBLE COPY')
      expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'first', again: { status: 'painted', after: 'words' } } } })
      expect(slides[0].reason_codes).toContain('painted_unexpected_text')
    })

    it('a misspelling alone buys the one repaint, as before: no blur, no second', async () => {
      deck(1)
      mocks.words.mockResolvedValue(mismatch({ misspelled: [HEADLINE] }))
      await render()
      expect(mocks.generate).toHaveBeenCalledTimes(2)
      expect(masked(mocks.generate.mock.calls[1]).maskReferenceText).toBeUndefined()
    })

    it('Metrocon — words read right but spilling out of their panel buy the one repaint, told to keep that line inside', async () => {
      deck(1)
      mocks.words
        .mockResolvedValueOnce({ ...CLEAN, outsideShape: [BODY] })
        .mockResolvedValue(CLEAN)
      const { slides } = await render()
      expect(mocks.generate).toHaveBeenCalledTimes(2)
      const prompt = promptOf(mocks.generate.mock.calls[1])
      expect(prompt).toContain('LET ITS WORDS RUN OUT OF THEIR PANEL')
      expect(prompt).toContain(`run outside the panel, box or shape it is set in: "${BODY}"`)
      expect(prompt).not.toContain('Paint these lines exactly as written')
      expect(slides[0]).toMatchObject({ word_check: { attempts: [{ outside_shape: [BODY] }, { verdict: 'match' }], repaint: { kept: 'repaint', for: ['outside_shape'] } } })
      expect(slides[0].reason_codes).not.toContain('painted_text_outside_shape')
    })

    it('still spilling after its repaint: ships with a review note (never a block), the first paint standing', async () => {
      deck(1)
      mocks.words.mockResolvedValue({ ...CLEAN, outsideShape: [BODY] })
      const { slides, completed } = await render()
      expect(mocks.generate).toHaveBeenCalledTimes(2)
      expect(slides[0].reason_codes).toContain('painted_text_outside_shape')
      expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
      expect(completed.qaSnapshot.reasonCodes).toContain('painted_text_outside_shape')
    })
  })

  it('a repaint that is still wrong ships flagged, by name, on the slide and the summary', async () => {
    deck(1)
    mocks.words.mockResolvedValue(mismatch({ misspelled: [HEADLINE] }))
    const { slides, completed } = await render()

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(slides[0].reason_codes).toContain('painted_text_mismatch')
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'first' } } })
    expect(completed.qaSnapshot.reasonCodes).toContain('painted_text_mismatch')
    expect(completed.qaSnapshot.safeSummary).toContain('The painted words on slide 1 do not match the copy')
  })

  it('keeps the paint with more of the copy present', async () => {
    deck(1)
    // First paint left the body out; the repaint has it, with one line misspelled: the repaint wins.
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValueOnce(mismatch({ misspelled: [HEADLINE] }))
    expect((await render()).slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint' } } })

    mocks.generate.mockClear()
    mocks.words.mockReset()
    // The other way round: the repaint dropped both lines — the first paint stays.
    mocks.words
      .mockResolvedValueOnce(mismatch({ misspelled: [HEADLINE] }))
      .mockResolvedValueOnce(mismatch({ missing: [HEADLINE, BODY] }))
    expect((await render()).slides[0]).toMatchObject({ word_check: { repaint: { kept: 'first' } } })
  })

  it('ENG-890\'s copy is painted and judged as the deck pass left it: an opened story body, the operator\'s long lines, the second block', async () => {
    // The deck pass opened a body the reference forbade (a painted story slide holds 15+ words) and
    // kept the operator's own long lines whole; the second block carries a fact list.
    const operatorBody = 'Stephanie wrote this line herself and it stays exactly as written, every word of it, because the operator asked for the copy to be kept as it is.'
    deck(2, { overrides: { 1: { body: operatorBody, secondaryBody: 'Gold up 2%\nSilver flat' } } })
    await render({ deckAnchor: false })

    const storySlide = mocks.generate.mock.calls.map(promptOf).find((prompt) => prompt.includes('Headline 2'))!
    expect(storySlide).toContain(`Body: ${operatorBody}`)
    expect(storySlide).toContain('Secondary text (2 lines, each on its own line, in this order):\nGold up 2%\nSilver flat')
    const judged = mocks.words.mock.calls.map((call) => (call[1] as { expected: string[] }).expected).find((lines) => lines.includes('Headline 2'))
    expect(judged).toEqual(['Headline 2', operatorBody, 'Gold up 2%', 'Silver flat'])
  })

  it('a check that could not run is never a pass: word_check_unavailable, and no repaint on an unknown', async () => {
    deck(1)
    mocks.words.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    const { slides, completed } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).toContain('word_check_unavailable')
    expect(completed.qaSnapshot.reasonCodes).toContain('word_check_unavailable')
  })

  it('a mismatch that names nothing is a pass with a note: no repaint, no painted_text_mismatch', async () => {
    deck(1)
    mocks.words.mockResolvedValue(mismatch({}))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
    expect(slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'match', note: 'named_nothing' }] } })
  })

  it('"A47 Media" painting "A47" or "@a47media" is its own text: a pass, no repaint', async () => {
    deck(1, { brandName: 'A47 Media' })
    mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['A47', '@a47media'] }))
    const { slides } = await render()
    expect(mocks.words.mock.calls[0][1]).toMatchObject({ allowed: ['A47 Media', '@a47media'] })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
    expect(slides[0].reason_codes).not.toContain('painted_unexpected_text')
    expect(slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'match', note: 'only_brand_text' }] } })

    // Another masthead beside the brand's own is still stray text.
    mocks.generate.mockClear()
    mocks.words.mockReset()
    mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['A47', 'Paramount'] }))
    const stray = await render()
    // ENG-1822 — stray words that survive the repaint buy one more, never a third.
    expect(stray.slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'mismatch', unexpected_text: ['Paramount'] }, { verdict: 'mismatch' }, { attempt: 'repaint_again', verdict: 'mismatch' }] } })
    expect(stray.slides[0].reason_codes).toEqual(expect.arrayContaining(['painted_text_mismatch', 'painted_unexpected_text']))
  })

  it('a placeholder painted on a label ("HEADLINE") fails the paint even when the judge passed it', async () => {
    deck(1)
    mocks.recognize
      .mockResolvedValueOnce(reads(`HEADLINE ${HEADLINE}`))
      .mockResolvedValueOnce(reads(HEADLINE))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(promptOf(mocks.generate.mock.calls[1])).toContain('no logo, sign, placeholder word or stray lettering')
    expect(slides[0]).toMatchObject({
      word_check: { attempts: [{ verdict: 'mismatch', unexpected_text: ['headline'] }, { verdict: 'match' }], repaint: { kept: 'repaint' } },
    })

    mocks.generate.mockClear()
    mocks.recognize.mockReset()
    mocks.recognize.mockResolvedValue(reads(`HEADLINE ${HEADLINE}`))
    const stuck = await render()
    expect(stuck.slides[0].reason_codes).toEqual(expect.arrayContaining(['painted_text_mismatch', 'painted_unexpected_text']))
  })

  it('ENG-996 — a number OCR read that the copy does not have fails the paint even when the judge passed it, and the repaint is told props carry no text', async () => {
    deck(1)
    // The cover's copy has no numbers; the painter drew a phone reading "$1,250.00" (staging cee2812e).
    mocks.recognize
      .mockResolvedValueOnce(reads(`APPROVED $1,250.00 ${HEADLINE}`))
      .mockResolvedValueOnce(reads(HEADLINE))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    // Told on the first paint, and again on the repaint.
    expect(promptOf(mocks.generate.mock.calls[0])).toContain(PROPS_CARRY_NO_TEXT_RULE)
    expect(promptOf(mocks.generate.mock.calls[1])).toContain(`stray lettering; leave a label with nothing to say out entirely. ${PROPS_CARRY_NO_TEXT_RULE}`)
    expect(slides[0]).toMatchObject({
      word_check: { attempts: [{ verdict: 'mismatch', unexpected_text: ['$1,250.00'] }, { verdict: 'match' }], repaint: { kept: 'repaint' } },
    })

    // Still there after the repaints (ENG-1822: stray words buy a second): the slide is flagged,
    // which holds an unattended publish.
    mocks.generate.mockClear()
    mocks.recognize.mockReset()
    mocks.recognize.mockResolvedValue(reads(`$1,250.00 ${HEADLINE}`))
    const stuck = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(stuck.slides[0].reason_codes).toEqual(expect.arrayContaining(['painted_text_mismatch', 'painted_unexpected_text']))
    expect(stuck.completed.qaSnapshot.reasonCodes).toContain('painted_text_mismatch')
  })

  it('ENG-994 — what the judge calls unexpected but is the slide\'s own copy (a number written another way) is a pass, no repaint', async () => {
    deck(1, { overrides: { 0: { headline: 'A necklace bill adds up fast', body: 'Dh5,785 for gold + Dh1,157 making charge.' } } })
    mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['Dh5,785.00', 'Gold', 'Making charges'] }))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
    expect(slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'match', note: 'only_copy_text' }] } })

    // A word or number the copy never says is still stray text.
    mocks.generate.mockClear()
    mocks.words.mockReset()
    mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['Dh5,785.00', 'VAT (5%)', 'Total'] }))
    const stray = await render()
    expect(stray.slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'mismatch', unexpected_text: ['VAT (5%)', 'Total'] }, { verdict: 'mismatch' }, { attempt: 'repaint_again', verdict: 'mismatch' }] } })
  })

  it('the workspace logo wordmark, read once from the logo file, is the brand text too', async () => {
    deck(2, { brandMarkUrl: 'https://storage.example/logo.png' })
    const logo = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    mocks.download.mockResolvedValue({ base64: logo.toString('base64'), mimeType: 'image/png' })
    // Each slide's own OCR reads nothing; the logo, read on a white and a black ground, says A47 NEWSROOM.
    mocks.recognize.mockImplementation(async (image: Buffer) => {
      const { width } = await sharp(image).metadata()
      return width === 1024 ? reads('A47 NEWSROOM') : { data: { blocks: null } }
    })
    mocks.words.mockResolvedValue(mismatch({ unexpectedText: ['NEWSROOM'] }))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    for (const slide of slides) {
      expect(slide.reason_codes).not.toContain('painted_unexpected_text')
      expect(slide).toMatchObject({ word_check: { attempts: [{ verdict: 'match', note: 'only_brand_text' }] } })
    }
    // Read once for the render, not once per slide.
    const logoReads = await Promise.all(mocks.recognize.mock.calls.map(async ([image]) => (await sharp(image as Buffer).metadata()).width === 1024))
    expect(logoReads.filter(Boolean)).toHaveLength(2)
  })

  it.each(['Headline Media', 'The Label'])('the brand "%s" painting its own name is not a placeholder', async (brandName) => {
    deck(1, { brandName })
    mocks.recognize.mockResolvedValue(reads(`${brandName.toUpperCase()} ${HEADLINE}`))
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('painted_unexpected_text')
    expect(slides[0]).toMatchObject({ word_check: { attempts: [{ verdict: 'match' }] } })
  })

  it('the repaint carries its corrections in structured mode too', async () => {
    deck(1)
    mocks.words
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValueOnce(CLEAN)
    await render({ referenceMode: 'structured' })
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    const prompt = promptOf(mocks.generate.mock.calls[1])
    expect(prompt).toContain('STRUCTURED GUIDANCE')
    expect(prompt).toContain(`Paint these lines exactly as written, letter for letter, and complete: "${BODY}".`)
  })

  it('the review steps come out of the slide\'s own budget: too little left, and the repaint is skipped', async () => {
    deck(1)
    mocks.words.mockResolvedValue(mismatch({ missing: [BODY] }))
    // 90 s to the deadline: 30 s above the route's headroom, the whole slide's budget.
    const { slides } = await render({ deadlineAt: Date.now() + 90_000 })
    expect(optionsOf(mocks.generate.mock.calls[0]).budgetMs).toBeLessThanOrEqual(30_000)
    expect((mocks.words.mock.calls[0][1] as { timeoutMs: number }).timeoutMs).toBeLessThanOrEqual(30_000)
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({ word_check: { repaint: { status: 'skipped', reason: 'no_time_left' } } })
  })
})

describe('ENG-889 — the picture checks on a painted slide', () => {
  const photo = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.6 }

  it('flags a slide painted text-only where its STYLE reference carries a photograph', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe.mockResolvedValue({ status: 'none' })
    const { slides, completed } = await render()

    expect(mocks.probeAt).toHaveBeenCalledWith(STYLE_URL, expect.anything())
    expect(slides[0].reason_codes).toContain('style_text_only_slide')
    expect(slides[0]).toMatchObject({ style_media: { reference: { status: 'found' }, output: { status: 'none' } } })
    expect(completed.qaSnapshot.reasonCodes).toContain('style_text_only_slide')
    expect(completed.qaSnapshot.safeSummary).toContain('Slide 1 came out text-only where the style set shows a picture.')
  })

  it('an icon card or chart where STYLE shows a photograph is text-only too', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'chart', confidence: 0.9, area: 0.4 })
    const { slides } = await render()
    expect(slides[0].reason_codes).toContain('style_text_only_slide')
  })

  it('a paint that kept a picture is not flagged; a photograph of a person with no real photo behind it buys one illustrated repaint, then goes text-only, by name in the summary', async () => {
    // ENG-1358 — the illustrated ladder is the "illustrations only" register's.
    deck(1, { photoPolicy: 'illustrations_only' })
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe.mockResolvedValue(photo)
    mocks.figure.mockResolvedValue({ status: 'figure', what: 'man in a suit holding a card', confidence: 0.9 })
    const { slides, completed } = await render()
    expect(slides[0].reason_codes).not.toContain('style_text_only_slide')
    // ENG-985 — the repaint as an illustration still read as a photo of a person; ENG-1132 — so did the
    // second, one-object repaint: text-only, held.
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(optionsOf(mocks.generate.mock.calls[1]).usageTag).toBe(CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)
    expect(optionsOf(mocks.generate.mock.calls[2]).usageTag).toBe(CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)
    expect(slides[0]).toMatchObject({ model: 'html', picture_repaint: { first: ['painted_person_without_source'], outcome: 'text_only' } })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'painted_photoreal_text_only']))
    expect(slides[0].fallback_cause).toBe('photoreal_rejected')
    expect(completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['html_fallback', 'painted_photoreal_text_only']))
    expect(completed.qaSnapshot.safeSummary).toContain('Slide 1 was painted to look like a real photograph with no real photo behind it')
  })

  it('a slide painted with a story picture WE generated is checked for a photo-like person too', async () => {
    // ENG-1358 — the illustration register's read (a photographic one must also say signs and buildings).
    deck(1, { generatedPictures: true, photoPolicy: 'illustrations_only' })
    mocks.probe.mockResolvedValue(photo)
    mocks.figure.mockResolvedValue({ status: 'figure', what: 'a man at a lectern', confidence: 0.9 })
    const { slides } = await render()
    // Its own picture is the reference: no STYLE probe, not even for the illustrated repaint, and never text-only.
    expect(mocks.probeAt).not.toHaveBeenCalled()
    expect(slides[0].reason_codes).not.toContain('style_text_only_slide')
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['painted_person_without_source'] } })
    expect(slides[0]).toMatchObject({ style_media: { story_picture: 'generated', output: { status: 'found' }, figure: { status: 'figure' } } })
  })

  it('ENG-2231 — a slide carrying an AI likeness of a real person is never repainted for showing that person, holds the piece, and the painter keeps them', async () => {
    deck(1, {
      generatedPictures: true,
      photoPolicy: 'illustrations_only',
      overrides: {
        0: {
          asset: {
            assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration',
            reasonCodes: ['ai_person_likeness'], figureBan: 'slide',
            personLikeness: { names: ['Mattar Al Tayer'], depiction: 'drawn' },
          },
        } as Partial<CarouselRenderSlide>,
      },
    })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', photoreal: false, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false })
    mocks.figure.mockResolvedValue({ status: 'figure', what: 'a man in a white kandura', confidence: 0.9 })
    const { slides, completed } = await render()
    // One paint: no illustrated repaint for the person, and no figure check at all.
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.figure).not.toHaveBeenCalled()
    expect(slides[0].reason_codes).toContain('ai_person_likeness')
    expect(slides[0].reason_codes).not.toContain('painted_person_without_source')
    expect(completed.qaSnapshot.reasonCodes).toContain('ai_person_likeness')
    // The painter is told, last, that the person stays, and no figure ban rides along.
    expect(String((optionsOf(mocks.generate.mock.calls[0]) as { closingNote?: unknown }).closingNote)).toContain('THE PICTURE SHOWS MATTAR AL TAYER')
    expect(String(promptOf(mocks.generate.mock.calls[0]))).not.toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
  })

  it('ENG-2231 — every likeness gets its "AI-generated image" label on the slide that ships, photo-real or drawn', async () => {
    const likenessDeck = (depiction: 'photo_real' | 'drawn') => deck(1, {
      generatedPictures: true,
      overrides: {
        0: {
          asset: {
            assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: depiction === 'photo_real' ? 'photographic' : 'illustration',
            reasonCodes: ['ai_person_likeness'], figureBan: 'slide',
            personLikeness: { names: ['Mattar Al Tayer'], depiction },
          },
        } as Partial<CarouselRenderSlide>,
      },
    })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', photoreal: true, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false, writing: false })
    likenessDeck('photo_real')
    const photoReal = await render()
    expect(photoReal.slides[0]).toMatchObject({ ai_image_label: { box: expect.objectContaining({ width: expect.any(Number) }) } })
    expect(photoReal.slides[0].reason_codes).not.toContain('ai_image_label_failed')

    likenessDeck('drawn')
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', photoreal: false, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false })
    const drawn = await render()
    // Staging 22 Nov (closing slide `d0e52b99`): a slide meant to be drawn came out photo-real, unlabelled.
    expect(drawn.slides[0]).toMatchObject({ ai_image_label: { box: expect.objectContaining({ width: expect.any(Number) }) } })
    expect(drawn.slides[0]).toMatchObject({ person_likeness: { depiction: 'drawn' } })
  })

  it('ENG-2294 — the label keeps clear of the painted words (their boxes are normalized, the label\'s are pixels)', async () => {
    deck(1, {
      generatedPictures: true,
      overrides: {
        0: {
          asset: {
            assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'photographic',
            reasonCodes: ['ai_person_likeness'], figureBan: 'slide',
            personLikeness: { names: ['Mattar Al Tayer'], depiction: 'photo_real' },
          },
        } as Partial<CarouselRenderSlide>,
      },
    })
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'editorial_photo', photoreal: true, confidence: 0.9, area: 0.9, people: true, signage: false, buildings: false, writing: false })
    // One line of copy low across the painted slide, still inside its safe area: over both bottom corners.
    const line = (y0: number) => ({ data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: BODY, bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [{ text: BODY, words: BODY.split(' ').map((word, index, all) => {
      const x0 = 40 + Math.round((index * 1000) / all.length)
      return { text: word, confidence: 94, bbox: { x0, y0, x1: x0 + Math.round(1000 / all.length) - 4, y1: y0 + 48 } }
    }) }] }] }] } })
    mocks.recognize.mockResolvedValue(line(1250))
    const { slides } = await render()
    const box = (slides[0].ai_image_label as { box: { x: number; y: number; height: number } }).box
    // Not in either bottom corner, where the words are.
    expect(box.y + box.height).toBeLessThan(1350 / 2)
  })

  it('never flags on a probe that could not run, or when the STYLE reference has no picture', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe.mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    expect((await render()).slides[0].reason_codes).not.toContain('style_text_only_slide')

    mocks.probe.mockClear()
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    mocks.probe.mockResolvedValue({ status: 'none' })
    const { slides } = await render()
    // ENG-985 — the paint is still read (for people or signs), but a STYLE with no picture is no text-only verdict.
    expect(mocks.probe).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('style_text_only_slide')
  })

  it('a slide painted with a REAL, sourced photo is not probed at all', async () => {
    deck(1, { contentOnFirst: true })
    await render()
    expect(mocks.probeAt).not.toHaveBeenCalled()
    expect(mocks.probe).not.toHaveBeenCalled()
  })
})

describe('ENG-985 — a painted picture that reads as a photo of people or signs', () => {
  // ENG-1358 — this ladder (illustrated, then the one-object icon, then text-only) is the illustration
  // register's, byte for byte: "illustrations only". The photographic ladder is pinned below.
  beforeEach(() => { deckPhotoPolicy = 'illustrations_only' })
  const photo = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.6, photoreal: true }
  const illustration = { status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: true }
  const repaints = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)

  it('one repaint as an illustration, without the story picture we generated; a clean repaint is the slide', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce(illustration)
    const { slides } = await render()

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(repaints()).toHaveLength(1)
    const repaint = optionsOf(repaints()[0]) as PaintOptions & { closingNote?: string }
    // Pinned to the model that painted, no ladder; the generated story picture is not handed over.
    expect(repaint.model).toBe('gpt-image-2.5-flare')
    expect(repaint.fallbackModels).toEqual([])
    expect(repaint.referenceLabels).not.toContain('content')
    expect(optionsOf(mocks.generate.mock.calls[0]).referenceLabels).toContain('content')
    expect(promptOf(repaints()[0])).toContain(PHOTOREAL_REPAINT_RULE)
    expect(repaint.closingNote).toBe(PHOTOREAL_REPAINT_CLOSING_NOTE)

    expect(slides[0].model).toBe('gpt-image-2.5-flare')
    expect(slides[0].reason_codes).not.toContain('html_fallback')
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_people_or_signs')
    expect(slides[0]).toMatchObject({
      picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' },
      word_check: { repaint: { status: 'painted', kept: 'repaint', for: ['photoreal'] } },
      // The shipped paint's own read: the illustration, read as the artwork it must be.
      style_media: { output: { mediaType: 'generated_illustration' }, made_picture: { kind: 'artwork', reads_as_photo: false } },
    })
    expect(mocks.composeFallback).not.toHaveBeenCalled()
  })

  it('real-world signs in a photo-like paint buy the repaint too; a photo-like paint of neither does not', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce({ ...photo, signage: true }).mockResolvedValueOnce(illustration)
    await render()
    expect(repaints()).toHaveLength(1)

    mocks.generate.mockClear()
    // A photoreal desk and coffee cup: no person, no sign — as before, no repaint.
    mocks.probe.mockResolvedValue({ ...photo, people: false, signage: false })
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_people_or_signs')
    expect(slides[0]).not.toHaveProperty('picture_repaint')
  })

  it('ENG-985 follow-up — a photo-like building or landmark buys the repaint; an illustrated skyline does not', async () => {
    deck(1, { generatedPictures: true })
    // A photoreal tower with no sign and no person (the Bursa building case).
    mocks.probe.mockResolvedValueOnce({ ...photo, people: false, signage: false, buildings: true, writing: false }).mockResolvedValueOnce(illustration)
    const { slides } = await render()
    expect(repaints()).toHaveLength(1)
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' } })

    mocks.generate.mockClear()
    // A stylised skyline illustration: buildings, but clearly made — passes, no repaint.
    mocks.probe.mockResolvedValue({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: false, signage: false, buildings: true, writing: false })
    const passed = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(passed.slides[0].reason_codes).not.toContain('painted_photoreal_people_or_signs')
    expect(passed.slides[0]).not.toHaveProperty('picture_repaint')
  })

  it('still a photo after the repaint: drawn text-only with the template, no picture, the paint kept as evidence', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue({ ...photo, people: true })
    const { slides, storageApi } = await render()

    // ENG-1132 — the illustrated repaint, then the one-object repaint; both still photos.
    expect(repaints()).toHaveLength(2)
    expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
    const fallbackSlide = (mocks.composeFallback.mock.calls[0][0] as { slide: CarouselRenderSlide }).slide
    expect(fallbackSlide.resolvedImageUrl).toBeUndefined()
    expect(fallbackSlide.headline).toBe(HEADLINE)
    expect(storageApi.upload).toHaveBeenCalledWith('CarouselVariants/run-l/variant-l/slide-1-painted.png', expect.any(Buffer), expect.anything())
    expect(slides[0]).toMatchObject({
      model: 'html',
      painted_url: 'https://storage.example/CarouselVariants/run-l/variant-l/slide-1-painted.png',
      picture_repaint: { outcome: 'text_only' },
      word_check: { repaint: { status: 'painted', kept: 'first', picture: { reason_codes: expect.arrayContaining(['painted_photoreal_people_or_signs']) } } },
    })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'painted_photoreal_text_only']))
  })

  it('review round 1 — an end card whose STYLE shows no picture, painted with a photoreal traveller, is caught; the figure check is not spent when the probe named people', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValueOnce({ status: 'none' })
    const { slides } = await render()
    expect(repaints()).toHaveLength(1)
    expect(mocks.figure).not.toHaveBeenCalled()
    expect(slides[0]).toMatchObject({ model: 'gpt-image-2.5-flare', picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' } })
  })

  it('review round 1 — an illustrated repaint that breaks words the first paint had right is not kept; ENG-1132 — nor is its one-object repaint that breaks them too: text-only, no third repaint', async () => {
    deck(1, { generatedPictures: true })
    mocks.words
      .mockResolvedValueOnce(CLEAN)
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue(illustration)
    const { slides } = await render()
    // The first paint, the illustrated repaint, the one-object repaint: never a fourth paid paint.
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(repaints()).toHaveLength(2)
    expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({
      model: 'html',
      word_check: { repaint: { kept: 'first', simplified: { status: 'painted', kept: 'first', after: 'words' } } },
      picture_repaint: { outcome: 'text_only' },
    })
  })

  it('ENG-1132 (8 Oct, berita ks slide 3) — an illustrated repaint that reads as made but DROPS a line buys the one-object repaint, told the line; kept when clean', async () => {
    deck(1, { generatedPictures: true })
    mocks.words
      .mockResolvedValueOnce(CLEAN)
      .mockResolvedValueOnce(mismatch({ missing: [BODY] }))
      .mockResolvedValueOnce(CLEAN)
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue(illustration)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(repaints()).toHaveLength(2)
    const second = repaints()[1]
    expect(optionsOf(second).model).toBe('gpt-image-2.5-flare')
    expect(optionsOf(second).fallbackModels).toEqual([])
    expect(promptOf(second)).toContain(SIMPLIFIED_REPAINT_RULE)
    expect(promptOf(second)).toContain(`Paint these lines exactly as written, letter for letter, and complete: "${BODY}".`)
    expect(mocks.composeFallback).not.toHaveBeenCalled()
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' },
      word_check: { repaint: { kept: 'repaint_simplified', simplified: { status: 'painted', kept: 'repaint', after: 'words' } } },
    })
    expect(slides[0].reason_codes).not.toContain('html_fallback')
  })

  it('ENG-1132 — no time left after a repaint that dropped words: no second repaint, text-only', async () => {
    deck(1, { generatedPictures: true })
    mocks.words.mockResolvedValueOnce(CLEAN).mockImplementationOnce(async () => {
      // The illustrated repaint's word check ran the slide's clock out, after its picture check read it.
      await new Promise((resolve) => setTimeout(resolve, 25))
      vi.setSystemTime(Date.now() + 10 * 60_000)
      return mismatch({ missing: [BODY] })
    })
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue(illustration)
    const { slides } = await render().finally(() => vi.useRealTimers())
    expect(repaints()).toHaveLength(1)
    expect(slides[0]).toMatchObject({
      model: 'html',
      word_check: { repaint: { kept: 'first', simplified: { status: 'skipped', reason: 'no_time_left', after: 'words' } } },
    })
  })

  it('ENG-1132 — an illustrated repaint that pushes its words out of the safe area buys the one-object repaint too', async () => {
    deck(1, { generatedPictures: true })
    const edge = { data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: 'TOP economically', bbox: { x0: 0, y0: 0, x1: 1080, y1: 1440 }, lines: [
      { text: 'TOP', words: [{ text: 'TOP', confidence: 94, bbox: { x0: 120, y0: 10, x1: 300, y1: 60 } }] },
      { text: 'economically', words: [{ text: 'economically', confidence: 94, bbox: { x0: 120, y0: 1380, x1: 600, y1: 1435 } }] },
    ] }] }] } }
    mocks.recognize.mockResolvedValueOnce(reads(HEADLINE)).mockResolvedValueOnce(edge)
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue(illustration)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(repaints()).toHaveLength(2)
    expect(slides[0]).toMatchObject({
      word_check: {
        attempts: expect.arrayContaining([{ attempt: 'repaint', verdict: 'text_outside_safe_area' }]),
        repaint: { kept: 'repaint_simplified', simplified: { status: 'painted', kept: 'repaint', for: ['words'], after: 'words' } },
      },
    })
  })

  it('ENG-1132 — a words-only repaint (no photograph anywhere) that fails again buys no second repaint', async () => {
    deck(1, { generatedPictures: true })
    mocks.words.mockResolvedValue(mismatch({ missing: [BODY] }))
    mocks.probe.mockResolvedValue(illustration)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(repaints()).toHaveLength(0)
    expect(slides[0].word_check).not.toHaveProperty('repaint.simplified')
  })

  it('ENG-1346 — a repaint whose words passed and whose picture went unread is read once more, and kept when that read is clean', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
      .mockResolvedValueOnce(illustration)
    const { slides } = await render()
    expect(repaints()).toHaveLength(1)
    expect(slides[0].model).not.toBe('html')
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint', picture: { reads: 2 } } }, picture_repaint: { outcome: 'repainted' } })
    expect(slides[0].word_check).not.toHaveProperty('repaint.picture.unread')
    expect(slides[0].reason_codes).not.toContain(PAINTED_PICTURE_UNCHECKED_CODE)
  })

  it('ENG-1346 — still unread on the second read, the repaint whose words passed ships flagged for a person, never text-only', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    const { slides } = await render()
    expect(repaints()).toHaveLength(1)
    expect(slides[0].model).not.toBe('html')
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint', picture: { unread: true, reads: 2, kept_unread: true } } }, picture_repaint: { outcome: 'repainted' } })
    expect(slides[0].reason_codes).toContain(PAINTED_PICTURE_UNCHECKED_CODE)
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_text_only')
  })

  it('ENG-1346 — after a repaint that still read as a photo, an unread one-object repaint is not kept: text-only', async () => {
    deck(1, { generatedPictures: true })
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    const { slides } = await render()
    expect(repaints()).toHaveLength(2)
    expect(slides[0]).toMatchObject({ model: 'html', picture_repaint: { outcome: 'text_only' }, word_check: { repaint: { simplified: { kept: 'first', picture: { unread: true } } } } })
  })

  it('ENG-1346 — a second read that finds a photograph still sends the slide text-only', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
      .mockResolvedValue({ ...photo, people: true })
    const { slides } = await render()
    expect(slides[0]).toMatchObject({ model: 'html', word_check: { repaint: { kept: 'first', picture: { reads: 2 } } }, picture_repaint: { outcome: 'text_only' } })
  })

  it('ENG-1346 — an unread repaint whose words did not pass is not kept: text-only', async () => {
    deck(1)
    mocks.probeAt.mockResolvedValue(photo)
    mocks.words.mockResolvedValueOnce(CLEAN).mockResolvedValue(mismatch({ missing: [BODY] }))
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue({ status: 'unavailable', reason: 'timeout' })
    const { slides } = await render()
    expect(slides[0]).toMatchObject({ model: 'html', word_check: { repaint: { kept: 'first', picture: { unread: true } } } })
    expect(slides[0].word_check).not.toHaveProperty('repaint.picture.reads')
  })

  it('words and picture both wrong: ONE repaint carries both corrections', async () => {
    deck(1, { generatedPictures: true })
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValueOnce(illustration)
    const { slides } = await render()

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    const prompt = promptOf(mocks.generate.mock.calls[1])
    expect(optionsOf(mocks.generate.mock.calls[1]).usageTag).toBe(CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)
    expect(prompt).toContain(`Paint these lines exactly as written, letter for letter, and complete: "${BODY}".`)
    expect(prompt).toContain(PHOTOREAL_REPAINT_RULE)
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint', for: ['words', 'photoreal'] } }, picture_repaint: { outcome: 'repainted' } })
  })

  it('a words-only repaint that comes out a photo of people is never kept over a first paint that was not', async () => {
    deck(1, { generatedPictures: true })
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    mocks.probe.mockResolvedValueOnce(illustration).mockResolvedValueOnce({ ...photo, people: true })
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(optionsOf(mocks.generate.mock.calls[1]).usageTag).toBe(CAROUSEL_COPY_REPAINT_USAGE_TAG)
    expect(slides[0]).toMatchObject({ model: 'gpt-image-2.5-flare', word_check: { repaint: { kept: 'first', for: ['words'] } } })
    expect(slides[0].reason_codes).toContain('painted_text_mismatch')
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_people_or_signs')
  })

  it('too little time for the repaint and its checks: straight to text-only, and the record names the reserve', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue({ ...photo, people: true })
    // 90 s to the deadline: the slide's whole budget is about 30 s, under the repaint's reserve.
    const { slides } = await render({ deadlineAt: Date.now() + 90_000 })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({
      model: 'html',
      word_check: { repaint: { status: 'skipped', reason: 'no_time_left', reserve_ms: ILLUSTRATED_REPAINT_RESERVE_MS, for: ['photoreal'] } },
      picture_repaint: { outcome: 'text_only' },
    })
  })

  it('ENG-1132 — the first illustrated repaint still a photo: a second, one-object repaint is kept when it reads as made', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce(illustration)
    const { slides } = await render()
    expect(repaints()).toHaveLength(2)
    expect(mocks.composeFallback).not.toHaveBeenCalled()
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { outcome: 'repainted' },
      word_check: { repaint: { kept: 'repaint_simplified', simplified: { status: 'painted', kept: 'repaint' } } },
    })
  })

  it('a cover going text-only is never the deck anchor', async () => {
    deck(3)
    mocks.probeAt.mockResolvedValue(photo)
    // The cover and both its repaints read as photos of people; slides 2..n as illustrations.
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValue(illustration)
    const { completed, slides } = await render()
    expect(slides[0].model).toBe('html')
    expect(completed.renderMetadata.deck_anchor).toMatchObject({ used: false })
    for (const call of firstPaints().slice(1)) expect(optionsOf(call).referenceImageUrls).not.toContain(ANCHOR_URL)
  })

  it('the template could not be drawn: the paint ships flagged and held, as before', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue({ ...photo, people: true })
    mocks.composeFallback.mockRejectedValue(new Error('satori failed'))
    const { slides } = await render()
    expect(slides[0].model).toBe('gpt-image-2.5-flare')
    expect(slides[0].reason_codes).toContain('painted_photoreal_people_or_signs')
  })
})

describe('ENG-1358 — a slide with no real photo is photographic: its checks and its repaint ladder', () => {
  const photo = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.6, photoreal: true }
  /** A photo-like close-up of a thing: no person, sign or building. */
  const object = { ...photo, people: false, signage: false, buildings: false, writing: false }
  const icon = { status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, people: false }
  const photographed = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG)
  const illustrated = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)
  type WithNote = PaintOptions & { closingNote?: string }

  it('the paint is asked for a photo-style picture of a thing; a photo-like read with no people, signs or buildings ships, labelled', async () => {
    deck(1)
    mocks.probe.mockResolvedValue(object)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    const prompt = promptOf(mocks.generate.mock.calls[0])
    expect(prompt).toContain(NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE)
    expect(prompt).not.toContain('NEVER A FAKE PHOTO')
    // A photo-like read is what was asked for: never "artwork that reads as a photo", never repainted.
    expect(slides[0].reason_codes).not.toContain('painted_artwork_reads_as_photo')
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_people_or_signs')
    expect(slides[0]).not.toHaveProperty('picture_repaint')
    // The person check still read it.
    expect(mocks.figure).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({ picture_register: 'photographic', style_media: { made_picture: { kind: 'photographic', reads_as_photo: true } } })
  })

  it('ENG-1162 — a deck whose later photo ask turned "illustrations only" into real photos is photographic too', async () => {
    deck(1, { photoPolicy: 'real_photos' })
    mocks.probe.mockResolvedValue(object)
    const { slides } = await render()
    expect(promptOf(mocks.generate.mock.calls[0])).toContain(NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE)
    expect(slides[0]).toMatchObject({ picture_register: 'photographic' })
  })

  it('"illustrations only" keeps the illustrated rule, and nothing is labelled photo-style', async () => {
    deck(1, { photoPolicy: 'illustrations_only' })
    mocks.probe.mockResolvedValue({ ...icon })
    const { slides } = await render()
    const prompt = promptOf(mocks.generate.mock.calls[0])
    expect(prompt).toContain(NO_CONTENT_PICTURE_RULE)
    expect(prompt).not.toContain(NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE)
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('an end card is left as it was: the illustrated rule, no label', async () => {
    deck(1, { overrides: { 0: { endCard: true } } })
    mocks.probe.mockResolvedValue(object)
    const { slides } = await render()
    expect(promptOf(mocks.generate.mock.calls[0])).toContain(NO_CONTENT_PICTURE_RULE)
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('a photo-like read WITH people: one photographed object, then the flat icon, then text-only', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue({ ...photo, people: true })
    const { slides } = await render()

    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(photographed()).toHaveLength(1)
    expect(illustrated()).toHaveLength(1)
    const [first, object1, flat] = mocks.generate.mock.calls
    // Round 1: the photographed object, without the story picture we generated, pinned to the painter.
    expect(optionsOf(first).referenceLabels).toContain('content')
    expect(optionsOf(object1).usageTag).toBe(CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG)
    expect(optionsOf(object1).referenceLabels).not.toContain('content')
    expect(optionsOf(object1).model).toBe('gpt-image-2.5-flare')
    expect(optionsOf(object1).fallbackModels).toEqual([])
    expect(promptOf(object1)).toContain(PHOTOGRAPHIC_REPAINT_RULE)
    expect(promptOf(object1)).not.toContain(PHOTOREAL_REPAINT_RULE)
    expect((optionsOf(object1) as WithNote).closingNote).toBe(PHOTOGRAPHIC_REPAINT_CLOSING_NOTE)
    // Round 2: today's flat icon, tagged as the illustrated repaint.
    expect(optionsOf(flat).usageTag).toBe(CAROUSEL_ILLUSTRATED_REPAINT_USAGE_TAG)
    expect(promptOf(flat)).toContain(SIMPLIFIED_REPAINT_RULE)
    expect(slides[0]).toMatchObject({
      model: 'html',
      picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'text_only' },
      word_check: { repaint: { register: 'photographic', kept: 'first', simplified: { status: 'painted', kept: 'first', after: 'photoreal' } } },
    })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'painted_photoreal_text_only']))
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('the photographed object read clean is the slide, and still labelled photo-style', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValueOnce(object)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(photographed()).toHaveLength(1)
    expect(mocks.composeFallback).not.toHaveBeenCalled()
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' },
      word_check: { repaint: { status: 'painted', kept: 'repaint', register: 'photographic' } },
      style_media: { made_picture: { kind: 'photographic', reads_as_photo: true } },
      picture_register: 'photographic',
    })
    // ENG-2292 — a photo-style slide among photos: nothing to hold.
    expect(slides[0].reason_codes).not.toContain('drawn_in_photo_carousel')
  })

  it('the photographed object unread never ships (no second read): the flat icon is tried, and kept when read clean', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe
      .mockResolvedValueOnce({ ...photo, people: true })
      .mockResolvedValueOnce({ status: 'unavailable', reason: 'timeout' })
      .mockResolvedValue(icon)
    const { slides, completed } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    // ENG-2292 — the deck carries the hold too (auto-post reads the deck's codes), and the review says why.
    expect(completed.qaSnapshot.reasonCodes).toContain('drawn_in_photo_carousel')
    expect(completed.qaSnapshot.safeSummary).toContain('Slide 1 is a drawing in a carousel of photos')
    // The first paint, the photographed object (once), the flat icon: no ENG-1346 second read.
    expect(mocks.probe).toHaveBeenCalledTimes(3)
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { outcome: 'repainted' },
      word_check: { repaint: { kept: 'repaint_simplified', picture: { unread: true }, simplified: { status: 'painted', kept: 'repaint', after: 'photographic_not_kept' } } },
    })
    expect(slides[0].reason_codes).not.toContain(PAINTED_PICTURE_UNCHECKED_CODE)
    // The flat icon is an illustration: no photo-style label.
    expect(slides[0]).not.toHaveProperty('picture_register')
    // ENG-2292 (Andre, 23 Nov) — a drawing among photos: held for a person, and named in the review note.
    expect(slides[0].reason_codes).toContain('drawn_in_photo_carousel')
  })

  it('ENG-1583 — too little time for the photographed object AND the flat icon: the flat icon goes first', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce({ ...photo, people: true }).mockResolvedValue(icon)
    // 150 s to the deadline: the slide's budget (~90 s) covers one repaint's reserve, not two.
    const { slides } = await render({ deadlineAt: Date.now() + 150_000 })
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(photographed()).toHaveLength(0)
    expect(illustrated()).toHaveLength(1)
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { outcome: 'repainted' },
      word_check: { repaint: { status: 'skipped', reason: 'no_time_for_flat_icon_after', kept: 'repaint_simplified', simplified: { status: 'painted', kept: 'repaint', after: 'photographic_not_kept' } } },
    })
    expect(slides[0].reason_codes).toContain('drawn_in_photo_carousel')
  })
})

describe('ENG-1358 — a photographic paint the check could not read never ships', () => {
  const photo = { status: 'found', mediaType: 'editorial_photo', confidence: 0.9, area: 0.6, photoreal: true }
  const object = { ...photo, people: false, signage: false, buildings: false, writing: false }
  const UNREAD = { status: 'unavailable', reason: 'timeout' }
  const photographed = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG)
  const copyRepaints = () => mocks.generate.mock.calls.filter((call) => optionsOf(call).usageTag === CAROUSEL_COPY_REPAINT_USAGE_TAG)

  it('an unread first paint takes the photographic ladder as a flagged one does; the object read clean ships', async () => {
    deck(1, { generatedPictures: true })
    // The first paint's read and its one retry (ENG-2208) both unread.
    mocks.probe.mockResolvedValueOnce(UNREAD).mockResolvedValueOnce(UNREAD).mockResolvedValueOnce(object)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(photographed()).toHaveLength(1)
    expect(slides[0]).toMatchObject({
      model: 'gpt-image-2.5-flare',
      picture_repaint: { first: ['picture_unread'], outcome: 'repainted' },
      word_check: { repaint: { kept: 'repaint', for: ['picture_unread'], register: 'photographic' } },
      picture_register: 'photographic',
    })
  })

  it('ENG-2208 — an unread first paint is read once more: read clean, it ships with no repaint', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce(UNREAD).mockResolvedValueOnce(object)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.probe).toHaveBeenCalledTimes(2)
    expect(mocks.probe.mock.calls[1][0]).toBe(mocks.probe.mock.calls[0][0])
    expect(slides[0]).toMatchObject({ model: 'gpt-image-2.5-flare', style_media: { probe_retry: { first: 'timeout', read: true }, output: { status: 'found' } } })
    expect(slides[0]).not.toHaveProperty('picture_repaint')
  })

  it('ENG-2208 — still unread on the retry: the photographic ladder as before', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce(UNREAD).mockResolvedValueOnce(UNREAD).mockResolvedValue(object)
    const { slides } = await render()
    expect(photographed()).toHaveLength(1)
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['picture_unread'], outcome: 'repainted' } })
  })

  it('ENG-2208 — no retry that would starve the ladder\'s second rung: the first read stands', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce(UNREAD).mockResolvedValue(object)
    // 160 s to the deadline: about 100 s for the slide — one repaint's 60 s reserve and a retry, not two repaints'.
    await render({ deadlineAt: Date.now() + 160_000 })
    const firstPng = mocks.probe.mock.calls[0][0]
    expect(mocks.probe.mock.calls.filter((call) => call[0] === firstPng)).toHaveLength(1)
  })

  it('ENG-2208 — a permanent probe failure (not configured, an unreadable reply) is not retried', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce({ status: 'unavailable', reason: 'media detector reply could not be read' }).mockResolvedValue(object)
    const { slides } = await render()
    const firstPng = mocks.probe.mock.calls[0][0]
    expect(mocks.probe.mock.calls.filter((call) => call[0] === firstPng)).toHaveLength(1)
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['picture_unread'] } })
  })

  it('ENG-2208 — only transient probe failures are retried', () => {
    for (const reason of ['timeout', 'Request timed out.', 'Connection error.', '502 Bad Gateway', '429 Too Many Requests', 'This operation was aborted']) {
      expect(transientProbeFailure(reason)).toBe(true)
    }
    for (const reason of ['media detector not configured', 'media detector reply could not be read', '400 Invalid image', '401 Unauthorized']) {
      expect(transientProbeFailure(reason)).toBe(false)
    }
  })

  it('unread first paint, failed object, failed flat icon: drawn text-only with its own code', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue(UNREAD)
    mocks.generate
      .mockImplementationOnce(async () => painted())
      .mockRejectedValueOnce(new Error('provider down'))
      .mockRejectedValueOnce(new Error('provider down'))
    const { slides } = await render()
    expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({ model: 'html', picture_repaint: { first: ['picture_unread'], outcome: 'text_only' } })
    expect(slides[0].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'photo_style_unread_text_only']))
    expect(slides[0].fallback_cause).toBe('photo_check_failed')
    expect(slides[0].reason_codes).not.toContain('painted_photoreal_text_only')
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('every read unread: the flat icon may ship flagged as ENG-1346 allows an illustration — never the photo', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue(UNREAD)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(3)
    expect(slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint_simplified' } } })
    expect(slides[0].reason_codes).toContain(PAINTED_PICTURE_UNCHECKED_CODE)
    expect(slides[0]).not.toHaveProperty('picture_register')
  })

  it('a copy-only repaint of a photographic slide that reads unread is not kept: the clean first paint ships', async () => {
    deck(1, { generatedPictures: true })
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    mocks.probe.mockResolvedValueOnce(object).mockResolvedValueOnce(UNREAD)
    const { slides } = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(copyRepaints()).toHaveLength(1)
    expect(slides[0]).toMatchObject({ word_check: { repaint: { status: 'painted', kept: 'first' } }, picture_register: 'photographic' })
    expect(slides[0]).toMatchObject({ style_media: { output: { status: 'found' } } })
  })

  it('the illustration register keeps today\'s rule: an unread first paint ships, an unread copy repaint is kept', async () => {
    deck(1, { generatedPictures: true, photoPolicy: 'illustrations_only' })
    mocks.probe.mockResolvedValue(UNREAD)
    const first = await render()
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(first.slides[0].model).toBe('gpt-image-2.5-flare')

    mocks.generate.mockClear()
    mocks.words.mockResolvedValueOnce(mismatch({ missing: [BODY] })).mockResolvedValue(CLEAN)
    const copy = await render()
    expect(copyRepaints()).toHaveLength(1)
    expect(copy.slides[0]).toMatchObject({ word_check: { repaint: { kept: 'repaint' } } })
  })
})

describe('ENG-1358 (review, 20 Oct) — every picture of a photographic slide is held to no people, signs or places', () => {
  const madeWith = (fields: Record<string, unknown>) => ({ status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.6, photoreal: false, ...fields })

  it('a picture that reads as made but shows people buys the photographic ladder too', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce(madeWith({ people: true, signage: false, buildings: false, writing: false }))
      .mockResolvedValue(madeWith({ people: false, signage: false, buildings: false, writing: false }))
    const { slides } = await render()
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['painted_photoreal_people_or_signs'], outcome: 'repainted' } })
    expect(optionsOf(mocks.generate.mock.calls[1]).usageTag).toBe(CAROUSEL_PHOTOGRAPHIC_REPAINT_USAGE_TAG)
  })

  it('a read that does not say people, signs and buildings is unread: the ladder, never shipped', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValueOnce(madeWith({})).mockResolvedValue(madeWith({ people: false, signage: false, buildings: false, writing: false }))
    const { slides } = await render()
    expect(slides[0]).toMatchObject({ picture_repaint: { first: ['picture_unread'], outcome: 'repainted' } })
  })

  it('the person check reads a made-looking photographic picture too; the illustration register\'s does not', async () => {
    deck(1, { generatedPictures: true })
    mocks.probe.mockResolvedValue(madeWith({ people: false, signage: false, buildings: false, writing: false }))
    const { slides } = await render()
    expect(mocks.figure).toHaveBeenCalledTimes(1)
    expect(slides[0]).toMatchObject({ picture_register: 'photographic' })

    mocks.figure.mockClear()
    deck(1, { generatedPictures: true, photoPolicy: 'illustrations_only' })
    await render()
    expect(mocks.figure).not.toHaveBeenCalled()
  })

  it('a slide rescued by the template keeps its photo-style story picture, and is labelled so', async () => {
    const story = (imageRegister: string) => ({ 0: { resolvedImageUrl: 'https://storage.example/generated-1.png', asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister } } }) as unknown as Record<number, Partial<CarouselRenderSlide>>
    deck(1, { overrides: story('photographic') })
    mocks.generate.mockRejectedValue(new GraphicModerationError('gpt-image-2.5-flare', 'refused'))
    const { slides } = await render()
    expect(slides[0]).toMatchObject({ model: 'html', picture_register: 'photographic', content_asset: { image_register: 'photographic' } })
    expect(aiPictureCaptionLines({ render_metadata: { qa_snapshot: { slides } } })).toEqual(['Some images are AI-generated.'])

    deck(1, { overrides: story('illustration') })
    const illustrated = await render()
    expect(illustrated.slides[0]).not.toHaveProperty('picture_register')
  })
})

describe('ENG-1377 — a painted end card that still fails its word check is drawn with the template', () => {
  const END_LINE = 'Follow A47 for more'
  /** The prod shape (18 Oct): one story card, then the brand end card. */
  const cardWithEndCard = () => deck(2, { overrides: { 1: { headline: END_LINE, body: '', endCard: true, styleArchetypeRole: 'close_cta' } } })
  const judgedEndCard = (call: unknown[]) => (call[1] as { expected: string[] }).expected.includes(END_LINE)

  it('the end card painted twice and repainted with a stray line: the template end card, no hold code', async () => {
    cardWithEndCard()
    // The recorded prod verdicts: the first paint set the line twice, the repaint added a line of its own.
    let endCardChecks = 0
    mocks.words.mockImplementation(async (...call: unknown[]) => {
      if (!judgedEndCard(call)) return CLEAN
      endCardChecks += 1
      return endCardChecks === 1 ? { ...mismatch({}), repeated: [END_LINE] } : mismatch({ unexpectedText: ['Stay tuned as we share more updates.'] })
    })
    const { slides, completed } = await render()

    expect(endCardChecks).toBe(2)
    expect(mocks.composeFallback).toHaveBeenCalledTimes(1)
    expect((mocks.composeFallback.mock.calls[0][0] as { slide: CarouselRenderSlide }).slide).toMatchObject({ position: 2, endCard: true })
    // The story slide is painted as before.
    expect(slides[0].model).toBe('gpt-image-2.5-flare')
    expect(slides[0].reason_codes).not.toContain('painted_text_mismatch')
    // The end card is the template, says why, and keeps its word check and painted slide as evidence.
    expect(slides[1].model).toBe('html')
    expect(slides[1].reason_codes).toEqual(expect.arrayContaining(['html_fallback', 'end_card_template_after_word_check']))
    expect(slides[1].fallback_cause).toBe('end_card_word_check')
    expect(slides[1].reason_codes).not.toContain('painted_text_mismatch')
    expect(slides[1]).toMatchObject({
      word_check: { attempts: [{ attempt: 'first', verdict: 'mismatch' }, { attempt: 'repaint', verdict: 'mismatch' }] },
      painted_url: 'https://storage.example/CarouselVariants/run-l/variant-l/slide-2-painted.png',
      fell_back_from: [{ model: 'gpt-image-2.5-flare', error: expect.stringContaining('end card still failed its word check') }],
    })
    // The summary the routine publish hold reads carries neither hold code.
    expect(completed.qaSnapshot.reasonCodes).toContain('end_card_template_after_word_check')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('html_fallback')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('painted_text_mismatch')
  })

  it('a story slide that still fails its word check keeps its flag; the end card that passed is painted', async () => {
    cardWithEndCard()
    mocks.words.mockImplementation(async (...call: unknown[]) => (judgedEndCard(call) ? CLEAN : mismatch({ misspelled: [HEADLINE] })))
    const { slides, completed } = await render()

    expect(mocks.composeFallback).not.toHaveBeenCalled()
    expect(slides[0].model).toBe('gpt-image-2.5-flare')
    expect(slides[0].reason_codes).toContain('painted_text_mismatch')
    expect(slides[1].model).toBe('gpt-image-2.5-flare')
    expect(completed.qaSnapshot.reasonCodes).toContain('painted_text_mismatch')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('end_card_template_after_word_check')
  })

  it('any other template slide in the same deck still says html_fallback', async () => {
    cardWithEndCard()
    mocks.words.mockImplementation(async (...call: unknown[]) => (judgedEndCard(call) ? mismatch({ unexpectedText: ['Stay tuned'] }) : CLEAN))
    // The story slide is refused by the painter: the ENG-615 template rescue.
    mocks.generate.mockImplementation(async (options: PaintOptions) => {
      if (options.prompt(options.model).includes(HEADLINE)) throw new GraphicModerationError('gpt-image-2.5-flare', 'rejected by the safety system')
      return painted()
    })
    const { slides, completed } = await render({ deckAnchor: false })

    expect(slides.map((slide) => slide.model)).toEqual(['html', 'html'])
    expect(slides[0].reason_codes).toContain('image_model_refused')
    expect(slides[1].reason_codes).toContain('end_card_template_after_word_check')
    expect(completed.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['html_fallback', 'end_card_template_after_word_check']))
  })

  it('a template that cannot be composed leaves the painted end card flagged, as before', async () => {
    cardWithEndCard()
    mocks.words.mockImplementation(async (...call: unknown[]) => (judgedEndCard(call) ? mismatch({ unexpectedText: ['Stay tuned'] }) : CLEAN))
    mocks.composeFallback.mockRejectedValue(new Error('satori exploded'))
    const { slides, completed } = await render()

    expect(slides[1].model).toBe('gpt-image-2.5-flare')
    expect(slides[1].reason_codes).toContain('painted_text_mismatch')
    expect(completed.qaSnapshot.reasonCodes).toContain('painted_text_mismatch')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('end_card_template_after_word_check')
  })
})

describe('ENG-1366 — an end card painted from the set\'s own Ending is told, last, to leave STYLE\'s other text out', () => {
  const END_LINE = 'Follow A47 for more'
  const cardWithEndCard = () => deck(2, { overrides: { 1: { headline: END_LINE, body: '', endCard: true, styleArchetypeRole: 'close_cta' } } })
  const endCardPaints = () => mocks.generate.mock.calls.filter((call) => promptOf(call).includes(`Headline: ${END_LINE}`))
  const noteOf = (call: unknown[]) => (optionsOf(call) as PaintOptions & { closingNote?: string }).closingNote

  it('the end card\'s first paint and its repaint both end on the note; the story slide never gets it', async () => {
    cardWithEndCard()
    // The prod shape (17 Oct, variant 40f82388): the first paint set the follow line twice.
    let endCardChecks = 0
    mocks.words.mockImplementation(async (...call: unknown[]) => {
      if (!(call[1] as { expected: string[] }).expected.includes(END_LINE)) return CLEAN
      endCardChecks += 1
      return endCardChecks === 1 ? { ...mismatch({}), repeated: [END_LINE] } : CLEAN
    })
    await render()

    expect(endCardPaints()).toHaveLength(2)
    for (const call of endCardPaints()) expect(noteOf(call)).toBe(END_CARD_SET_ENDING_CLOSING_NOTE)
    const storyPaints = mocks.generate.mock.calls.filter((call) => promptOf(call).includes(`Headline: ${HEADLINE}`))
    expect(storyPaints.length).toBeGreaterThan(0)
    for (const call of storyPaints) expect(noteOf(call) ?? '').not.toContain('END CARD')
  })

  it('an Ending whose STYLE shows no picture keeps its no-picture note, and the end-card note comes after it', async () => {
    cardWithEndCard()
    mocks.probeAt.mockResolvedValue({ status: 'none' })
    await render()

    expect(endCardPaints()).toHaveLength(1)
    expect(noteOf(endCardPaints()[0])).toBe(`${NO_PICTURE_CLOSING_NOTE}\n\n${END_CARD_SET_ENDING_CLOSING_NOTE}`)
  })

  it('the note quotes no words for the painter to copy, and asks for each line once', () => {
    expect(END_CARD_SET_ENDING_CLOSING_NOTE).toContain('each line painted exactly once')
    expect(END_CARD_SET_ENDING_CLOSING_NOTE).toContain('ONE text block')
    expect(END_CARD_SET_ENDING_CLOSING_NOTE).toContain('paint no text there at all')
    expect(END_CARD_SET_ENDING_CLOSING_NOTE).not.toMatch(/stay tuned|follow/i)
    // An end card in its cover's look keeps its own note, which already says it.
    expect(END_CARD_COVER_LOOK_CLOSING_NOTE).toContain('each painted exactly once')
  })

  it('structured mode carries no closing note on the end card, as before', async () => {
    cardWithEndCard()
    await render({ referenceMode: 'structured' })

    const endCard = mocks.generate.mock.calls.filter((call) => promptOf(call).includes(END_LINE))
    expect(endCard.length).toBeGreaterThan(0)
    for (const call of endCard) expect(noteOf(call)).toBeUndefined()
  })
})

describe('ENG-2292 — a story picture swapped for a drawing, in a carousel of photos', () => {
  const drawing = { status: 'found', mediaType: 'generated_illustration', confidence: 0.9, area: 0.5, photoreal: false, people: false, signage: false, buildings: false, writing: false }
  const swapped = { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', imageRegister: 'illustration', reasonCodes: ['photo_style_picture_illustrated'] }

  it('is held for a person when the carousel is photos', async () => {
    deck(1, { generatedPictures: true, overrides: { 0: { asset: swapped } as never } })
    mocks.probe.mockResolvedValue(drawing)
    const { slides, completed } = await render()
    expect(slides[0].reason_codes).toContain('drawn_in_photo_carousel')
    expect(completed.qaSnapshot.reasonCodes).toContain('drawn_in_photo_carousel')
  })

  it('is not held when the carousel asked for illustrations', async () => {
    deck(1, { generatedPictures: true, photoPolicy: 'illustrations_only', overrides: { 0: { asset: swapped } as never } })
    mocks.probe.mockResolvedValue(drawing)
    const { slides, completed } = await render()
    expect(slides[0].reason_codes).not.toContain('drawn_in_photo_carousel')
    expect(completed.qaSnapshot.reasonCodes).not.toContain('drawn_in_photo_carousel')
  })
})
