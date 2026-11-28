import { describe, expect, it, vi } from 'vitest'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

// Keep every real helper except the satori compose itself, which needs fonts and is exercised
// elsewhere — this test is about the fallback's ASSEMBLY, not the pixels.
const composeMock = vi.fn()
// ENG-2219 — how many layouts read a background (each composes it): the layout itself stays real.
const layoutCalls = vi.fn()
vi.mock('@/lib/content/carousel-satori-compositor', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/content/carousel-satori-compositor')>()
  return {
    ...actual,
    composeSatoriCarouselSlide: (...args: unknown[]) => composeMock(...args),
    layoutSatoriSlideText: (params: Parameters<typeof actual.layoutSatoriSlideText>[0]) => { layoutCalls(params); return actual.layoutSatoriSlideText(params) },
  }
})

// ENG-1733 — the rescue's one headline rewrite; every other copy-fit helper stays real.
const rewriteMock = vi.fn()
vi.mock('@/lib/content/carousel-copy-fit', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/content/carousel-copy-fit')>()
  return { ...actual, rewriteCarouselCopyRemembering: (...args: unknown[]) => rewriteMock(...args) }
})

import { composeHtmlFallbackSlide, composeHtmlFallbackSlideAtHeadlineSize, coverHeadlineInEmptyPanel, photoRegionAboveTint, underTintFallbackLayout, underTintReferenceScrims } from '@/lib/content/render-html-carousel'
import { personKeepBoxes } from '@/lib/content/carousel-photo-window'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

function context(): { input: CarouselRenderInput } {
  return {
    input: {
      runId: 'run-fallback',
      contentOutputId: 'output-fallback',
      width: 1080,
      height: 1350,
      theme: {
        background: '#000', surface: '#111', foreground: '#fff', muted: '#888',
        accent: '#0a8', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slides: [],
    } as unknown as CarouselRenderInput,
  } as { input: CarouselRenderInput }
}

const png = Buffer.from('composite')
const bg = Buffer.from('background')

describe('composeHtmlFallbackSlide (ENG-615)', () => {
  it('composes the slide at the render dimensions and returns composite + clean background', async () => {
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const slide: CarouselRenderSlide = {
      position: 2, kind: 'body', headline: 'A court ruling', body: 'The appeal was dismissed.',
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    } as unknown as CarouselRenderSlide

    const result = await composeHtmlFallbackSlide({ context: context() as never, slide })

    expect(result.composite).toBe(png)
    expect(result.background).toBe(bg)
    expect(composeMock).toHaveBeenCalledTimes(1)
    expect(composeMock.mock.calls[0][0]).toMatchObject({ width: 1080, height: 1350 })
  })

  it('does NOT mutate the caller’s slide — five workers share one slides array', async () => {
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    // Frozen: if the fallback normalized copy onto THIS object instead of a clone, the mutation
    // would throw. It must work on a copy.
    const slide = Object.freeze({
      position: 1, kind: 'cover', headline: 'Headline', body: 'Body.',
      asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    }) as unknown as CarouselRenderSlide

    await expect(composeHtmlFallbackSlide({ context: context() as never, slide })).resolves.toBeDefined()
    expect(slide.headline).toBe('Headline')
  })
})

/**
 * ENG-1132 (8 Oct, berita ks, content_output d06dc6e9 slide 3) — a set with only a COVER reference:
 * a middle slide has no reference layout at all, so the page layout (which keyed on the reference
 * layout's picture area) never ran, and the slide's archetype drew its small text boxes under an
 * empty picture card: bare text at the foot of a black page.
 */
describe('composeHtmlFallbackSlide — a slide with no picture takes the page (ENG-1132)', () => {
  const archetype = (id: string, role: string, mediaMode: string, headlineY: number, bodyY: number) => ({
    id,
    role,
    mediaMode,
    slots: {
      headline: { box: { x: 0.07, y: headlineY, width: 0.86, height: 0.11 }, align: 'left', maxLines: 3, maxWords: 14, minLines: 1, minWords: 4, overflow: 'rewrite', presence: 'required', targetLines: 2, verticalAlign: 'top' },
      body: { box: { x: 0.07, y: bodyY, width: 0.86, height: 0.11 }, align: 'left', maxLines: 6, maxWords: 42, minLines: 0, minWords: 12, overflow: 'rewrite', presence: 'optional', targetLines: 4, verticalAlign: 'top' },
    },
    colors: { accent: '#d3222a', background: '#000000', foreground: '#ffffff' },
    textAlign: 'left', bodyWeight: 500, imageInsetPx: 56, headingFamily: 'body_sans', headingSizePx: 54, headingWeight: 700,
    imageRadiusPx: 22, contentTopGapPx: 52, gradientOpacity: 0.52, headingUppercase: false, headingLineHeight: 1.04,
    imageHeightPercent: mediaMode === 'none' ? 0 : 38, backgroundTreatment: 'soft_gradient',
    gradientRadiusPercent: 62, gradientAnchorXPercent: 58, gradientAnchorYPercent: 100,
  })
  /** The berita ks set, cut down: one cover reference (with its picture), no middle reference. */
  const coverOnlySet = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      archetypeId: 'cover_news_headline',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0, y: 0, width: 1, height: 0.74 },
        logoSlot: { box: { x: 0.81, y: 0.06, width: 0.12, height: 0.08 }, confidence: 0.95 },
        headlineSlot: { box: { x: 0.1, y: 0.79, width: 0.8, height: 0.17 }, align: 'center', maxLines: 4, maxWords: 14, minLines: 2, minWords: 4, overflow: 'fit', presence: 'required', targetLines: 3, verticalAlign: 'bottom' },
        bodySlot: { box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'center', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'hide_optional', presence: 'forbidden', targetLines: 0, verticalAlign: 'bottom' },
        warnings: [],
        overlayTreatments: [],
      },
    }],
    slideArchetypes: [
      archetype('photo-explainer', 'photo_explainer', 'inset_card', 0.72, 0.84),
      archetype('text-editorial', 'text_editorial', 'none', 0.08, 0.25),
    ],
  }
  const coverOnlyContext = () => {
    const base = context()
    return { input: { ...base.input, styleProfile: coverOnlySet } } as never
  }
  const middleSlide = (styleArchetypeId: string) => ({
    position: 3, kind: 'news', styleArchetypeId,
    headline: 'Belanjawan Sarawak 2027 dalam agenda sidang',
    body: 'Persidangan DUN pada Oktober dijadual merangkumi pembentangan Belanjawan Sarawak 2027.',
    asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' },
  }) as unknown as CarouselRenderSlide

  it('lays the words over the page when the slide\'s archetype keeps room for a picture and none is drawn', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: coverOnlyContext(), slide: middleSlide('photo-explainer') })
    const call = composeMock.mock.calls[0][0]
    // The page's boxes (`textOnlyPageSlots`), not the archetype's foot-of-the-page ones (0.72 / 0.84).
    expect(call.headlineSlot.box).toMatchObject({ x: 0.08, y: 0.16, width: 0.84 })
    expect(call.bodySlot.box).toMatchObject({ x: 0.08, y: 0.5 })
    expect(call.background).toBeUndefined()
    expect(call.slide.eyebrow).toBeUndefined()
  })

  it('keeps a text-only archetype\'s own layout: it was designed with no picture', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: coverOnlyContext(), slide: middleSlide('text-editorial') })
    expect(composeMock.mock.calls[0][0].headlineSlot.box).toMatchObject({ y: 0.08 })
  })

  it('keeps the archetype\'s layout when the slide has its picture', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({
      context: coverOnlyContext(),
      slide: { ...middleSlide('photo-explainer'), resolvedImageUrl: `data:image/png;base64,${Buffer.from('photo').toString('base64')}` } as CarouselRenderSlide,
    })
    const call = composeMock.mock.calls[0][0]
    expect(call.headlineSlot.box).toMatchObject({ y: 0.72 })
    expect(call.background).toBeDefined()
  })
})

/**
 * ENG-1731 (27 Oct, staging, Torchlight 10, content_output eefc0f85, variants 85e2c125 / 417865fd) — a
 * cover whose photo window failed is drawn by this template rescue, which laid out once: the headline,
 * fitted against the painter's roomier allowance, overflowed the template's box and the compositor's
 * last-resort clamp cut it mid-word ("Dubai Fitness Challenge begins its 10th edition on Satu…"). A
 * cover never ends mid-word (Andre): it is set smaller or cut at a word, never with "…".
 */
describe('composeHtmlFallbackSlide — a cover headline is never cut with "…" (ENG-1731)', () => {
  const HEADLINE = 'Dubai Fitness Challenge begins its 10th edition on Saturday, October 31, 2026'
  const coverSet = (headlineSlot: Record<string, unknown>) => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      archetypeId: 'cover',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0, y: 0, width: 1, height: 0.74 },
        logoSlot: { box: { x: 0.81, y: 0.06, width: 0.12, height: 0.08 }, confidence: 0.95 },
        headlineSlot,
        bodySlot: { box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'center', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'hide_optional', presence: 'forbidden', targetLines: 0, verticalAlign: 'bottom' },
        warnings: [],
        overlayTreatments: [],
      },
    }],
  })
  const tightHeadline = { box: { x: 0.1, y: 0.8, width: 0.8, height: 0.12 }, align: 'center', maxLines: 2, maxWords: 22, minLines: 1, minWords: 8, overflow: 'fit', presence: 'required', targetLines: 2, verticalAlign: 'bottom' }
  const roomyHeadline = { box: { x: 0.05, y: 0.62, width: 0.9, height: 0.3 }, align: 'center', maxLines: 6, maxWords: 22, minLines: 1, minWords: 8, overflow: 'fit', presence: 'required', targetLines: 3, verticalAlign: 'bottom' }

  async function photoCover(): Promise<CarouselRenderSlide> {
    const sharp = (await import('sharp')).default
    const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#2b4a6f' } }).png().toBuffer()
    return {
      position: 1, kind: 'cover', headline: HEADLINE, body: '', highlightPhrase: 'October 31, 2026',
      resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}`,
      asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
    } as unknown as CarouselRenderSlide
  }
  const ctx = (headlineSlot: Record<string, unknown>) => {
    const base = context()
    return { input: { ...base.input, styleProfile: coverSet(headlineSlot) } } as never
  }
  /** What the slide actually draws: the real layout of exactly what was handed to the compose. */
  async function drawnHeadline() {
    const { layoutSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
    const laidOut = await layoutSatoriSlideText(composeMock.mock.calls[0][0])
    const placement = laidOut.metrics.headline
    const lines = laidOut.items.map((item) => item.text)
    return { truncated: placement?.truncated, fitScale: placement?.fitScale, lines }
  }
  const exactCopyCtx = (headlineSlot: Record<string, unknown>) => {
    const base = ctx(headlineSlot) as unknown as { input: CarouselRenderInput }
    return { ...base, copyMeaning: { version: 1, language: 'en', exactCopy: true, operatorCopy: true, totalSlides: 1 } } as never
  }

  it('sets an overflowing cover headline to fit its box: no line ends in "…", nothing cut mid-word', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx(tightHeadline), slide: await photoCover() })

    const drawn = await drawnHeadline()
    expect(drawn.truncated).toBe(false)
    expect(drawn.lines.length).toBeGreaterThan(0)
    for (const line of drawn.lines) expect(line).not.toMatch(/…$/u)
    // Every drawn word is a whole word of the headline, in order: set smaller or cut at a word only.
    const drawnWords = drawn.lines.join(' ').split(/\s+/).filter(Boolean)
    const sourceWords = HEADLINE.toUpperCase().split(/\s+/)
    expect(drawnWords).toEqual(sourceWords.slice(0, drawnWords.length))
    expect(result.copyFitFallback?.headline).toBeDefined()
  })

  it('never cuts the operator\'s own words: an exact-copy cover is only ever set smaller', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: exactCopyCtx(tightHeadline), slide: await photoCover() })
    expect(composeMock.mock.calls[0][0].slide.headline).toBe(HEADLINE)
    // Drawn whole: set smaller than the slot's own size, and not clamped with "…".
    const drawn = await drawnHeadline()
    expect(drawn.truncated).toBe(false)
    expect(drawn.fitScale).toBeLessThan(1)
    for (const line of drawn.lines) expect(line).not.toMatch(/…$/u)
  })

  it('draws the operator\'s words whole at the readable minimum when they are over the slot\'s word cap, and flags it', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    // 13 words against an 8-word cap: no "set smaller" candidate exists, yet the box holds them small.
    const overCap = { ...tightHeadline, box: { x: 0.06, y: 0.8, width: 0.88, height: 0.12 }, maxWords: 8, minWords: 1 }
    const result = await composeHtmlFallbackSlide({ context: exactCopyCtx(overCap), slide: await photoCover() })

    const call = composeMock.mock.calls[0][0]
    expect(call.slide.headline).toBe(HEADLINE)
    expect(call.fitFloorPx?.headline).toBeGreaterThan(0)
    expect(result.copyShortening).toEqual(['operator_words_kept_over_box'])
    const drawn = await drawnHeadline()
    expect(drawn.truncated).toBe(false)
    expect(drawn.lines.join(' ').split(/\s+/)).toEqual(HEADLINE.toUpperCase().split(/\s+/))
  })

  it('never stands the lone highlight phrase in for the cover: the rescue has no rewrite before it', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    // No meaning floor, so the 3-word highlight would otherwise be tried before any cut.
    const result = await composeHtmlFallbackSlide({ context: ctx({ ...tightHeadline, minWords: 1 }), slide: await photoCover() })

    expect(result.copyFitFallback?.headline).not.toBe('highlight_phrase')
    const drawn = await drawnHeadline()
    expect(drawn.truncated).toBe(false)
    const drawnWords = drawn.lines.join(' ').split(/\s+/).filter(Boolean)
    expect(drawnWords).toEqual(HEADLINE.toUpperCase().split(/\s+/).slice(0, drawnWords.length))
  })

  it('runs no layout pass once the render\'s deadline has passed: the slide is composed as it stands', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx(tightHeadline), slide: await photoCover(), deadlineAt: Date.now() - 1 })
    expect(composeMock.mock.calls[0][0].fitFloorPx).toBeUndefined()
    expect(result.copyFitFallback).toBeUndefined()
  })

  it('leaves a headline that already fits exactly as written, with no fallback recorded', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx(roomyHeadline), slide: await photoCover() })

    const call = composeMock.mock.calls[0][0]
    expect(call.slide.headline).toBe(HEADLINE)
    expect(call.fitFloorPx).toBeUndefined()
    expect(result.copyFitFallback).toBeUndefined()
    expect((await drawnHeadline()).truncated).toBe(false)
  })
})

describe('composeHtmlFallbackSlide — the template cover fills its panel and is rewritten, not cut (ENG-1733)', () => {
  const HEADLINE = 'Late-October UAE forecasts paired morning fog risk with gradual cooling'
  // "Design 6 Visual Feature" (staging, 27 Oct): picture on top, solid blue panel below, the headline
  // on the picture's lower edge, the standfirst in the panel.
  const PANEL = { x: 0, y: 0.536, width: 1, height: 0.464 }
  const headlineOnPhoto = { box: { x: 0.058, y: 0.366, width: 0.74, height: 0.196 }, align: 'left', maxLines: 3, maxWords: 8, minLines: 1, minWords: 3, overflow: 'fit', presence: 'required', targetLines: 2, verticalAlign: 'bottom' }
  const panelSet = (headlineSlot: Record<string, unknown>, panel: Record<string, unknown> | null = { type: 'solid_panel', box: PANEL, color: '#2669cd', opacity: 1, source: 'pixel_measurement', confidence: 0.83 }) => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      archetypeId: 'cover',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0, y: 0, width: 1, height: 0.536 },
        logoSlot: { box: { x: 0.05, y: 0.05, width: 0.12, height: 0.08 }, confidence: 0.95 },
        headlineSlot,
        bodySlot: { box: { x: 0.058, y: 0.586, width: 0.575, height: 0.264 }, align: 'left', maxLines: 4, maxWords: 24, minLines: 0, minWords: 0, overflow: 'hide_optional', presence: 'optional', targetLines: 3, verticalAlign: 'top' },
        ...(panel ? { backgroundTreatment: panel } : {}),
        warnings: [],
        overlayTreatments: [],
      },
    }],
  })
  async function photoCover(body = ''): Promise<CarouselRenderSlide> {
    const sharp = (await import('sharp')).default
    const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#2b4a6f' } }).png().toBuffer()
    return {
      position: 1, kind: 'cover', headline: HEADLINE, body, highlightPhrase: 'morning fog risk',
      resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}`,
      asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
    } as unknown as CarouselRenderSlide
  }
  const ctx = (profile: unknown) => {
    const base = context()
    const siblings = [{ position: 1, kind: 'cover', headline: HEADLINE, body: '' }, { position: 2, kind: 'content', headline: 'Fog lifts by mid-morning', body: '' }]
    return { input: { ...base.input, styleProfile: profile, slides: siblings }, articleTitle: 'UAE weather', articleSummary: 'Fog and cooling.', brandVoiceBrief: null } as never
  }
  async function drawn() {
    const { layoutSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
    const call = composeMock.mock.calls[0][0]
    const laidOut = await layoutSatoriSlideText(call)
    return { call, truncated: laidOut.metrics.headline?.truncated, text: laidOut.items.map((item) => item.text).join(' ') }
  }

  it('moves a cover headline with no standfirst into the style\'s empty panel; the profile itself is untouched', () => {
    const profile = panelSet(headlineOnPhoto) as never
    const moved = coverHeadlineInEmptyPanel(profile, { position: 1, kind: 'cover', body: '' })
    const slot = moved?.referenceSequence[0].layout?.headlineSlot
    expect(slot?.box.y).toBeGreaterThanOrEqual(PANEL.y)
    expect((slot?.box.y ?? 0) + (slot?.box.height ?? 0)).toBeLessThanOrEqual(PANEL.y + PANEL.height)
    expect(slot?.maxWords).toBeGreaterThanOrEqual(16)
    expect((profile as { referenceSequence: Array<{ layout: { headlineSlot: { box: { y: number } } } }> }).referenceSequence[0].layout.headlineSlot.box.y).toBe(0.366)
    // A standfirst fills the panel, as the style draws it: the headline stays on the picture.
    expect(coverHeadlineInEmptyPanel(profile, { position: 1, kind: 'cover', body: 'Fog is likely on several mornings.' })).toBeNull()
    // No panel, or a headline already inside it: nothing to move.
    expect(coverHeadlineInEmptyPanel(panelSet(headlineOnPhoto, null) as never, { position: 1, kind: 'cover', body: '' })).toBeNull()
    expect(coverHeadlineInEmptyPanel(panelSet({ ...headlineOnPhoto, box: { ...headlineOnPhoto.box, y: 0.6 } }) as never, { position: 1, kind: 'cover', body: '' })).toBeNull()
  })

  it('draws the whole headline in the panel, with no cut and no rewrite', async () => {
    composeMock.mockReset()
    rewriteMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx(panelSet(headlineOnPhoto)), slide: await photoCover(), deadlineAt: Date.now() + 120_000 })
    const { call, truncated, text } = await drawn()
    expect(call.headlineSlot.box.y).toBeGreaterThanOrEqual(PANEL.y)
    expect(truncated).toBe(false)
    expect(text.split(/\s+/)).toEqual(HEADLINE.toUpperCase().split(/\s+/))
    expect(result.copyFitFallback).toBeUndefined()
    expect(rewriteMock).not.toHaveBeenCalled()
  })

  // ENG-2430 (Andre, 27 Nov) — a cover's headline is set smaller, whole, before anything rewrites or cuts it.
  it('ENG-2430 — sets a cover headline that does not fit smaller, whole, before any rewrite or cut', async () => {
    composeMock.mockReset()
    rewriteMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx(panelSet(headlineOnPhoto)), slide: await photoCover('Fog is likely on several mornings.'), deadlineAt: Date.now() + 120_000 })
    expect(rewriteMock).not.toHaveBeenCalled()
    expect(result.copyFitFallback?.headline).toBe('smaller_type')
    const { truncated, text } = await drawn()
    expect(truncated).toBe(false)
    expect(text.split(/\s+/)).toEqual(expect.arrayContaining(HEADLINE.toUpperCase().split(/\s+/)))
    expect(result.copyShortening ?? []).not.toContain('cover_headline_cut')
  })

  // A box too small for the whole headline even at the readable minimum: the rewrite, then the cut (ENG-1733).
  const tightOnPhoto = { ...headlineOnPhoto, box: { ...headlineOnPhoto.box, height: 0.04 } }

  it('rewrites a headline that does not fit even smaller, before any cut, when the render has time', async () => {
    composeMock.mockReset()
    rewriteMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    rewriteMock.mockResolvedValue({ headline: 'Morning fog returns as UAE cools', body: '', highlightPhrase: 'Morning fog' })
    // A standfirst keeps the headline on the picture, in its small box.
    const result = await composeHtmlFallbackSlide({ context: ctx(panelSet(tightOnPhoto)), slide: await photoCover('Fog is likely on several mornings.'), deadlineAt: Date.now() + 120_000 })
    expect(rewriteMock).toHaveBeenCalledTimes(1)
    // Review — measured against the OTHER slides only: a trim of its own headline overlaps itself.
    const siblings = (rewriteMock.mock.calls[0][1] as { siblingSlides: Array<{ position: number }> }).siblingSlides
    expect(siblings.map((other) => other.position)).not.toContain(1)
    expect(result.copyFitFallback?.headline).toBe('rewritten')
    const { truncated, text } = await drawn()
    expect(truncated).toBe(false)
    expect(text).toContain('MORNING FOG RETURNS AS UAE COOLS')
  })

  it('cuts at a word, as before, when the rewrite is refused or the render is short of time', async () => {
    for (const deadlineAt of [Date.now() + 120_000, Date.now() + 10_000]) {
      composeMock.mockReset()
      rewriteMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      rewriteMock.mockResolvedValue(null)
      const result = await composeHtmlFallbackSlide({ context: ctx(panelSet(tightOnPhoto)), slide: await photoCover('Fog is likely on several mornings.'), deadlineAt })
      expect(rewriteMock).toHaveBeenCalledTimes(deadlineAt - Date.now() > 60_000 ? 1 : 0)
      expect(result.copyFitFallback?.headline).toBe('shortened')
      // ENG-2430 — a cover drawn with its headline cut waits for a person.
      expect(result.copyShortening).toContain('cover_headline_cut')
      const { truncated } = await drawn()
      expect(truncated).toBe(false)
    }
  })
})

/**
 * ENG-1819 (Aurum, 31 Oct, Big Caring 7026a708 slide 3) — the style's picture box was a strip
 * (0.707 × 0.02 of the slide): the template drew the photo as a sliver at the foot, the words tiny in
 * that layout's boxes, and left the slide's short list out.
 */
describe('composeHtmlFallbackSlide — a strip picture box and the second text block (ENG-1819)', () => {
  const PHOTO = `data:image/png;base64,${Buffer.from('photo').toString('base64')}`
  const slot = (y: number, presence = 'required') => ({
    box: { x: 0.1, y, width: 0.8, height: 0.08 }, align: 'left', maxLines: 3, maxWords: 20, minLines: 1, minWords: 1,
    overflow: 'fit', presence, targetLines: 2, verticalAlign: 'top',
  })
  const setWith = (mediaBox: { x: number; y: number; width: number; height: number }) => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      archetypeId: 'cover_news_headline',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.9,
        mediaBox,
        headlineSlot: slot(0.16),
        bodySlot: slot(0.79, 'optional'),
        secondaryBodySlot: slot(0.6, 'optional'),
        warnings: [],
        overlayTreatments: [],
      },
    }],
  })
  const ctx = (mediaBox: { x: number; y: number; width: number; height: number }) =>
    ({ input: { ...context().input, height: 1440, styleProfile: setWith(mediaBox) } }) as never
  const slide = {
    position: 1, kind: 'cover', headline: 'Medical distribution',
    body: 'YMS distributes medical goods, specialising in geriatric care.',
    secondaryBody: 'Geriatric care\nMedical devices\nHome-care equipment',
    resolvedImageUrl: PHOTO,
    asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
  } as unknown as CarouselRenderSlide

  it('a strip picture box drops the photo: the words take the page, and the list is drawn under the body', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx({ x: 0.15, y: 0.979, width: 0.707, height: 0.02 }), slide })
    const call = composeMock.mock.calls[0][0]

    expect(result.photoDropped).toBe(true)
    expect(call.background).toBeUndefined()
    expect(call.referenceLayout?.mediaBox).toBeUndefined()
    expect(call.headlineSlot.box).toMatchObject({ x: 0.08, y: 0.16, width: 0.84 })
    expect(call.slide.secondaryBody).toBe('Geriatric care\nMedical devices\nHome-care equipment')
    expect(call.secondaryBodySlot.box).toMatchObject({ y: 0.7 })
    expect(call.secondaryBodySlot.maxLines).toBeGreaterThanOrEqual(3)
  })

  it('a picture box big enough keeps the photo in it, and the list in the style\'s own slot', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: ctx({ x: 0, y: 0.5, width: 1, height: 0.4 }), slide })
    const call = composeMock.mock.calls[0][0]

    expect(result.photoDropped).toBeUndefined()
    expect(call.background).toEqual(Buffer.from('photo'))
    expect(call.referenceLayout?.mediaBox).toMatchObject({ y: 0.5, height: 0.4 })
    expect(call.slide.secondaryBody).toBe('Geriatric care\nMedical devices\nHome-care equipment')
    expect(call.secondaryBodySlot?.box).toMatchObject({ y: 0.6 })
  })
})

/**
 * ENG-1910 (staging, 6 Nov, Torchlight 10, variant d2234f08 slide 4) — a refused photo-window slide in a
 * Khaleej-style set (photo on top, headline under it, body box FORBIDDEN) went to this template, which
 * merged the body into the headline and set all of it at body size: a slide with no headline. A painted
 * deck's rescue (`keepBody`) keeps the headline in its box and the body under it.
 */
describe('composeHtmlFallbackSlide — a painted slide\'s rescue keeps its headline and body apart (ENG-1910)', () => {
  const khaleejSet = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'cover',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0, y: 0, width: 1, height: 0.672 },
        logoSlot: { box: { x: 0.048, y: 0.108, width: 0.141, height: 0.058 }, confidence: 0.95 },
        headlineSlot: { box: { x: 0.067, y: 0.722, width: 0.854, height: 0.148 }, align: 'left', maxLines: 5, maxWords: 20, minLines: 2, minWords: 6, overflow: 'fit', presence: 'required', targetLines: 3, verticalAlign: 'bottom', typography: { family: 'serif', sizePx: 45, weight: 700, lineHeight: 1.25, letterSpacingEm: -0.01 } },
        bodySlot: { box: { x: 0.07, y: 0.9, width: 0.86, height: 0.05 }, align: 'left', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'fit', presence: 'forbidden', targetLines: 0, verticalAlign: 'top' },
        warnings: [],
        overlayTreatments: [],
      },
    }],
  }
  const khaleejContext = () => {
    const base = context()
    return { input: { ...base.input, styleProfile: khaleejSet } } as never
  }
  const HEADLINE = 'The two markets have different published activity plans'
  const BODY = 'What’s On lists 150-plus vendors, a funfair and Santa’s grotto at DXB; shopping, a live band and children’s activities at Madinat.'
  const slide = {
    position: 1, kind: 'cover', headline: HEADLINE, body: BODY,
    resolvedImageUrl: `data:image/png;base64,${Buffer.from('photo').toString('base64')}`,
    asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
  } as unknown as CarouselRenderSlide

  it('keepBody: the headline stays the headline, in its own box, and the body gets a box right under it', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: khaleejContext(), slide, keepBody: true })
    const call = composeMock.mock.calls[0][0]
    expect(call.slide.headline).toBe(HEADLINE)
    expect(call.slide.body).toBe(BODY)
    expect(call.headlineSlot.box).toMatchObject({ y: 0.722, height: 0.148 })
    expect(call.bodySlot.presence).toBe('optional')
    expect(call.bodySlot.box.y).toBeGreaterThanOrEqual(0.722 + 0.148)
    expect(call.bodySlot.box.y + call.bodySlot.box.height).toBeLessThanOrEqual(0.95)
    // Smaller than the headline: a body, not a second headline.
    expect(call.bodySlot.typography.sizePx).toBeLessThan(45)
    expect(call.background).toBeDefined()
    // The compositor draws from the safe-area contract's body slot: it must allow the body too
    // (staging 5f9243e4 slide 4: the contract still said 0 lines, and the body was dropped).
    expect(call.safeArea.slots.body.presence).toBe('optional')
    expect(call.safeArea.slots.body.budget.maxLines).toBeGreaterThan(0)
    expect(call.safeArea.slots.body.box).toEqual(call.bodySlot.box)
    expect(call.safeArea.slots.body.box.y + call.safeArea.slots.body.box.height)
      .toBeLessThanOrEqual(call.safeArea.safeArea.y + call.safeArea.safeArea.height + 1e-9)
  })

  it('without keepBody (the layered renderer), a forbidden body still merges into the headline, as before', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: khaleejContext(), slide })
    const call = composeMock.mock.calls[0][0]
    expect(call.slide.headline).toContain(HEADLINE)
    expect(call.slide.headline).toContain('150-plus vendors')
    expect(call.slide.body ?? '').toBe('')
  })
})

/**
 * ENG-2060 (A47 News, prod 12 Nov, Maserati Island slides 3 and 6) — the style's photo runs on under a
 * dark tint (`photoUnderTint`), but the analysis measured a photo box over a solid panel, and the
 * template drew that: a hard photo edge over a flat black block beside painted slides that fade.
 */
describe('composeHtmlFallbackSlide — a photo under a tint is drawn full-bleed with a fade (ENG-2060)', () => {
  const slot = (y: number, height: number, presence = 'required') => ({
    box: { x: 0.054, y, width: 0.85, height }, align: 'left', maxLines: 3, maxWords: 20, minLines: 1, minWords: 1,
    overflow: 'fit', presence, targetLines: 2, verticalAlign: 'top',
  })
  const analysed = { x: 0, y: 0, width: 1, height: 0.688 }
  /** The A47 News content reference as compiled, with the render's pixel reading applied. */
  const a47Layout = (underTint: boolean) => ({
    source: 'reconciled_component_analysis',
    confidence: 0.9,
    mediaBox: analysed,
    backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: 0.688, width: 1, height: 0.312 }, color: '#332a28', opacity: 1, confidence: 0.77, source: 'pixel_measurement' },
    overlayTreatments: [],
    headlineSlot: slot(0.738, 0.06),
    bodySlot: slot(0.824, 0.096, 'optional'),
    warnings: [],
    photoSpots: [underTint
      ? { box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: ['headline', 'body'], scrims: [{ side: 'bottom', extent: 0.453, opacity: 0.86 }], pixelReading: { analysedBox: analysed, runOn: 0, underTint: true } }
      : { box: analysed, overlayRoles: [] }],
  })
  const a47Set = (underTint: boolean) => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'reference_set',
    referenceCount: 2,
    referenceSequence: [
      { position: 1, slideClass: 'cover', layout: a47Layout(underTint) },
      { position: 2, slideClass: 'content', layout: a47Layout(underTint) },
    ],
  })
  const contextFor = (underTint: boolean) => ({ input: { ...context().input, styleProfile: a47Set(underTint) } }) as never
  const photoSlide = {
    position: 3, kind: 'news', headline: '840 residences planned', body: 'The initial master plan also includes seven water villas.',
    resolvedImageUrl: `data:image/png;base64,${Buffer.from('photo').toString('base64')}`,
    asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' },
  } as unknown as CarouselRenderSlide

  it('fills the slide with the photo, drops the panel and fades to dark where the words start', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: contextFor(true), slide: photoSlide })
    const layout = composeMock.mock.calls[0][0].referenceLayout
    expect(layout.mediaBox).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(layout.backgroundTreatment).toBeUndefined()
    expect(layout.overlayTreatments).toHaveLength(1)
    const [fade] = layout.overlayTreatments
    // The scrim carries no colour: the fade takes the measured tint's (the panel the analysis drew).
    expect(fade).toMatchObject({ type: 'linear_fade', direction: 'top_to_bottom', color: '#332a28', opacity: 0.86 })
    const copyTop = composeMock.mock.calls[0][0].safeArea.slots.headline.box.y
    // Starts above the words and is at full strength by the time they start.
    expect(fade.box.y).toBeLessThan(copyTop)
    expect(fade.box.y + fade.box.height).toBe(1)
    expect(fade.box.y + (fade.endPercent / 100) * fade.box.height).toBeCloseTo(copyTop, 2)
  })

  it('ENG-2392 / ENG-2439 — a slide with the brand\'s own product photo asks for it whole; a news photo or a rescue photo do not', async () => {
    const product = {
      ...photoSlide, position: 1, kind: 'cover',
      asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo', brandProduct: { assetId: 'shoe', product: 'black mesh sneaker', why: 'named', use: 'reference' } },
    } as unknown as CarouselRenderSlide
    const photoFit = async (slide: CarouselRenderSlide, picture?: Buffer) => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      await composeHtmlFallbackSlide({ context: contextFor(true), slide, ...(picture ? { picture } : {}) })
      return composeMock.mock.calls[0][0].photoFit
    }
    expect(await photoFit(product)).toEqual({ protect: [], whole: true })
    // The deck layout hands the same saved photo as its picture.
    expect(await photoFit(product, Buffer.from('photo'))).toEqual({ protect: [], whole: true })
    expect(await photoFit({ ...photoSlide, position: 1, kind: 'cover' } as CarouselRenderSlide)).toEqual({ protect: [] })
    // ENG-2439 — every slide, not only the cover.
    expect(await photoFit({ ...product, position: 2, kind: 'news' } as CarouselRenderSlide)).toEqual({ protect: [], whole: true })
    expect(await photoFit(product, Buffer.from('another picture'))).toEqual({ protect: [] })
    expect(await photoFit({ ...product, asset: { ...product.asset, reasonCode: 'web_search_relevant_image' } } as CarouselRenderSlide)).toEqual({ protect: [] })
  })

  it('ENG-2439 — a product slide after the cover whose photo found no room beside its words is drawn with no photo: the words never sit on the product', async () => {
    const product = {
      ...photoSlide, position: 4, kind: 'news',
      asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo', brandProduct: { assetId: 'bottle', product: 'green bottle', why: 'Straw lid', use: 'photo' } },
    } as unknown as CarouselRenderSlide
    const run = async (edits: string[], slide: CarouselRenderSlide = product) => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: { photoFit: { edits, scale: 1, protected: 0 } } })
      const result = await composeHtmlFallbackSlide({ context: contextFor(true), slide })
      return { result, calls: composeMock.mock.calls.map((call) => call[0]) }
    }
    // Shown whole beside its words: kept.
    const whole = await run(['whole_photo_on_eceae6'])
    expect(whole.calls).toHaveLength(1)
    expect(whole.result.photoDropped).toBeUndefined()
    // Cropped under the words (too little free space): composed again with no photo.
    const cropped = await run(['text_safe_crop'])
    expect(cropped.calls[0].background).toBeDefined()
    expect(cropped.calls.at(-1).background).toBeUndefined()
    expect(cropped.result.photoDropped).toBe(true)
    expect(cropped.result.picture).toBeUndefined()
    // ENG-2468 — the cover and the closing card too: with no room beside the words, no photo (never words on the product).
    for (const slide of [{ ...product, position: 1, kind: 'cover' }, { ...product, position: 6, kind: 'close', endCard: true }] as CarouselRenderSlide[]) {
      const edge = await run(['text_safe_crop'], slide)
      expect(edge.calls[0].background).toBeDefined()
      expect(edge.calls.at(-1).background).toBeUndefined()
      expect(edge.result.photoDropped).toBe(true)
      // With room, the product stays whole beside the words.
      const kept = await run(['whole_photo_on_ffffff'], slide)
      expect(kept.calls).toHaveLength(1)
      expect(kept.result.photoDropped).toBeUndefined()
    }
    // Another photo is cropped as before.
    // Review — a picture handed in that is not the saved product photo is drawn as before, never left off.
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: { photoFit: { edits: ['text_safe_crop'], scale: 1, protected: 0 } } })
    const other = await composeHtmlFallbackSlide({ context: contextFor(true), slide: product, picture: Buffer.from('another picture') })
    expect(composeMock.mock.calls).toHaveLength(1)
    expect(other.photoDropped).toBeUndefined()
    expect((await run(['text_safe_crop'], photoSlide)).calls).toHaveLength(1)
  })

  it('ENG-2439 — a size-only compose of a product slide whose first compose left the photo off leaves it off too', async () => {
    const product = {
      ...photoSlide, position: 4, kind: 'news',
      asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo', brandProduct: { assetId: 'bottle', product: 'green bottle', why: 'Straw lid', use: 'photo' } },
    } as unknown as CarouselRenderSlide
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlideAtHeadlineSize({
      context: contextFor(true), slide: product, headlineSizePx: 60,
      sizeOnly: { fromPx: 48, copy: { headline: product.headline, body: product.body } as never, carry: {} },
    })
    // Never drawn with the photo: the plain page has no size-only compose, so the first compose stands.
    for (const call of composeMock.mock.calls) expect(call[0].background).toBeUndefined()
    expect(result).toBeNull()
  })

  it('ENG-2208 — asks for the full-bleed paste\'s gradient over the reference\'s own scrims, and the paste\'s photo crop', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const sign = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 }
    const photoProtect = vi.fn(async () => [sign])
    const result = await composeHtmlFallbackSlide({ context: contextFor(true), slide: photoSlide, photoProtect })
    const call = composeMock.mock.calls[0][0]
    // The scrim's band is its share of the ANALYSED spot's height (0.688 of 1350), as the paste's.
    // Review — it ends where the analysed spot's photo meets the tint (0.688), and holds below it.
    expect(call.underCopyGradient).toEqual({ scrims: [{ side: 'bottom', extent: 0.453, opacity: 0.86, bandPx: Math.round(0.453 * 0.688 * 1350), insetPx: Math.round(0.312 * 1350) }] })
    expect(call.photoFit).toEqual({ protect: [sign] })
    expect(photoProtect).toHaveBeenCalledTimes(1)
    // Read once: a size-only compose of the same slide is handed it.
    expect(result.pictureProtect).toEqual([sign])
    // The fade stays in the layout: the compositor draws it when no gradient reads.
    expect(call.referenceLayout.overlayTreatments).toHaveLength(1)
  })

  it('ENG-2208 — a style with a real panel gets the paste\'s crop, never the under-copy gradient; a late keep-box read crops without it', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    vi.useFakeTimers()
    try {
      const pending = composeHtmlFallbackSlide({ context: contextFor(false), slide: photoSlide, photoProtect: () => new Promise(() => {}) })
      await vi.advanceTimersByTimeAsync(8_000)
      await pending
    } finally {
      vi.useRealTimers()
    }
    const call = composeMock.mock.calls[0][0]
    expect(call.underCopyGradient).toBeUndefined()
    expect(call.photoFit).toEqual({ protect: [] })
  })

  it('ENG-2208 review — a top-60% photo spot: its scrim ends at the spot\'s foot, not the slide\'s, and a top scrim at its top', async () => {
    const spot60 = { x: 0, y: 0, width: 1, height: 0.6 }
    const layout = { ...a47Layout(true), photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: ['headline'], scrims: [{ side: 'bottom', extent: 0.5, opacity: 0.8 }, { side: 'top', extent: 0.2, opacity: 0.4 }], pixelReading: { analysedBox: spot60, runOn: 0, underTint: true } }] }
    expect(underTintReferenceScrims(layout as never, 1350)).toEqual([
      { side: 'bottom', extent: 0.5, opacity: 0.8, bandPx: Math.round(0.5 * 0.6 * 1350), insetPx: Math.round(0.4 * 1350) },
      { side: 'top', extent: 0.2, opacity: 0.4, bandPx: Math.round(0.2 * 0.6 * 1350), insetPx: 0 },
    ])
    // Drawn: full strength from the spot's foot (row 810) to the slide's, ramping in over the band above it.
    const { blendReferenceScrims } = await import('@/lib/content/carousel-photo-full-bleed')
    const layer = new Float32Array(1 * 1350 * 3).fill(255)
    blendReferenceScrims(layer, 1, 1350, underTintReferenceScrims(layout as never, 1350)!.slice(0, 1))
    expect(layer[1349 * 3]).toBeCloseTo(255 * 0.2, 0)
    expect(layer[810 * 3]).toBeCloseTo(255 * 0.2, 0)
    expect(layer[(810 - 410) * 3]).toBeCloseTo(255, 0)
  })

  it('ENG-2208 review — no keep-box read for a picture that is not drawn, nor one the deadline leaves no time for', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const photoProtect = vi.fn(async () => [{ x: 0.1, y: 0.1, width: 0.2, height: 0.1 }])
    await composeHtmlFallbackSlide({ context: contextFor(true), slide: photoSlide, photoProtect, deadlineAt: Date.now() + 3_000 })
    expect(photoProtect).not.toHaveBeenCalled()
    expect(composeMock.mock.calls[0][0].photoFit).toEqual({ protect: [] })
    // A strip of a picture box drops the photo: nothing to crop.
    const strip = { ...a47Layout(false), mediaBox: { x: 0.1, y: 0.9, width: 0.7, height: 0.02 } }
    const profile = { ...a47Set(false), referenceSequence: [{ position: 1, slideClass: 'cover', layout: strip }, { position: 2, slideClass: 'content', layout: strip }] }
    const dropped = await composeHtmlFallbackSlide({ context: { input: { ...context().input, styleProfile: profile } } as never, slide: photoSlide, photoProtect })
    expect(dropped.photoDropped).toBe(true)
    expect(photoProtect).not.toHaveBeenCalled()
  })

  it('ENG-2398 — only the cover is drawn as the plain cover; any other slide is not', async () => {
    const plainCover = async (slide: CarouselRenderSlide) => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      await composeHtmlFallbackSlide({ context: contextFor(true), slide })
      return composeMock.mock.calls[0][0].plainCover
    }
    expect(await plainCover({ ...photoSlide, position: 1, kind: 'cover' } as CarouselRenderSlide)).toBe(true)
    expect(await plainCover({ ...photoSlide, position: 2, kind: 'news' } as CarouselRenderSlide)).toBeUndefined()
  })

  it('says the fade is painted into the background, so the Canva export lays no panel over it (ENG-2064)', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: contextFor(true), slide: photoSlide })
    expect(result.textBackdropPainted).toBe(true)
  })

  it('leaves a style with a real panel as it was', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: contextFor(false), slide: photoSlide })
    const layout = composeMock.mock.calls[0][0].referenceLayout
    expect(layout.mediaBox).toEqual(analysed)
    expect(layout.backgroundTreatment).toMatchObject({ type: 'solid_panel' })
    // ENG-2064 — the panel is painted into the clean background too, so the export adds none of its own.
    expect(result.textBackdropPainted).toBe(true)
  })

  it('a slide whose words take the plain page says its backdrop is painted in (ENG-2064)', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: contextFor(true), slide: { ...photoSlide, resolvedImageUrl: undefined } })
    expect(result.textBackdropPainted).toBe(true)
  })

  it('a background with no panel or fade leaves the export its panel (ENG-2064)', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const bare = { ...a47Layout(false), backgroundTreatment: undefined, overlayTreatments: [] }
    const profile = { ...a47Set(false), referenceSequence: [{ position: 1, slideClass: 'cover', layout: bare }, { position: 2, slideClass: 'content', layout: bare }] }
    const result = await composeHtmlFallbackSlide({ context: { input: { ...context().input, styleProfile: profile } } as never, slide: photoSlide })
    expect(result.textBackdropPainted).toBeUndefined()
  })

  it('a slide with no picture still takes the page', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: contextFor(true), slide: { ...photoSlide, resolvedImageUrl: undefined } })
    const call = composeMock.mock.calls[0][0]
    expect(call.background).toBeUndefined()
    expect(call.referenceLayout.mediaBox).toBeUndefined()
  })

  it('draws from the reference the slide was painted from, not one re-picked by slide class', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const profile = a47Set(false)
    profile.referenceSequence[0].layout = { ...profile.referenceSequence[0].layout, headlineSlot: slot(0.6, 0.1) }
    // A content slide routes to the content reference (headline at 0.738) unless its paint used the cover's.
    await composeHtmlFallbackSlide({ context: { input: { ...context().input, styleProfile: profile } } as never, slide: { ...photoSlide, routedReferencePosition: 1 } })
    expect(composeMock.mock.calls[0][0].headlineSlot.box.y).toBeCloseTo(0.6, 3)
  })
})

describe('underTintFallbackLayout (ENG-2060)', () => {
  const spot = (side: 'top' | 'bottom', analysedBox: { x: number; y: number; width: number; height: number }) => ({
    box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: [],
    scrims: [{ side, extent: 0.5, opacity: 0.8, color: 'not-a-colour' }],
    pixelReading: { analysedBox, runOn: 0, underTint: true },
  })
  const layout = (photoSpots: unknown[]) => ({ source: 'reconciled_component_analysis', confidence: 1, warnings: [], overlayTreatments: [], photoSpots }) as never

  it('mirrors for a photo at the foot with the tint at the top', () => {
    const out = underTintFallbackLayout(layout([spot('top', { x: 0, y: 0.4, width: 1, height: 0.6 })]), [{ x: 0.05, y: 0.08, width: 0.9, height: 0.12 }])!
    const [fade] = out.overlayTreatments!
    expect(fade).toMatchObject({ direction: 'bottom_to_top', color: '#000000', opacity: 0.8 })
    expect(fade.box).toMatchObject({ y: 0, height: 0.65 })
    // Full strength from the bottom of the words up.
    expect(fade.box!.height - (fade.endPercent! / 100) * fade.box!.height).toBeCloseTo(0.2, 2)
  })

  it('a headline straddling the middle that sits on the tint is the copy the fade reaches full strength at', () => {
    // Tint starts at 0.45; the headline spans 0.40–0.55 (centre above 0.5 would have dropped it).
    const out = underTintFallbackLayout(layout([spot('bottom', { x: 0, y: 0, width: 1, height: 0.45 })]), [
      { x: 0.05, y: 0.4, width: 0.9, height: 0.15 },
      { x: 0.05, y: 0.7, width: 0.9, height: 0.1 },
    ])!
    const [fade] = out.overlayTreatments!
    expect(fade.box!.y + (fade.endPercent! / 100) * fade.box!.height).toBeCloseTo(0.4, 2)
  })

  it('is null without an under-tint reading or with several spots', () => {
    expect(underTintFallbackLayout(undefined, [])).toBeNull()
    expect(underTintFallbackLayout(layout([{ box: { x: 0, y: 0, width: 1, height: 0.6 }, overlayRoles: [] }]), [])).toBeNull()
    const s = spot('bottom', { x: 0, y: 0, width: 1, height: 0.6 })
    expect(underTintFallbackLayout(layout([s, s]), [])).toBeNull()
  })
})

/**
 * ENG-2133 (A47 News, prod: 91 of 546 painted-deck slides in a week were template slides, several with
 * much smaller words than their painted siblings) — the template shrank an overflowing headline to 0.7×,
 * and its copy-fit took it down to the readable minimum (an 88 px headline at ~32 px). A painted deck's
 * template slide now takes more lines where there is room, then sets its words at most 15% smaller, then
 * shortens them at a word boundary.
 */
describe('composeHtmlFallbackSlide — a painted deck\'s template keeps its type size (ENG-2133)', () => {
  const HEADLINE = 'Dubai Fitness Challenge begins its tenth edition on Saturday with free events across the whole city'
  const BODY = 'Organisers expect more than two million people to join the month of runs and rides.'
  const headlineSlot = (y: number, height: number, verticalAlign = 'top', maxWords = 24) => ({
    box: { x: 0.08, y, width: 0.84, height }, align: 'left', maxLines: 2, maxWords, minLines: 1, minWords: 1, overflow: 'fit',
    presence: 'required', targetLines: 2, verticalAlign,
    typography: { family: 'sans', sizePx: 64, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 },
  })
  const bodySlot = (y: number) => ({
    box: { x: 0.08, y, width: 0.84, height: 0.1 }, align: 'left', maxLines: 3, maxWords: 30, minLines: 0, minWords: 0, overflow: 'fit',
    presence: 'optional', targetLines: 2, verticalAlign: 'top',
    typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
  })
  const set = (headline: Record<string, unknown>, body: Record<string, unknown>) => {
    const layout = {
      source: 'reconciled_component_analysis', confidence: 0.95,
      mediaBox: { x: 0, y: 0, width: 1, height: 0.5 },
      headlineSlot: headline, bodySlot: body, warnings: [], overlayTreatments: [],
    }
    return {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'reference_set',
      referenceCount: 2,
      referenceSequence: [{ position: 1, slideClass: 'cover', layout }, { position: 2, slideClass: 'content', layout }],
    }
  }
  const ctx = (profile: unknown) => ({ input: { ...context().input, styleProfile: profile } }) as never
  async function photoSlide(headline = HEADLINE): Promise<CarouselRenderSlide> {
    const sharp = (await import('sharp')).default
    const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#2b4a6f' } }).png().toBuffer()
    return {
      position: 2, kind: 'news', headline, body: BODY,
      resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}`,
      asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
    } as unknown as CarouselRenderSlide
  }
  async function drawn() {
    const { layoutSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
    const call = composeMock.mock.calls[0][0]
    const laidOut = await layoutSatoriSlideText(call)
    const headlineItems = laidOut.items.filter((item) => item.fontSize === laidOut.metrics.headline?.fontSizePx)
    return { call, metrics: laidOut.metrics, headlineWords: headlineItems.map((item) => item.text).join(' ').split(/\s+/).filter(Boolean) }
  }

  it('a top-aligned headline takes more lines down to the body, at its own size, and never reaches the body', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: { headline: { fontSizePx: 64 }, body: { fontSizePx: 30 } } })
    const result = await composeHtmlFallbackSlide({ context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide: await photoSlide(), keepBody: true })
    const { call, metrics, headlineWords } = await drawn()
    const grown = call.safeArea.slots.headline
    expect(grown.box.height).toBeGreaterThan(0.1)
    expect(grown.box.y + grown.box.height).toBeLessThan(call.safeArea.slots.body.box.y)
    expect(grown.budget.maxLines).toBeGreaterThan(2)
    // The whole headline, at the slot's own size: reflowed, not shrunk.
    expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 64 })
    expect(headlineWords).toEqual(HEADLINE.split(/\s+/))
    expect(result.copyFitFallback).toBeUndefined()
    // The sizes drawn go back to the renderer, for the slide's record.
    expect(result.metrics?.headline?.fontSizePx).toBe(64)
  })

  it('without the painted deck (no keepBody) the template is as it was: the headline box keeps its two lines', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide: await photoSlide() })
    const { call, metrics } = await drawn()
    expect(call.safeArea.slots.headline.budget.maxLines).toBe(2)
    expect(metrics.headline!.fontSizePx).toBeLessThan(0.85 * 64)
  })

  // Reviews of #2745 — the rescue slide emptied a body its layout requires, then drew it clipped with no flag.
  describe('a body with no whole clause that fits its box (ENG-2353)', () => {
    const body = 'Ronaldo remains an Al Nassr player.'
    const tiny = (presence: string, width: number) => ({ ...bodySlot(0.84), presence, box: { x: 0.08, y: 0.84, width, height: 0.03 }, maxLines: 1 })
    async function rescued(presence: string, width: number, headline = 'Ronaldo stays', keepBody = true) {
      const { layoutSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
      composeMock.mockReset()
      composeMock.mockImplementation(async (params) => ({ composite: png, background: bg, metrics: (await layoutSatoriSlideText(params)).metrics }))
      const result = await composeHtmlFallbackSlide({
        context: ctx(set(headlineSlot(0.56, 0.1), tiny(presence, width))),
        slide: { ...(await photoSlide(headline)), body },
        keepBody,
      })
      return { result, ...(await drawn()) }
    }

    it('an optional one is left out; a required one is cut as before, and both are flagged', async () => {
      expect((await rescued('optional', 0.12)).call.slide.body).toBe('')
      const required = await rescued('required', 0.12)
      expect(required.call.slide.body).toBe('Ronaldo.')
      expect(required.result.copyFitFallback).toEqual({ body: 'shortened' })
    })

    it('a required one that not even one word of fits is drawn clipped, and flagged', async () => {
      const { result, call, metrics } = await rescued('required', 0.02)
      expect(call.slide.body).toBe(body)
      expect(metrics.body?.truncated).toBe(true)
      expect(result.copyFitFallback).toEqual({ body: 'shortened' })
    })

    it('that clipped body never costs the headline its own fit, and is flagged beside it', async () => {
      const long = `${HEADLINE} as organisers add night runs, cycling lanes and yoga sessions on the beach every weekend this year`
      const { result, call, metrics } = await rescued('required', 0.02, long, false)
      expect(call.slide.body).toBe(body)
      expect(metrics.headline?.truncated).toBe(false)
      expect(result.copyFitFallback).toMatchObject({ headline: expect.any(String), body: 'shortened' })
    })
  })

  it('a bottom-aligned headline grows up, never past the safe area\'s top', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: ctx(set(headlineSlot(0.62, 0.1, 'bottom'), bodySlot(0.76))), slide: await photoSlide(), keepBody: true })
    const { call, metrics } = await drawn()
    const grown = call.safeArea.slots.headline.box
    // The bottom stays where the style sets it; the top moves up into the free space.
    expect(grown.y + grown.height).toBeCloseTo(call.safeArea.slots.headline.requestedBox.y + call.safeArea.slots.headline.requestedBox.height, 2)
    expect(grown.y).toBeLessThan(0.62)
    expect(grown.y).toBeGreaterThanOrEqual(call.safeArea.safeArea.y)
    expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 64 })
  })

  it('a headline too long for the free space even 15% smaller is cut at a word, never set below 85%', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const long = `${HEADLINE} as organisers add night runs, cycling lanes and yoga sessions on the beach every weekend this year`
    const result = await composeHtmlFallbackSlide({ context: ctx(set(headlineSlot(0.56, 0.1, 'top', 60), bodySlot(0.78))), slide: await photoSlide(long), keepBody: true })
    const { call, metrics, headlineWords } = await drawn()
    expect(call.fitFloorPx.headline).toBe(Math.round(0.85 * 64))
    expect(metrics.headline!.truncated).toBe(false)
    expect(metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(Math.round(0.85 * 64))
    expect(result.copyFitFallback?.headline).toBe('shortened')
    // A prefix of the slide's own words, cut at a word: no "…".
    expect(long.split(/\s+/).slice(0, headlineWords.length)).toEqual(headlineWords)
    expect(headlineWords.length).toBeLessThan(long.split(/\s+/).length)
    for (const word of headlineWords) expect(word).not.toMatch(/…$/u)
  })

  it('a word wider than the box at 85% is still set smaller to the readable minimum, never clipped', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const narrow = { ...headlineSlot(0.56, 0.1), box: { x: 0.08, y: 0.56, width: 0.32, height: 0.1 } }
    const result = await composeHtmlFallbackSlide({ context: ctx(set(narrow, bodySlot(0.84))), slide: await photoSlide('Extraordinarily'), keepBody: true })
    const { metrics, headlineWords } = await drawn()
    expect(metrics.headline!.truncated).toBe(false)
    expect(metrics.headline!.fontSizePx).toBeLessThan(Math.round(0.85 * 64))
    expect(headlineWords.join(' ').toLowerCase()).toBe('extraordinarily')
    expect(result.copyFitFallback?.headline).toBe('smaller_type')
  })

  it('review — the operator\'s own words never take the kept size: a headline that fit before is drawn as before', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    const exact = { input: { ...context().input, styleProfile: set(headlineSlot(0.56, 0.1, 'top', 40), bodySlot(0.84)) }, copyMeaning: { version: 1, language: 'en', exactCopy: true, operatorCopy: true, totalSlides: 2 } } as never
    const result = await composeHtmlFallbackSlide({ context: exact, slide: await photoSlide(), keepBody: true })
    const { call, metrics, headlineWords } = await drawn()
    expect(call.fitFloorPx).toBeUndefined()
    expect(result.copyFitFallback).toBeUndefined()
    expect(metrics.headline!.truncated).toBe(false)
    expect(headlineWords).toEqual(HEADLINE.split(/\s+/))
  })

  it('headlineSizePx sets the headline at its painted siblings\' size (reflow and the 85% floor follow it); the body keeps its own', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
    await composeHtmlFallbackSlide({ context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide: await photoSlide('Dubai Fitness Challenge returns'), keepBody: true, headlineSizePx: 86 })
    const { call, metrics } = await drawn()
    expect(call.headlineSlot.typography.sizePx).toBe(86)
    expect(call.bodySlot.typography.sizePx).toBe(30)
    expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 86 })
    expect(metrics.body!.fontSizePx).toBe(30)
  })

  describe('composeHtmlFallbackSlideAtHeadlineSize (ENG-2133 review): size only, never new words', () => {
    const SHORT = 'Dubai Fitness Challenge returns'
    const sizeOnly = (headline: string, fromPx: number) => ({ fromPx, bodyFontPx: 30, copy: { headline, body: BODY }, carry: { copyShortening: ['copy_did_not_fit' as const] } })

    it('draws the first compose\'s words at the wanted size, with no rewrite, and carries its copy-fit record', async () => {
      composeMock.mockReset()
      rewriteMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide: await photoSlide(SHORT), headlineSizePx: 86,
        deadlineAt: Date.now() + 120_000, sizeOnly: sizeOnly(SHORT, 50),
      })
      expect(result).not.toBeNull()
      expect(rewriteMock).not.toHaveBeenCalled()
      const { call, metrics, headlineWords } = await drawn()
      expect(call.fitFloorPx).toEqual({ headline: 86, body: 30 })
      expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 86 })
      expect(metrics.body!.fontSizePx).toBe(30)
      expect(headlineWords).toEqual(SHORT.split(/\s+/))
      expect(result).toMatchObject({ composedCopy: { headline: SHORT, body: BODY }, copyShortening: ['copy_did_not_fit'] })
      expect(result!.copyFitFallback).toBeUndefined()
    })

    it('steps the size down toward the size drawn before; none above it fits whole → null, nothing composed', async () => {
      composeMock.mockReset()
      rewriteMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const narrow = { ...headlineSlot(0.56, 0.1), box: { x: 0.08, y: 0.56, width: 0.32, height: 0.1 } }
      // "Extraordinarily" needs much smaller type than 60 px in this box: no size from 86 down to 60 fits it whole.
      const none = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(narrow, bodySlot(0.84))), slide: await photoSlide('Extraordinarily'), headlineSizePx: 86, sizeOnly: sizeOnly('Extraordinarily', 60),
      })
      expect(none).toBeNull()
      expect(composeMock).not.toHaveBeenCalled()
      expect(rewriteMock).not.toHaveBeenCalled()
    })

    it('ENG-2207 — a long centred headline takes more lines instead of failing, stays off the photo\'s own area, and the body moves, never smaller', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1, 'center'), bodySlot(0.84))), slide: await photoSlide(HEADLINE), headlineSizePx: 86,
        sizeOnly: sizeOnly(HEADLINE, 50),
      })
      expect(result).not.toBeNull()
      const { call, metrics, headlineWords } = await drawn()
      // 86 and 79 px need more room than the slide has off the photo; 73 px is the largest that fits.
      expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 73 })
      expect(metrics.headline!.lines).toBeGreaterThan(2)
      expect(headlineWords).toEqual(HEADLINE.split(/\s+/))
      // Grown around its centre, never into the photo's own area (its media box ends at 0.5): the body under it
      // moved down for the rest, at its first size, and no drawn line lies on another.
      const grown = call.safeArea.slots.headline.box
      expect(grown.y).toBeGreaterThanOrEqual(0.5)
      expect(grown.y + grown.height).toBeGreaterThan(0.66)
      expect(call.safeArea.slots.body.box.y).toBeGreaterThan(0.84)
      expect(grown.y + grown.height).toBeLessThan(call.safeArea.slots.body.box.y)
      expect(metrics.body!.fontSizePx).toBe(30)
      expect(metrics.textOverlap).toBeFalsy()
      expect(metrics.safeArea!.violations.map((violation) => violation.code)).not.toContain('text_overlaps_text')
      // The text-only measure that counted those lines is the layout's own fit.
      const { measureSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
      expect(measureSatoriSlideText(call)).toEqual({ headline: metrics.headline, body: metrics.body })
      composeMock.mockClear()
      const above = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1, 'center'), bodySlot(0.84))), slide: await photoSlide(HEADLINE), headlineSizePx: 79,
        sizeOnly: sizeOnly(HEADLINE, 73),
      })
      expect(above).toBeNull()
    })

    it('ENG-2207 review — a headline the style sets over the photo (text on it, under a fade) may grow over more of it; one beside it may not', async () => {
      const over = (mediaBox: { x: number; y: number; width: number; height: number }) => {
        const profile = set(headlineSlot(0.7, 0.1, 'center'), bodySlot(0.86)) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
        for (const entry of profile.referenceSequence) entry.layout = { ...entry.layout, mediaBox }
        return profile
      }
      const grownTop = async (mediaBox: { x: number; y: number; width: number; height: number }) => {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        const result = await composeHtmlFallbackSlideAtHeadlineSize({ context: ctx(over(mediaBox)), slide: await photoSlide(HEADLINE), headlineSizePx: 86, sizeOnly: sizeOnly(HEADLINE, 50) })
        return result ? { box: composeMock.mock.calls[0][0].safeArea.slots.headline.box, sizePx: (await drawn()).metrics.headline!.fontSizePx } : null
      }
      // A 60% photo across the lower slide, the headline on its lower part: it grows up over the photo, at 86 px.
      const overlay = (await grownTop({ x: 0, y: 0.4, width: 1, height: 0.6 }))!
      expect(overlay.sizePx).toBe(86)
      expect(overlay.box.y).toBeLessThan(0.7)
      // The same slots with the photo above the headline (a panel under it): never into the photo.
      const panel = await grownTop({ x: 0, y: 0, width: 1, height: 0.6 })
      // ... so it fits only at 67 px, its top a gap under the photo's foot (0.6 + 0.015).
      expect(panel!.sizePx).toBe(67)
      expect(panel!.box.y).toBeCloseTo(0.615, 6)
    })

    it('ENG-2207 review — a crossing is keyed by what is crossed and how far: new or deeper is refused, the first compose\'s own is kept', async () => {
      const { drawnCrossings, crossesFurther } = await import('@/lib/content/render-html-carousel')
      const canvas = { width: 1080, height: 1350 }
      const metrics = (headlineY: number, ink: Array<{ slot: 'headline' | 'body'; top: number; bottom: number }> = []) => ({
        placements: [{ slot: 'headline' as const, box: { x: 0.1, y: headlineY, width: 0.8, height: 0.1 } }],
        textBlocks: ink.map((block) => ({ ...block, left: 100, right: 900 })),
        safeArea: {
          safeArea: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
          protectedRegions: [
            { id: 'media', kind: 'media', box: { x: 0, y: 0.5, width: 1, height: 0.5 }, source: 'reference_layout', confidence: 1 },
            { id: 'screenshot_1', kind: 'media', box: { x: 0, y: 0.7, width: 1, height: 0.3 }, source: 'reference_layout', confidence: 1 },
          ],
        },
      }) as never
      // Over the photo only, then over the photo AND the screenshot: two regions of one kind, two crossings.
      const first = drawnCrossings(metrics(0.45), canvas)
      expect([...first.keys()]).toEqual(['headline:covers:media:media'])
      const into = drawnCrossings(metrics(0.65), canvas)
      expect([...into.keys()].sort()).toEqual(['headline:covers:media:media', 'headline:covers:media:screenshot_1'])
      expect(crossesFurther(first, into)).toBe(true)
      // The photo crossed no further: kept; deeper into it: refused.
      expect(crossesFurther(first, drawnCrossings(metrics(0.45), canvas))).toBe(false)
      expect(crossesFurther(first, drawnCrossings(metrics(0.55), canvas))).toBe(true)
      // A headline over the body's ink the first compose already drew is kept while no worse; a new one never.
      const overlapping = drawnCrossings(metrics(0.45, [{ slot: 'headline', top: 600, bottom: 700 }, { slot: 'body', top: 690, bottom: 760 }]), canvas)
      expect(crossesFurther(overlapping, overlapping)).toBe(false)
      expect(crossesFurther(overlapping, drawnCrossings(metrics(0.45, [{ slot: 'headline', top: 600, bottom: 740 }, { slot: 'body', top: 690, bottom: 760 }]), canvas))).toBe(true)
      expect(crossesFurther(first, overlapping)).toBe(true)
    })

    describe('staging 2a2d75ea slide 2 — a text panel over the photo: the headline never runs onto the body', () => {
      // A solid panel on the top 45%, the photo in its own area below; a centred headline box two lines tall
      // whose style allows four, the body line right under it.
      const PANEL_HEADLINE = 'THE BLUE LINE IS PLANNED TO CONNECT WITH TWO EXISTING METRO LINES'
      const PANEL_BODY = 'Those are the Red and Green lines.'
      const panelSet = () => {
        const headline = { ...headlineSlot(0.13, 0.13, 'center'), align: 'center', maxLines: 4 }
        const body = { ...bodySlot(0.275), box: { x: 0.08, y: 0.275, width: 0.84, height: 0.06 }, align: 'center' }
        const profile = set(headline, body) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
        for (const entry of profile.referenceSequence) entry.layout = { ...entry.layout, mediaBox: { x: 0, y: 0.45, width: 1, height: 0.55 } }
        return profile
      }
      const panelSlide = async () => ({ ...(await photoSlide(PANEL_HEADLINE)), body: PANEL_BODY }) as CarouselRenderSlide
      /** The drawn headline's and body's ink (px), off the layout's own blocks by slot: both must be there. */
      const extents = async (call: Parameters<typeof import('@/lib/content/carousel-satori-compositor').layoutSatoriSlideText>[0]) => {
        const { layoutSatoriSlideText } = await import('@/lib/content/carousel-satori-compositor')
        const laid = await layoutSatoriSlideText(call)
        const block = (slot: string) => {
          const found = (laid.metrics.textBlocks ?? []).find((candidate) => candidate.slot === slot)
          expect(found, `${slot} ink`).toBeDefined()
          return found!
        }
        return { laid, headline: block('headline'), body: block('body') }
      }
      /** A size-only compose that tries only `sizePx` (the next step down is the size drawn before). */
      const onlyAt = async (sizePx: number) => composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(panelSet()), slide: await panelSlide(), headlineSizePx: sizePx,
        sizeOnly: { fromPx: Math.round(sizePx * 0.92), bodyFontPx: 30, copy: { headline: PANEL_HEADLINE, body: PANEL_BODY }, carry: {} },
      })

      it('a size-only compose ships no overlap: room is made in the panel (the body moved, never smaller), at the largest size that fits', async () => {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        const result = await composeHtmlFallbackSlideAtHeadlineSize({
          context: ctx(panelSet()), slide: await panelSlide(), headlineSizePx: 86,
          sizeOnly: { fromPx: 40, bodyFontPx: 30, copy: { headline: PANEL_HEADLINE, body: PANEL_BODY }, carry: {} },
        })
        // 86 and 79 px do not fit in the panel; 73 px does, on four lines, the body moved down for it.
        expect(result).not.toBeNull()
        const { laid, headline, body } = await extents(composeMock.mock.calls[0][0])
        expect(laid.metrics.headline).toMatchObject({ fontSizePx: 73, lines: 4, truncated: false })
        expect(laid.metrics.body!.fontSizePx).toBe(30)
        expect(composeMock.mock.calls[0][0].safeArea.slots.body.box.y).toBeGreaterThan(0.275)
        // Drawn lines apart, both inside the panel (above the photo at 0.45 of 1350 px).
        expect(headline.bottom).toBeLessThanOrEqual(body.top)
        expect(body.bottom).toBeLessThanOrEqual(0.45 * 1350)
        expect(laid.metrics.textOverlap).toBeFalsy()
        expect(laid.metrics.safeArea!.violations.map((violation) => violation.code)).not.toContain('text_overlaps_text')
        expect(laid.metrics.safeArea!.violations.map((violation) => violation.code)).not.toContain('text_overlaps_protected_region')
        // The step above it does not fit: 73 px is the largest.
        composeMock.mockClear()
        expect(await onlyAt(79)).toBeNull()
        expect(await onlyAt(73)).not.toBeNull()
      })

      it('the first compose (not size-only) on that geometry draws no overlap either', async () => {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        await composeHtmlFallbackSlide({ context: ctx(panelSet()), slide: await panelSlide(), keepBody: true })
        const { laid, headline, body } = await extents(composeMock.mock.calls[0][0])
        expect(laid.metrics.textOverlap).toBeFalsy()
        expect(headline.bottom).toBeLessThanOrEqual(body.top)
      })
    })

    it('ENG-2207 — the body is held at exactly its first size: never re-fitted from its slot\'s larger size, never smaller', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      // The first compose drew the body at 26 px in a 30 px slot: every size used to land it at 30 px and fail.
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide: await photoSlide(SHORT), headlineSizePx: 86,
        sizeOnly: { ...sizeOnly(SHORT, 50), bodyFontPx: 26 },
      })
      expect(result).not.toBeNull()
      const { call, metrics } = await drawn()
      expect(call.bodySlot.typography.sizePx).toBe(26)
      expect(metrics.body!.fontSizePx).toBe(26)
      expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 86 })
    })

    it('ENG-2208 — the body is raised toward its painted siblings\' size with the headline held, never smaller, never onto anything', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.7))), slide: await photoSlide(SHORT), headlineSizePx: 50,
        sizeOnly: { ...sizeOnly(SHORT, 50), bodySizePx: 38 },
      })
      expect(result).not.toBeNull()
      const { metrics } = await drawn()
      expect(metrics.headline).toMatchObject({ truncated: false, fontSizePx: 50 })
      expect(metrics.body!.fontSizePx).toBe(38)
      expect(metrics.body!.truncated).toBe(false)
      expect(metrics.textOverlap).toBeUndefined()
    })

    it('ENG-2208 (staging e0590ed1 slide 5) — a centred narrow column over a full-bleed photo: the body gets the lines it needs at 24 px', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const column = { x: 0.37, width: 0.26 }
      const headline = { ...headlineSlot(0.26, 0.08), box: { ...column, y: 0.26, height: 0.08 }, align: 'center', typography: { family: 'sans', sizePx: 50, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 } }
      // A one-line body box with no type of its own (the compositor's defaults): the first compose set it at 13 px.
      const body = { box: { ...column, y: 0.355, height: 0.03 }, align: 'center', maxLines: 1, maxWords: 12, minLines: 0, minWords: 0, overflow: 'fit', presence: 'optional', targetLines: 1, verticalAlign: 'top' }
      const layout = { source: 'reconciled_component_analysis', confidence: 0.95, mediaBox: { x: 0, y: 0, width: 1, height: 1 }, headlineSlot: headline, bodySlot: body, warnings: [], overlayTreatments: [] }
      const profile = { ...DEFAULT_CAROUSEL_STYLE_PROFILE, referenceKind: 'reference_set', referenceCount: 2, referenceSequence: [{ position: 1, slideClass: 'cover', layout }, { position: 2, slideClass: 'content', layout }] }
      const BODY_COPY = 'Portugal\u2019s longest international.'
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(profile), slide: await photoSlide('Ronaldo record'), headlineSizePx: 50,
        sizeOnly: { fromPx: 50, bodyFontPx: 13, bodySizePx: 24, copy: { headline: 'Ronaldo record', body: BODY_COPY }, carry: {} },
      })
      expect(result).not.toBeNull()
      const { call, metrics } = await drawn()
      expect(metrics.body).toMatchObject({ fontSizePx: 24, truncated: false })
      expect(metrics.body!.lines).toBeGreaterThanOrEqual(2)
      expect(metrics.headline!.fontSizePx).toBe(50)
      expect(metrics.textOverlap).toBeUndefined()
      expect(metrics.safeArea?.status).toBe('pass')
      // Never wider: the column keeps its width; it grew down, clear of the headline.
      expect(call.safeArea.slots.body.box.width).toBeCloseTo(0.26, 3)
      expect(call.safeArea.slots.body.box.y).toBeGreaterThanOrEqual(call.safeArea.slots.headline.box.y + call.safeArea.slots.headline.box.height)
    })

    it('ENG-2208 — a body in a panel beside the photo grows in its panel, never onto the photo', async () => {
      const { bodyRoomForLines } = await import('@/lib/content/render-html-carousel')
      const photoRegion = { id: 'media', kind: 'media', box: { x: 0, y: 0.6, width: 1, height: 0.4 } }
      const slots = {
        archetype: { headingSizePx: 50, headingLineHeight: 1.05, bodyWeight: 400 },
        headline: { presence: 'required', box: { x: 0.08, y: 0.3, width: 0.84, height: 0.08 }, maxLines: 2 },
        body: { presence: 'optional', box: { x: 0.08, y: 0.4, width: 0.84, height: 0.05 }, maxLines: 1, maxCharacters: 40, typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 } },
        safeArea: {
          safeArea: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 }, headerZone: null, protectedRegions: [photoRegion],
          slots: {
            headline: { presence: 'required', box: { x: 0.08, y: 0.3, width: 0.84, height: 0.08 }, budget: { maxLines: 2 } },
            body: { presence: 'optional', box: { x: 0.08, y: 0.4, width: 0.84, height: 0.05 }, budget: { maxLines: 1, maxCharacters: 40 } },
            eyebrow: { presence: 'forbidden', box: { x: 0, y: 0, width: 0, height: 0 } },
          },
        },
      } as never
      const slide = { headline: 'Two words', body: 'A body' }
      // Six lines at 30 px fit between the box and the photo; eight would run onto it or into the headline: none.
      const six = bodyRoomForLines(slots, slide, 1350, { bodyLines: 6 }) as unknown as { safeArea: { slots: { body: { box: { y: number; height: number }; budget: { maxLines: number } } } } }
      expect(six.safeArea.slots.body.box.y + six.safeArea.slots.body.box.height).toBeLessThanOrEqual(0.6)
      expect(six.safeArea.slots.body.budget.maxLines).toBe(6)
      expect(bodyRoomForLines(slots, slide, 1350, { bodyLines: 8 })).toBeNull()
      // Over a photo the style already sets the body on, the photo's area is no obstacle.
      expect(bodyRoomForLines(slots, slide, 1350, { bodyLines: 8 }, { coverPhoto: true })).not.toBeNull()
    })

    it('ENG-2208 review — a headline match on a slide whose body the first compose cut ships as before: the body cut the same, its box and budget untouched', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const LONG = 'Organisers expect more than two million people to join the month of runs, rides and classes across the city this year with new events'
      const oneLine = { ...bodySlot(0.84), maxLines: 1 }
      const first = { headline: { lines: 1, fontSizePx: 50, fitScale: 1, truncated: false }, body: { lines: 1, fontSizePx: 30, fitScale: 1, truncated: true } }
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), oneLine)), slide: await photoSlide(SHORT), headlineSizePx: 86,
        sizeOnly: { fromPx: 50, bodyFontPx: 30, copy: { headline: SHORT, body: LONG }, carry: {}, firstMetrics: first as never },
      })
      expect(result).not.toBeNull()
      const { call, metrics } = await drawn()
      expect(metrics.headline).toMatchObject({ fontSizePx: 86, truncated: false })
      expect(metrics.body).toMatchObject({ lines: 1, fontSizePx: 30, truncated: true })
      expect(call.safeArea.slots.body.budget.maxLines).toBe(1)
      expect(call.safeArea.slots.body.box).toEqual(expect.objectContaining({ y: 0.84, height: 0.1 }))
    })

    it('ENG-2208 review — three lines within the budget but taller than a box drawn for 13 px: room is made, the body never spills', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      // A three-line budget in a box 13 px lines fill (three lines at 13 px: about 0.035 of the slide).
      const tight = { ...bodySlot(0.7), maxLines: 3, box: { x: 0.08, y: 0.7, width: 0.84, height: 0.035 } }
      const LONG = 'Organisers expect more than two million people to join the month of runs, rides and classes across the city this year with new events'
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), tight)), slide: await photoSlide(SHORT), headlineSizePx: 50,
        sizeOnly: { fromPx: 50, bodyFontPx: 13, bodySizePx: 24, copy: { headline: SHORT, body: LONG }, carry: {} },
      })
      expect(result).not.toBeNull()
      const { call, metrics } = await drawn()
      expect(metrics.body!.fontSizePx).toBe(24)
      const box = call.safeArea.slots.body.box
      const block = metrics.textBlocks!.find((entry) => entry.slot === 'body')!
      // The drawn lines stay inside the box made for them.
      expect(block.bottom).toBeLessThanOrEqual(Math.ceil((box.y + box.height) * 1350) + 1)
      expect(box.height).toBeGreaterThan(0.035)
    })

    it('ENG-2208 review — room follows the body\'s alignment (bottom-aligned grows up first), and a logo across its foot closes that side', async () => {
      const { bodyRoomForLines } = await import('@/lib/content/render-html-carousel')
      const slotsWith = (verticalAlign: string, regions: unknown[]) => ({
        archetype: { headingSizePx: 50, headingLineHeight: 1.05, bodyWeight: 400 },
        headline: { presence: 'required', box: { x: 0.08, y: 0.1, width: 0.84, height: 0.1 }, maxLines: 2 },
        body: { presence: 'optional', verticalAlign, box: { x: 0.08, y: 0.5, width: 0.84, height: 0.05 }, maxLines: 1, maxCharacters: 40, typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 } },
        safeArea: {
          safeArea: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 }, headerZone: null, protectedRegions: regions,
          slots: {
            headline: { presence: 'required', box: { x: 0.08, y: 0.1, width: 0.84, height: 0.1 }, budget: { maxLines: 2 } },
            body: { presence: 'optional', box: { x: 0.08, y: 0.5, width: 0.84, height: 0.05 }, budget: { maxLines: 1, maxCharacters: 40 } },
            eyebrow: { presence: 'forbidden', box: { x: 0, y: 0, width: 0, height: 0 } },
          },
        },
      }) as never
      const slide = { headline: 'Two words', body: 'A body' }
      const boxOf = (grown: unknown) => (grown as { safeArea: { slots: { body: { box: { y: number; height: number } } } } }).safeArea.slots.body.box
      const bottom = boxOf(bodyRoomForLines(slotsWith('bottom', []), slide, 1350, { bodyLines: 3 }))
      expect(bottom.y).toBeLessThan(0.5)
      expect(bottom.y + bottom.height).toBeCloseTo(0.55, 6)
      const top = boxOf(bodyRoomForLines(slotsWith('top', []), slide, 1350, { bodyLines: 3 }))
      expect(top.y).toBeCloseTo(0.5, 6)
      // A logo straddling the box's foot: the body may not grow down through it, so a top-aligned one grows up.
      const logo = { id: 'logo', kind: 'logo', box: { x: 0.7, y: 0.53, width: 0.2, height: 0.06 } }
      const blocked = boxOf(bodyRoomForLines(slotsWith('top', [logo]), slide, 1350, { bodyLines: 3 }))
      expect(blocked.y).toBeLessThan(0.5)
      expect(blocked.y + blocked.height).toBeLessThanOrEqual(0.55 + 1e-9)
    })

    it('ENG-2208 review — a body cut at the wanted size is no fit: the halfway size that holds its words ships', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      // Four lines at 40 px in this box (three allowed: cut), three at 34 px.
      const LONG = 'Organisers expect more than two million people to join the month of runs, rides and classes across the city this year with new events'
      const result = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.7))), slide: await photoSlide(SHORT), headlineSizePx: 50,
        sizeOnly: { fromPx: 50, bodyFontPx: 28, bodySizePx: 40, copy: { headline: SHORT, body: LONG }, carry: {} },
      })
      expect(result).not.toBeNull()
      const { metrics } = await drawn()
      expect(metrics.body).toMatchObject({ fontSizePx: 34, truncated: false })
      expect(metrics.headline!.fontSizePx).toBe(50)
    })

    it('ENG-2208 — a body at the safe area\'s foot that would run out of it at the wanted size takes the halfway size; no raise asked composes nothing', async () => {
      composeMock.mockReset()
      composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
      const slots = set(headlineSlot(0.56, 0.1), bodySlot(0.84))
      // The first compose again (headline and body at their first sizes) is never tried.
      expect(await composeHtmlFallbackSlideAtHeadlineSize({ context: ctx(slots), slide: await photoSlide(SHORT), headlineSizePx: 50, sizeOnly: { ...sizeOnly(SHORT, 50), bodySizePx: 30 } })).toBeNull()
      expect(composeMock).not.toHaveBeenCalled()
      const raised = await composeHtmlFallbackSlideAtHeadlineSize({ context: ctx(slots), slide: await photoSlide(SHORT), headlineSizePx: 50, sizeOnly: { ...sizeOnly(SHORT, 50), bodySizePx: 42 } })
      expect(raised).not.toBeNull()
      const { metrics } = await drawn()
      // 42 px runs past the safe area (a crossing the first compose did not make): 36, halfway, is the largest that stays.
      expect(metrics.body).toMatchObject({ fontSizePx: 36, truncated: false })
      expect(metrics.headline!.fontSizePx).toBe(50)
      expect(metrics.safeArea?.status).toBe('pass')
    })

    describe('ENG-2318 — a cover over an under-tint photo (the A47 News cover, prod 937bef38)', () => {
      const COVER_BODY = 'A survival thriller about courage, loyalty and the fight to stay alive.'
      /** The A47 News cover reference as compiled: 48 px type under a photo box to 63.7%; the reading's tint is 0.57 of that box's height, 0.85 strong. */
      const coverSet = (underTint: boolean) => {
        const profile = set(
          { ...headlineSlot(0.687, 0.092, 'bottom', 14), box: { x: 0.054, y: 0.687, width: 0.852, height: 0.092 }, maxLines: 3, typography: { family: 'serif', sizePx: 48, weight: 700, lineHeight: 1.2, letterSpacingEm: -0.01 } },
          { ...bodySlot(0.824), box: { x: 0.054, y: 0.824, width: 0.812, height: 0.095 }, maxLines: 4, typography: { family: 'sans', sizePx: 21, weight: 400, lineHeight: 1.4, letterSpacingEm: 0 } },
        ) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
        const analysed = { x: 0, y: 0, width: 1, height: 0.637 }
        const layout = {
          ...profile.referenceSequence[0].layout, mediaBox: analysed,
          logoSlot: { box: { x: 0.055, y: 0.042, width: 0.133, height: 0.076 }, confidence: 0.95 },
          backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: 0.637, width: 1, height: 0.363 }, color: '#373534', opacity: 1, confidence: 0.78, source: 'pixel_measurement' },
          photoSpots: [underTint
            ? { box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: ['headline', 'body'], scrims: [{ side: 'bottom', extent: 0.57, opacity: 0.85 }], pixelReading: { analysedBox: analysed, runOn: 0, underTint: true } }
            : { box: analysed, overlayRoles: [] }],
        }
        for (const entry of profile.referenceSequence) entry.layout = layout
        // The A47 set writes its headlines as they are.
        return { ...profile, slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((entry) => ({ ...entry, headingUppercase: false })) }
      }
      const coverAt97 = async (headline: string, options: { underTint: boolean; overTint: 'cover' | false; faces?: Array<{ x: number; y: number; width: number; height: number }> }) => {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        const slide = { ...(await photoSlide(headline)), position: 1, kind: 'cover', body: COVER_BODY } as CarouselRenderSlide
        const context = ctx(coverSet(options.underTint))
        const pictureProtect = options.faces ? personKeepBoxes(options.faces) : []
        await composeHtmlFallbackSlide({ context, slide, keepBody: true, pictureProtect })
        const first = (await drawn()).metrics
        expect(first.headline!.fontSizePx).toBe(48)
        composeMock.mockClear()
        const result = await composeHtmlFallbackSlideAtHeadlineSize({
          context, slide, headlineSizePx: 97, pictureProtect,
          sizeOnly: { fromPx: 48, bodyFontPx: first.body!.fontSizePx, copy: { headline, body: COVER_BODY }, carry: {}, firstMetrics: first, ...(options.overTint ? { overTint: options.overTint } : {}) },
        })
        return result ? { ...(await drawn()), first } : null
      }

      it.each([
        ['short', 'BRAD PITT\'S HEART OF THE BEAST'],
        ['medium', 'Malaysia’s Passport Is Now the World’s 2nd Most Powerful'],
        ['Malay', 'Belanjawan Sarawak 2027 dalam agenda sidang Dewan Undangan Negeri'],
      ])('%s: at least 85% of the wanted size, on the tint only, clear of the body and the logo, the body as it was', async (_name, headline) => {
        const at = (await coverAt97(headline, { underTint: true, overTint: 'cover' }))!
        expect(at.metrics.headline!.truncated).toBe(false)
        expect(at.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(0.85 * 97)
        expect(at.headlineWords).toEqual(headline.split(/\s+/))
        expect(at.metrics.body!.fontSizePx).toBe(at.first.body!.fontSizePx)
        const block = (slot: string) => at.metrics.textBlocks!.find((candidate) => candidate.slot === slot)!
        // The tint is drawn at 40% black or more from 44.5% of the slide down: never a line above it; never onto the body.
        expect(block('headline').top).toBeGreaterThanOrEqual(0.445 * 1350)
        expect(block('headline').bottom).toBeLessThanOrEqual(block('body').top)
        expect(at.metrics.textOverlap).toBeFalsy()
        expect(at.metrics.safeArea!.violations).toEqual([])
      })

      it('review — the photo region ends where the drawn tint is 40% strong or more, and never gives up more than a third of the photo', async () => {
        const regionOf = (analysed: { x: number; y: number; width: number; height: number }, scrim: { side: string; extent: number; opacity: number }) => {
          const layout = { photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: [], scrims: [scrim], pixelReading: { analysedBox: analysed, runOn: 0, underTint: true } }] }
          const logo = { id: 'logo', kind: 'logo', box: { x: 0, y: 0, width: 0.1, height: 0.1 } }
          const slots = { safeArea: { protectedRegions: [logo, { id: 'media', kind: 'media', box: analysed }] } }
          const [kept, media] = photoRegionAboveTint(slots as unknown as Parameters<typeof photoRegionAboveTint>[0], layout as never).safeArea.protectedRegions
          expect(kept).toEqual(logo)
          return media.box
        }
        const top = (height: number) => ({ x: 0, y: 0, width: 1, height })
        // `extent` is a share of the ANALYSED box's height (A47: 0.57 of 63.7% — a band of 36.3% of the slide).
        expect(regionOf(top(0.637), { side: 'bottom', extent: 0.57, opacity: 0.85 }).height).toBeCloseTo(0.445, 3)
        // A short photo over a long tint (extent past 1): a third of it at most.
        expect(regionOf(top(0.45), { side: 'bottom', extent: 1.222, opacity: 0.9 }).height).toBeCloseTo(0.3, 3)
        // A weak tint: only the part of it that is really dark; one never 40% strong gives up nothing.
        expect(regionOf(top(0.544), { side: 'bottom', extent: 0.838, opacity: 0.5 }).height).toBeCloseTo(0.453, 3)
        expect(regionOf(top(0.544), { side: 'bottom', extent: 0.838, opacity: 0.35 }).height).toBeCloseTo(0.544, 3)
        // The photo at the foot, the tint above it.
        const foot = regionOf({ x: 0, y: 0.363, width: 1, height: 0.637 }, { side: 'top', extent: 0.57, opacity: 0.85 })
        expect([foot.y, foot.y + foot.height]).toEqual([expect.closeTo(0.555, 3), expect.closeTo(1, 3)])
      })

      it('review — a size that would cover a face in the photo is stepped down; without the rule nothing changes', async () => {
        const headline = 'Malaysia’s Passport Is Now the World’s 2nd Most Powerful'
        const face = { x: 0.2, y: 0.4, width: 0.2, height: 0.15 }
        const clear = (await coverAt97(headline, { underTint: true, overTint: 'cover' }))!
        const faced = (await coverAt97(headline, { underTint: true, overTint: 'cover', faces: [face] }))!
        const topOf = (metrics: typeof faced.metrics) => metrics.textBlocks!.find((block) => block.slot === 'headline')!.top
        // The face ends at 55% of the slide (742 px).
        expect(topOf(clear.metrics)).toBeLessThan(700)
        expect(topOf(faced.metrics)).toBeGreaterThanOrEqual(740 - 15)
        expect(faced.metrics.headline!.fontSizePx).toBeLessThan(clear.metrics.headline!.fontSizePx)
        expect(faced.metrics.headline!.fontSizePx).toBeGreaterThan(48)
        const unruled = async (faces: typeof face[]) => (await coverAt97(headline, { underTint: true, overTint: false, faces }))!.metrics.headline!.fontSizePx
        expect(await unruled([face])).toBe(await unruled([]))
      })

      it('a photo in its own box beside a real panel keeps the headline in the panel, whatever the caller asks', async () => {
        const headline = 'Malaysia’s Passport Is Now the World’s 2nd Most Powerful'
        for (const overTint of ['cover', false] as const) {
          const at = (await coverAt97(headline, { underTint: false, overTint }))!
          expect(at.metrics.headline!.fontSizePx).toBe(82)
          expect(at.metrics.textBlocks!.find((block) => block.slot === 'headline')!.top).toBeGreaterThanOrEqual(0.637 * 1350)
        }
        // Not asked for: as before, under the analysed photo box.
        expect((await coverAt97(headline, { underTint: true, overTint: false }))!.metrics.headline!.fontSizePx).toBe(82)
      })
    })

    describe('ENG-2207 — an inner slide whose photo is drawn under a dark tint (A47 Default, prod 613dc514 slide 7 and ddedc251 slide 5)', () => {
      const STAGE = { headline: 'The stage is designed for all sides', body: 'The plan centres on a globe-shaped stage with a 360-degree view. The production is designed to be seen from around the stadium.', analysed: 0.636, wanted: 106, wantedBody: 33, before: 64 }
      const NAMES = { headline: 'Old favourites, new names', body: 'Cipriani, Public and Omar Odali are returning. The Espresso Lab, Shalwa and Hikiniku are among the announced additions.', analysed: 0.643, wanted: 99, wantedBody: 31, before: 77 }
      /** The two references as compiled, with the tint the pixel reading gives them at render time. */
      const innerSet = (slideOf: typeof STAGE, underTint = true, headlineBox?: Record<string, number>) => {
        const [headline, body] = slideOf === STAGE
          ? [{ ...headlineSlot(0.686, 0.093, 'bottom', 8), box: { x: 0.052, y: 0.686, width: 0.601, height: 0.093 }, typography: { family: 'serif', sizePx: 45, weight: 400, lineHeight: 1.15, letterSpacingEm: 0 } },
            { ...bodySlot(0.822), presence: 'required', box: { x: 0.052, y: 0.822, width: 0.732, height: 0.099 }, maxLines: 4, maxWords: 35, typography: { family: 'sans', sizePx: 25, weight: 400, lineHeight: 1.45, letterSpacingEm: 0 } }]
          : [{ ...headlineSlot(0.693, 0.081, 'bottom', 8), box: { x: 0.054, y: 0.693, width: 0.53, height: 0.081 }, typography: { family: 'serif', sizePx: 42, weight: 500, lineHeight: 1.2, letterSpacingEm: -0.01 } },
            { ...bodySlot(0.824), presence: 'required', box: { x: 0.054, y: 0.824, width: 0.835, height: 0.098 }, maxLines: 4, maxWords: 35, typography: { family: 'sans', sizePx: 25, weight: 400, lineHeight: 1.45, letterSpacingEm: 0 } }]
        const profile = set(headlineBox ? { ...headline, box: headlineBox } : headline, body) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
        const analysed = { x: 0, y: 0, width: 1, height: slideOf.analysed }
        const layout = {
          ...profile.referenceSequence[1].layout, mediaBox: analysed,
          logoSlot: { box: { x: 0.054, y: 0.043, width: 0.134, height: 0.076 }, confidence: 0.95 },
          backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: slideOf.analysed, width: 1, height: 1 - slideOf.analysed }, color: '#2c2b29', opacity: 1, confidence: 0.78, source: 'pixel_measurement' },
          photoSpots: [underTint
            ? { box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: ['logo'], scrims: [{ side: 'bottom', extent: 0.57, opacity: 0.85 }], pixelReading: { analysedBox: analysed, runOn: 0, underTint: true } }
            : { box: analysed, fade: 'bottom', overlayRoles: ['logo'] }],
        }
        for (const entry of profile.referenceSequence) entry.layout = layout
        return { ...profile, slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((entry) => ({ ...entry, headingUppercase: false })) }
      }
      const matchedAt = async (of: typeof STAGE, options: { overTint: 'inner' | false; underTint?: boolean; faces?: Array<{ x: number; y: number; width: number; height: number }>; bright?: boolean; headlineBox?: Record<string, number> }) => {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        const slide = { ...(await photoSlide(of.headline)), position: 3, body: of.body } as CarouselRenderSlide
        if (options.bright) {
          const sharp = (await import('sharp')).default
          slide.resolvedImageUrl = `data:image/png;base64,${(await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#f7f3e8' } }).png().toBuffer()).toString('base64')}`
        }
        const context = ctx(innerSet(of, options.underTint, options.headlineBox))
        const pictureProtect = options.faces ? personKeepBoxes(options.faces) : []
        await composeHtmlFallbackSlide({ context, slide, keepBody: true, pictureProtect })
        const first = (await drawn()).metrics
        composeMock.mockClear()
        layoutCalls.mockClear()
        const result = await composeHtmlFallbackSlideAtHeadlineSize({
          context, slide, headlineSizePx: of.wanted, pictureProtect,
          sizeOnly: {
            fromPx: first.headline!.fontSizePx, bodyFontPx: 25, bodySizePx: of.wantedBody, minBodyPx: 27, minHeadlinePx: 52,
            copy: { headline: of.headline, body: of.body }, carry: {}, firstMetrics: first, ...(options.overTint ? { overTint: options.overTint } : {}),
          },
        })
        const layouts = layoutCalls.mock.calls.length
        // No size found: the first compose stands.
        return result ? { ...(await drawn()), first, layouts } : { metrics: first, first, layouts, headlineWords: [] }
      }
      const block = (metrics: { textBlocks?: Array<{ slot: string; top: number; bottom: number; left: number; right: number }> }, slot: string) => metrics.textBlocks!.find((candidate) => candidate.slot === slot)!

      type Laid = Awaited<ReturnType<typeof matchedAt>>['metrics']
      /** How much of each face (its part over the photo, down to the analysed edge) the words cover. */
      const clearFaceCover = (metrics: Laid, of: typeof STAGE) => (metrics.photoFaces ?? []).map((face) => metrics.textBlocks!.reduce((sum, words) => sum
        + Math.max(0, Math.min(face.x1, words.right) - Math.max(face.x0, words.left)) * Math.max(0, Math.min(face.y1, words.bottom, of.analysed * 1350) - Math.max(face.y0, words.top)), 0))

      it.each([['613dc514 slide 7', STAGE, 106], ['ddedc251 slide 5', NAMES, 91]])('%s: 85% or more of its painted siblings\' size, on the dark part of the photo only, clear of the body and the logo, readable on a bright photo', async (_name, of, toPx) => {
        // As production drew it: held under the analysed photo box.
        const before = await matchedAt(of, { overTint: false, bright: true })
        expect(before.metrics.headline!.fontSizePx).toBe(of.before)
        const at = await matchedAt(of, { overTint: 'inner', bright: true })
        expect(at.metrics.headline).toMatchObject({ fontSizePx: toPx, truncated: false })
        expect(toPx).toBeGreaterThanOrEqual(0.85 * of.wanted)
        expect(at.headlineWords).toEqual(of.headline.split(/\s+/))
        expect(at.metrics.body!.fontSizePx).toBeGreaterThanOrEqual(Math.max(before.metrics.body!.fontSizePx, 0.85 * of.wantedBody))
        // The tint is 40% black or more from 44.5% of the slide (613) or 45% (ddedc251) down.
        expect(block(at.metrics, 'headline').top).toBeGreaterThanOrEqual(0.445 * 1350)
        expect(block(at.metrics, 'headline').bottom).toBeLessThanOrEqual(block(at.metrics, 'body').top)
        expect(at.metrics.textOverlap).toBeFalsy()
        expect(at.metrics.safeArea!.violations).toEqual([])
        // Read against the very photo: the words reach contrast 7 over it.
        const read = at.metrics.underCopyGradient
        expect(read && 'scrims' in read && read.minContrast!).toBeGreaterThanOrEqual(7)
        // A refused candidate composes no background: only the one that ships is read against its photo.
        expect(at.layouts).toBe(1)
      })

      it('a face under the tint: the headline takes the room below it, larger than without the rule', async () => {
        const face = { x: 0.28, y: 0.4, width: 0.2, height: 0.17 }
        for (const of of [STAGE, NAMES]) {
          const at = await matchedAt(of, { overTint: 'inner', faces: [face] })
          expect(at.metrics.photoFaces).toHaveLength(1)
          expect(clearFaceCover(at.metrics, of)).toEqual([0])
          expect(at.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(0.84 * of.wanted)
          expect(at.layouts).toBe(1)
        }
      })

      const FACES: Array<[string, Array<{ x: number; y: number; width: number; height: number }>]> = [
        ...[0.4, 0.48, 0.52, 0.56, 0.6, 0.64, 0.68, 0.72, 0.8, 0.86, 0.9].map((y): [string, Array<{ x: number; y: number; width: number; height: number }>] => [`a face at ${y}`, [{ x: 0.1, y, width: 0.15, height: 0.12 }]]),
        ['a large face', [{ x: 0.1, y: 0.3, width: 0.4, height: 0.45 }]],
        ['a crowd row', [0, 1, 2, 3, 4].map((n) => ({ x: 0.04 + n * 0.19, y: 0.62, width: 0.12, height: 0.1 }))],
      ]
      it.each(FACES)('review — never a smaller headline or body than without the rule, and no face over the photo newly covered: %s', async (_name, faces) => {
        for (const of of [STAGE, NAMES]) {
          const before = await matchedAt(of, { overTint: false, faces })
          const at = await matchedAt(of, { overTint: 'inner', faces })
          expect(at.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(before.metrics.headline!.fontSizePx)
          expect(at.metrics.body!.fontSizePx).toBeGreaterThanOrEqual(before.metrics.body!.fontSizePx)
          const [was, is] = [clearFaceCover(before.metrics, of), clearFaceCover(at.metrics, of)]
          expect(is).toHaveLength(was.length)
          is.forEach((px, index) => expect(px).toBeLessThanOrEqual(was[index]))
          expect(at.metrics.safeArea!.violations).toEqual([])
        }
      })

      it('review — a style that sets its headline over the photo already keeps the room it had', async () => {
        const headlineBox = { x: 0.052, y: 0.45, width: 0.601, height: 0.15 }
        const at = async (overTint: 'inner' | false) => {
          const { metrics } = await matchedAt(STAGE, { overTint, headlineBox })
          return [metrics.headline!.fontSizePx, metrics.body!.fontSizePx, block(metrics, 'headline').top]
        }
        const without = await at(false)
        expect(without[0]).toBeGreaterThanOrEqual(0.85 * STAGE.wanted)
        expect(await at('inner')).toEqual(without)
      })

      it('a photo in its own box above a panel (a `fade` the template does not draw) keeps the headline in the panel', async () => {
        for (const overTint of [false, 'inner'] as const) {
          const at = await matchedAt(STAGE, { overTint, underTint: false })
          expect(at.metrics.headline!.fontSizePx).toBe(STAGE.before)
          expect(block(at.metrics, 'headline').top).toBeGreaterThanOrEqual(STAGE.analysed * 1350)
        }
      })
    })

    it('never composes a slide whose words take the plain page (no picture)', async () => {
      composeMock.mockReset()
      const slide = { ...(await photoSlide(SHORT)), resolvedImageUrl: undefined } as CarouselRenderSlide
      const none = await composeHtmlFallbackSlideAtHeadlineSize({ context: ctx(set(headlineSlot(0.56, 0.1), bodySlot(0.84))), slide, headlineSizePx: 86, sizeOnly: sizeOnly(SHORT, 50) })
      expect(none).toBeNull()
      expect(composeMock).not.toHaveBeenCalled()
    })
  })

  describe('headlineRoomForLines (ENG-2207): room for the lines a headline takes, whatever its alignment', () => {
    /** A 1350 px slide: a 64 px, 1.25 line-height headline line is 0.0593 of its height. */
    const slots = (verticalAlign: string, opts: { box?: { y: number; height: number }; body?: { y: number; height: number } | null; logo?: { y: number; height: number } } = {}) => {
      const box = { x: 0.08, width: 0.84, ...(opts.box ?? { y: 0.5, height: 0.12 }) }
      const bodyBox = opts.body === null ? null : { x: 0.08, width: 0.84, ...(opts.body ?? { y: 0.7, height: 0.1 }) }
      return {
        archetype: { headingSizePx: 64, headingLineHeight: 1.25 },
        headline: { presence: 'required', verticalAlign, box, maxLines: 2, maxCharacters: 60, typography: { sizePx: 64, lineHeight: 1.25 } },
        body: { presence: bodyBox ? 'optional' : 'forbidden', box: bodyBox ?? box, typography: { sizePx: 30, lineHeight: 1.3 } },
        safeArea: {
          safeArea: { x: 0.06, y: 0.06, width: 0.88, height: 0.88 },
          headerZone: null,
          protectedRegions: opts.logo ? [{ kind: 'logo', box: { x: 0.06, width: 0.3, ...opts.logo } }] : [],
          slots: {
            headline: { presence: 'required', box, budget: { maxLines: 2, maxCharacters: 60 } },
            body: { presence: bodyBox ? 'optional' : 'forbidden', box: bodyBox ?? box, budget: { maxLines: 3 } },
          },
        },
      } as never
    }
    const slide = { body: 'Organisers expect two million people.' }
    const line = (64 * 1.25) / 1350
    const room = async (...args: Parameters<typeof import('@/lib/content/render-html-carousel').headlineRoomForLines>) =>
      (await import('@/lib/content/render-html-carousel')).headlineRoomForLines(...args) as unknown as {
        headline: { box: { y: number; height: number }; maxLines: number }
        body: { box: { y: number; height: number; width: number }; typography: { sizePx: number } }
        safeArea: { slots: { headline: { box: { y: number; height: number }; budget: { maxLines: number } }; body: { box: { y: number; height: number } } } }
      } | null

    it('a centred headline grows both ways around its centre, and the line budget takes the lines', async () => {
      const grown = (await room(slots('center'), slide, 1350, { headlineLines: 4, bodyLines: 2 }))!
      const box = grown.safeArea.slots.headline.box
      expect(box.height).toBeCloseTo(4 * line, 4)
      expect(box.y + box.height / 2).toBeCloseTo(0.56, 4)
      expect(grown.safeArea.slots.headline.budget.maxLines).toBe(4)
      expect(grown.headline.maxLines).toBe(4)
      // The body has room to spare below: it stays where it was.
      expect(grown.safeArea.slots.body.box.y).toBe(0.7)
    })

    it('a top-aligned headline grows down to the body first, then up; a bottom-aligned one up first', async () => {
      const top = (await room(slots('top'), slide, 1350, { headlineLines: 5, bodyLines: 2 }))!.safeArea.slots.headline.box
      // Down to a gap above the body (0.7 - 0.015), the rest up.
      expect(top.y + top.height).toBeCloseTo(0.685, 4)
      expect(top.y).toBeLessThan(0.5)
      const bottom = (await room(slots('bottom'), slide, 1350, { headlineLines: 5, bodyLines: 2 }))!.safeArea.slots.headline.box
      expect(bottom.y + bottom.height).toBeCloseTo(0.62, 4)
      expect(bottom.y).toBeCloseTo(0.62 - 5 * line, 4)
    })

    it('the body moves down when the free space is too little, keeping its size and width, never past what is below it', async () => {
      // Nothing above the headline to grow into (the safe area's top), the body right under it, a logo at the foot.
      const tight = slots('top', { box: { y: 0.06, height: 0.12 }, body: { y: 0.2, height: 0.3 }, logo: { y: 0.85, height: 0.08 } })
      const grown = (await room(tight, slide, 1350, { headlineLines: 9, bodyLines: 3 }))!
      const headline = grown.safeArea.slots.headline.box
      const body = grown.safeArea.slots.body.box
      expect(headline.y).toBeCloseTo(0.06, 4)
      expect(body.y).toBeGreaterThan(0.2)
      expect(body.y).toBeGreaterThanOrEqual(headline.y + headline.height)
      expect(body.width).toBe(0.84)
      expect(grown.body.typography.sizePx).toBe(30)
      // Its three lines of ink stay clear of the logo.
      expect(body.y + (3 * 30 * 1.3) / 1350).toBeLessThanOrEqual(0.85)
      // Lines that do not fit even with the body moved: no room.
      expect(await room(tight, slide, 1350, { headlineLines: 12, bodyLines: 3 })).toBeNull()
    })

    it('review — a moved body stops above a logo in ITS columns, even one clear of a narrower headline\'s', async () => {
      const box = { x: 0.06, y: 0.06, width: 0.54, height: 0.12 }
      const bodyBox = { x: 0.06, y: 0.2, width: 0.88, height: 0.3 }
      const logo = { x: 0.82, y: 0.9, width: 0.14, height: 0.06 }
      const narrow = {
        archetype: { headingSizePx: 64, headingLineHeight: 1.25 },
        headline: { presence: 'required', verticalAlign: 'top', box, maxLines: 2, maxCharacters: 60, typography: { sizePx: 64, lineHeight: 1.25 } },
        body: { presence: 'optional', box: bodyBox, typography: { sizePx: 30, lineHeight: 1.3 } },
        safeArea: {
          safeArea: { x: 0.06, y: 0.06, width: 0.88, height: 0.94 },
          headerZone: null,
          protectedRegions: [{ id: 'logo', kind: 'logo', box: logo }],
          slots: {
            headline: { presence: 'required', box, budget: { maxLines: 2, maxCharacters: 60 } },
            body: { presence: 'optional', box: bodyBox, budget: { maxLines: 6 } },
          },
        },
      } as never
      const bodyInk = (6 * 30 * 1.3) / 1350
      const fits = (await room(narrow, slide, 1350, { headlineLines: 10, bodyLines: 6 }))!
      const body = fits.safeArea.slots.body.box
      expect(body.y).toBeGreaterThan(0.2)
      expect(body.y + bodyInk).toBeLessThanOrEqual(0.9)
      // Room for 11 lines only by pushing the body onto the logo: that size does not fit.
      expect(await room(narrow, slide, 1350, { headlineLines: 11, bodyLines: 6 })).toBeNull()
    })

    it('staging 2a2d75ea — a panel layout\'s photo area blocks like a screenshot; a full-bleed photo is no region and does not', async () => {
      const above = (region: { id: string; kind: string } | null) => {
        const base = slots('bottom') as unknown as { safeArea: { protectedRegions: unknown[] } }
        base.safeArea.protectedRegions = region ? [{ ...region, box: { x: 0, y: 0.06, width: 1, height: 0.3 } }] : []
        return base as never
      }
      for (const region of [{ id: 'media', kind: 'media' }, { id: 'screenshot_1', kind: 'media' }]) {
        const kept = (await room(above(region), slide, 1350, { headlineLines: 4, bodyLines: 2 }))!
        expect(kept.safeArea.slots.headline.box.y).toBeGreaterThanOrEqual(0.36 + 0.015 - 1e-9)
        // Nine lines fit only over it, even with the body moved down.
        expect(await room(above(region), slide, 1350, { headlineLines: 9, bodyLines: 2 })).toBeNull()
      }
      expect((await room(above(null), slide, 1350, { headlineLines: 9, bodyLines: 2 }))!.safeArea.slots.headline.box.y).toBeLessThan(0.36)
    })
  })

  describe('a headline drawn past its box never lands on what is under it (ENG-2219)', () => {
    // The style allows three lines; the box holds three at 70% of the size, two at the size drawn (64 px).
    const THREE_LINES = 'Dubai Fitness Challenge begins its tenth edition on Saturday with free events'
    const slots = (bodyY: number, verticalAlign = 'top', headlineY = 0.56) => [
      { ...headlineSlot(headlineY, 0.11, verticalAlign), maxLines: 3, targetLines: 3 },
      bodySlot(bodyY),
    ] as const
    const compose = async (profile: unknown, options: { keepBody?: boolean; headline?: string; deadlineAt?: number } = {}) => {
      composeMock.mockReset()
      composeMock.mockImplementation(async (call) => ({ composite: png, background: bg, metrics: (await (await import('@/lib/content/carousel-satori-compositor')).layoutSatoriSlideText(call as never)).metrics }))
      layoutCalls.mockClear()
      const result = await composeHtmlFallbackSlide({
        context: ctx(profile), slide: await photoSlide(options.headline ?? THREE_LINES), keepBody: options.keepBody ?? true,
        ...(options.deadlineAt ? { deadlineAt: options.deadlineAt } : {}),
      })
      const layouts = layoutCalls.mock.calls.length
      const { call, metrics, headlineWords } = await drawn()
      const block = (slot: string) => metrics.textBlocks!.find((candidate) => candidate.slot === slot)!
      return { call, metrics, headlineWords, headline: block('headline'), body: block('body'), box: call.safeArea.slots.headline.box, result, layouts }
    }
    /** The photo ends at the headline's top and the body stands at the safe area's foot: no room for a third line. */
    const tightSet = (y = 0.77, height = 0.11, gap = 0.005) => {
      const [headline] = slots(0, 'top', y)
      const profile = set({ ...headline, box: { ...headline.box, height } }, bodySlot(y + height + gap)) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
      for (const entry of profile.referenceSequence) entry.layout = { ...entry.layout, mediaBox: { x: 0, y: 0.3, width: 1, height: y - 0.305 } }
      return profile
    }
    const inside = (slide: Awaited<ReturnType<typeof compose>>) => {
      const bottomPx = (slide.box.y + slide.box.height) * 1350
      expect(slide.metrics.headline!.lines * slide.metrics.headline!.fontSizePx * 1.05).toBeLessThanOrEqual(bottomPx - slide.box.y * 1350 + 1)
      expect(slide.headline.bottom).toBeLessThanOrEqual(slide.body.top)
      expect(slide.metrics.textOverlap).toBeFalsy()
    }

    it('keeps its size: its box grows and the body moves down for it, with or without the painted deck', async () => {
      for (const keepBody of [true, false]) {
        const slide = await compose(set(...slots(0.675)), { keepBody })
        expect(slide.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3, truncated: false })
        expect(slide.metrics.body).toMatchObject({ fontSizePx: 30, truncated: false })
        expect(slide.box.height).toBeGreaterThan(0.11)
        expect(slide.call.safeArea.slots.body.box.y).toBeGreaterThan(0.675)
        expect(slide.headlineWords).toEqual(THREE_LINES.split(/\s+/))
        inside(slide)
      }
    })

    it('a bottom-aligned headline grows up into the free space, and the body stays', async () => {
      // No painted deck: its own growth (ENG-2133) would take the lines first.
      const slide = await compose(set(...slots(0.81, 'bottom', 0.68)), { keepBody: false })
      expect(slide.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
      expect(slide.box.y).toBeLessThan(0.68)
      expect(slide.call.safeArea.slots.body.box.y).toBeCloseTo(0.81, 5)
      inside(slide)
    })

    it('no room anywhere: set smaller until it clears, never under 85% on a painted deck', async () => {
      const slide = await compose(tightSet())
      const size = slide.metrics.headline!.fontSizePx
      expect(slide.metrics.headline!.lines).toBeGreaterThanOrEqual(2)
      expect(slide.metrics.headline!.truncated).toBe(false)
      expect(size).toBeLessThan(64)
      expect(size).toBeGreaterThanOrEqual(Math.round(0.85 * 64))
      expect(slide.metrics.body!.fontSizePx).toBe(30)
      expect(slide.headlineWords).toEqual(THREE_LINES.split(/\s+/))
      expect(slide.headline.bottom).toBeLessThanOrEqual(slide.body.top)
      // On the record: what it was, what it is, and the scale against the style's own size (never 1).
      expect(slide.result.headlineClear).toMatchObject({ outcome: 'smaller', fromPx: 64, toPx: size })
      expect(slide.result.headlineClear!.scale).toBeCloseTo(size / 64, 5)
      expect(slide.result.metrics!.headline!.fitScale).toBeCloseTo(size / 64, 5)
    })

    it('a painted deck\'s headline that would need more than 15% is left at its size and flagged; another deck\'s is set smaller', async () => {
      // The box holds three lines only at 70%, the body fills what is left to the safe area's foot.
      const painted = await compose(tightSet(0.81, 0.105, 0))
      expect(painted.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
      expect(painted.result.headlineClear).toMatchObject({ outcome: 'left', fromPx: 64, toPx: 64 })
      const other = await compose(tightSet(0.81, 0.105, 0), { keepBody: false })
      expect(other.metrics.headline!.fontSizePx).toBeLessThan(0.85 * 64)
      expect(other.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(Math.round(0.7 * 64))
      expect(other.result.headlineClear).toMatchObject({ outcome: 'smaller' })
    })

    it('searches on geometry alone: no background is composed for a size it tries', async () => {
      const held = await compose(set(...slots(0.8)), { keepBody: false })
      const smaller = await compose(tightSet())
      const room = await compose(set(...slots(0.675)))
      // The copy-fit's own layout and the shipped compose's, whatever was tried.
      for (const slide of [smaller, room]) expect(slide.layouts).toBe(held.layouts)
    })

    it('starts no search within 15 s of the render\'s deadline: the slide is drawn as before', async () => {
      const close = await compose(set(...slots(0.675)), { deadlineAt: Date.now() + 14_000 })
      expect(close.box.height).toBeCloseTo(0.11, 5)
      expect(close.call.safeArea.slots.body.box.y).toBeCloseTo(0.675, 5)
      const open = await compose(set(...slots(0.675)), { deadlineAt: Date.now() + 120_000 })
      expect(open.box.height).toBeGreaterThan(0.11)
    })

    it('gives up after two seconds on one slide, drawn as before and flagged', async () => {
      const start = Date.now()
      const clock = vi.spyOn(Date, 'now')
      // Every look at the clock is half a second later.
      let looks = 0
      clock.mockImplementation(() => start + 500 * looks++)
      try {
        const slide = await compose(tightSet())
        expect(slide.metrics.headline!.fontSizePx).toBe(64)
        expect(slide.result.headlineClear).toMatchObject({ outcome: 'left' })
      } finally {
        clock.mockRestore()
      }
    })

    it('the two seconds are the search\'s own: a slow read of the photo\'s faces before it does not spend them', async () => {
      const slow = Date.now
      let offset = 0
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => slow() + offset)
      // Each background read takes three seconds.
      layoutCalls.mockImplementation(() => { offset += 3_000 })
      try {
        composeMock.mockReset()
        composeMock.mockResolvedValue({ composite: png, background: bg, metrics: {} })
        const face = { x: 0.4, y: 0.05, width: 0.1, height: 0.1 }
        const result = await composeHtmlFallbackSlide({
          context: ctx(set(...slots(0.675))), slide: await photoSlide(THREE_LINES), keepBody: true, pictureProtect: [{ x: 0.3, y: 0.02, width: 0.3, height: 0.3, face }] as never,
        })
        expect(result.headlineClear).toMatchObject({ outcome: 'room' })
      } finally {
        clock.mockRestore()
        layoutCalls.mockReset()
      }
    })

    it('a centred headline takes the room around it, at its size', async () => {
      for (const keepBody of [true, false]) {
        const slide = await compose(set(...slots(0.675, 'center')), { keepBody })
        expect(slide.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
        expect(slide.box.height).toBeGreaterThan(0.11)
        inside(slide)
      }
    })

    describe('a panel that holds the words bounds them', () => {
      const panelSet = (panelBottom: number, bodyY = 0.675, bodyHeight = 0.07) => {
        const profile = set(...slots(bodyY)) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
        for (const entry of profile.referenceSequence) {
          entry.layout = {
            ...entry.layout, mediaBox: { x: 0, y: 0, width: 1, height: 1 },
            bodySlot: { ...(entry.layout.bodySlot as Record<string, unknown>), box: { x: 0.08, y: bodyY, width: 0.84, height: bodyHeight }, maxLines: 2, targetLines: 2 },
            backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: 0.545, width: 1, height: panelBottom - 0.545 }, color: '#101418', opacity: 1, source: 'reconciled', confidence: 0.9 },
          }
        }
        return profile
      }

      it('the body never leaves its panel to make room', async () => {
        const slide = await compose(panelSet(0.755))
        expect(slide.body.bottom).toBeLessThanOrEqual(Math.round(0.755 * 1350))
        expect(slide.headline.top).toBeGreaterThanOrEqual(Math.round(0.545 * 1350))
        expect(slide.metrics.body!.fontSizePx).toBe(30)
      })

      it('a body whose box overshoots the panel but whose words are inside it is held too', async () => {
        for (const bodyHeight of [0.1, 0.119, 0.16]) {
          const slide = await compose(panelSet(0.765, 0.675, bodyHeight))
          expect(slide.body.bottom).toBeLessThanOrEqual(Math.round(0.765 * 1350))
          expect(slide.metrics.body).toMatchObject({ fontSizePx: 30, lines: 2 })
        }
      })

      it('only the panel\'s top and bottom edges are judged: words wider than it are the style\'s own', async () => {
        const { drawnCrossings } = await import('@/lib/content/render-html-carousel')
        const at = (y: number, height: number) => [...drawnCrossings({ placements: [{ slot: 'headline', box: { x: 0.05, y, width: 0.9, height } }] as never, textBlocks: [], safeArea: null },
          { width: 1080, height: 1350 }, undefined, { headline: { x: 0.1, y: 0.4, width: 0.8, height: 0.3 } }).keys()]
        expect(at(0.45, 0.2)).toEqual([])
        expect(at(0.45, 0.3)).toEqual(['headline:leaves_panel'])
        expect(at(0.35, 0.2)).toEqual(['headline:leaves_panel'])
      })

      it('with room in the panel the headline keeps its size and the body moves inside it', async () => {
        const slide = await compose(panelSet(0.9))
        expect(slide.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
        expect(slide.call.safeArea.slots.body.box.y).toBeGreaterThan(0.675)
        expect(slide.body.bottom).toBeLessThanOrEqual(Math.round(0.9 * 1350))
        inside(slide)
      })
    })

    it('letters decide a smaller size, not the room kept for descenders: capitals keep theirs, Hindi (which reaches below the baseline) does not', async () => {
      // The third line runs 8 px past the box: its capitals end above it, Hindi's vowel signs do not.
      const profile = tightSet(0.77, (3 * 64 * 1.05 - 8) / 1350, 0)
      const caps = await compose(profile, { headline: 'DUBAI FITNESS CHALLENGE OPENS ITS TENTH EDITION HERE' })
      expect(caps.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
      expect(caps.result.headlineClear).toBeUndefined()
      const hindi = await compose(profile, { headline: 'दुबई फिटनेस चैलेंज का दसवां संस्करण आज शुरू' })
      expect(hindi.metrics.headline!.lines).toBe(3)
      expect(hindi.result.headlineClear).toBeDefined()
      // ENG-2337 — Arabic is fitted inside its box, with room between its lines, before any of this: nothing to clear.
      const arabic = await compose(profile, { headline: 'دبي تعلن توسعة شارع الاتحاد لتقليل زمن الرحلات بين دبي والشارقة خلال العام المقبل' })
      expect(arabic.metrics.headline).toMatchObject({ truncated: false })
      expect(arabic.metrics.headline!.lines * arabic.metrics.headline!.fontSizePx * 1.2).toBeLessThanOrEqual(3 * 64 * 1.05)
      expect(arabic.result.headlineClear).toBeUndefined()
    })

    it('the size match may use the same room: a touching body held inside the safe area, the headline grown up', async () => {
      const profile = set(
        // Its three lines fill the box, their descenders already on the body's first line (the style sets them touching).
        { ...headlineSlot(0.71, 0.15), maxLines: 3, targetLines: 3 },
        { ...bodySlot(0.86), box: { x: 0.08, y: 0.86, width: 0.84, height: 0.116 }, maxLines: 4, maxWords: 60 },
      ) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
      for (const entry of profile.referenceSequence) entry.layout = { ...entry.layout, mediaBox: { x: 0, y: 0, width: 1, height: 1 } }
      const first = await compose(profile)
      expect(first.metrics.headline!.fontSizePx).toBe(64)
      const from = { headline: THREE_LINES, body: 'Organisers expect more than two million people to join the month of runs and rides, and the city will close roads for all of them, with free buses from every metro station and medical teams along the routes.' }
      const layout = (await import('@/lib/content/carousel-satori-compositor')).layoutSatoriSlideText
      const firstMetrics = (await layout({ ...first.call, slide: { ...first.call.slide, ...from } })).metrics
      // The body already fills its box down to the safe area's foot: it has no room to move.
      expect(firstMetrics.body).toMatchObject({ lines: 4, fontSizePx: 30, truncated: false })
      composeMock.mockClear()
      const matched = await composeHtmlFallbackSlideAtHeadlineSize({
        context: ctx(profile), slide: { ...(await photoSlide(from.headline)), body: from.body } as CarouselRenderSlide, headlineSizePx: 74,
        sizeOnly: { fromPx: 64, bodyFontPx: firstMetrics.body!.fontSizePx, copy: from, carry: {}, firstMetrics },
      })
      expect(matched).not.toBeNull()
      const { metrics, call } = await drawn()
      expect(metrics.headline!.fontSizePx).toBeGreaterThan(64)
      expect(call.safeArea.slots.headline.box.y).toBeLessThan(0.7)
      const body = metrics.placements!.find((placement) => placement.slot === 'body')!.box
      expect(body.y + body.height).toBeLessThanOrEqual(0.975 + 0.002)
    })

    it('a headline into the safe area\'s margin alone, with no room, keeps its size', async () => {
      const headline = { ...headlineSlot(0.885, 0.08), maxLines: 3, targetLines: 3, typography: { family: 'sans', sizePx: 48, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 } }
      const margin = set(headline, bodySlot(0.16)) as { referenceSequence: Array<{ layout: Record<string, unknown> }> }
      for (const entry of margin.referenceSequence) entry.layout = { ...entry.layout, mediaBox: { x: 0, y: 0.35, width: 1, height: 0.53 } }
      const slide = await compose(margin, { headline: HEADLINE })
      expect(slide.metrics.headline).toMatchObject({ fontSizePx: 48, lines: 3, truncated: false })
      expect(slide.metrics.safeArea!.violations.map((violation) => violation.code)).toEqual(['text_outside_safe_area'])
    })

    it('a body set touching the headline never moves past the safe area to make the gap (headlineRoomForLines)', async () => {
      const { headlineRoomForLines } = await import('@/lib/content/render-html-carousel')
      const { resolveCarouselCopySlots } = await import('@/lib/content/carousel-copy-fit')
      const profile = set({ ...headlineSlot(0.76, 0.11), maxLines: 3 }, { ...bodySlot(0.87), box: { x: 0.08, y: 0.87, width: 0.84, height: 0.1 } })
      const base = resolveCarouselCopySlots(profile as never, { position: 2, kind: 'news' }, { canvas: { width: 1080, height: 1350 } })
      const at = (bodyLines: number) => headlineRoomForLines(base, { body: BODY, eyebrow: undefined, secondaryBody: undefined }, 1350, { headlineLines: 3, bodyLines }, { keepBodyInside: true })!
      // Four body lines already reach the safe area's foot: the body stays, and the headline grows up.
      const held = at(4)
      expect(held.safeArea.slots.body.box.y).toBeCloseTo(base.safeArea.slots.body.box.y, 5)
      expect(held.safeArea.slots.headline.box.y).toBeLessThan(0.76)
    })

    describe('a four-line headline on the default cover, whose style sets the body right under it at the foot (ENG-2388)', () => {
      const COVER = 'Take the original Tree Runner in Jet Black on a city walk'
      const COVER_BODY = 'Allbirds positions this lightweight shoe for everyday walking and commuting through the city.'
      const cover = async (options: { headline?: string; body?: string; keepBody?: boolean; eyebrow?: string } = {}) => {
        composeMock.mockReset()
        composeMock.mockImplementation(async (call) => ({ composite: png, background: bg, metrics: (await (await import('@/lib/content/carousel-satori-compositor')).layoutSatoriSlideText(call as never)).metrics }))
        const result = await composeHtmlFallbackSlide({
          context: context() as never, keepBody: options.keepBody ?? true,
          slide: { ...(await photoSlide(options.headline ?? COVER)), position: 1, kind: 'cover', body: options.body ?? COVER_BODY, ...(options.eyebrow ? { eyebrow: options.eyebrow } : {}) } as CarouselRenderSlide,
        })
        const { metrics } = await drawn()
        const box = (slot: string) => metrics.placements!.find((placement) => placement.slot === slot)!.box
        const ink = (slot: string) => metrics.textBlocks!.find((block) => block.slot === slot)!
        // From the last headline line's own height to the body's, and with the room kept for descenders too (px).
        return { result, metrics, gapPx: (box('body').y - box('headline').y - box('headline').height) * 1350, inkGapPx: ink('body').top - ink('headline').bottom }
      }

      it('leaves the usual gap over a two-line body, at the same sizes and in the same words', async () => {
        for (const keepBody of [true, false]) {
          const slide = await cover({ keepBody })
          expect(slide.metrics.headline).toMatchObject({ fontSizePx: 78, lines: 4, truncated: false })
          expect(slide.metrics.body).toMatchObject({ lines: 2, truncated: false })
          expect(slide.result.headlineClear).toMatchObject({ outcome: 'room', fromPx: 78, toPx: 78 })
          expect(slide.gapPx).toBeGreaterThanOrEqual(0.015 * 1350 - 0.5)
          expect(slide.inkGapPx).toBeGreaterThanOrEqual(0)
        }
      })

      it('a last line that reaches below the baseline has the gap under those letters', async () => {
        const slide = await cover({ headline: 'Take the original Tree Runner in Jet Black on a quay, quickly' })
        expect(slide.metrics.headline).toMatchObject({ fontSizePx: 78, lines: 4 })
        expect(slide.inkGapPx).toBeGreaterThanOrEqual(0.015 * 1350 - 1.5)
      })

      it('a one-line body leaves the gap too', async () => {
        const slide = await cover({ body: 'A light shoe for the city.' })
        expect(slide.metrics.body).toMatchObject({ lines: 1 })
        expect(slide.gapPx).toBeGreaterThanOrEqual(0.015 * 1350 - 0.5)
      })

      it('under an eyebrow with no slot of its own the headline is never lifted: set smaller, as before', async () => {
        const slide = await cover({ eyebrow: 'New in' })
        expect(slide.result.headlineClear).toMatchObject({ outcome: 'smaller', fromPx: 78, toPx: 76 })
        expect(slide.metrics.placements!.find((placement) => placement.slot === 'headline')!.box.y).toBeCloseTo(0.7, 5)
      })
    })

    it('a body that moved clear of the headline is not lifted off again: only one with no room to move is (ENG-2388)', async () => {
      const { headlineRoomForLines } = await import('@/lib/content/render-html-carousel')
      const { resolveCarouselCopySlots } = await import('@/lib/content/carousel-copy-fit')
      const at = (bodyY: number, bodyLines: number, liftOffBody?: number) => {
        const profile = set({ ...headlineSlot(bodyY - 0.11, 0.11), maxLines: 3 }, { ...bodySlot(bodyY), box: { x: 0.08, y: bodyY, width: 0.84, height: 0.1 } })
        const base = resolveCarouselCopySlots(profile as never, { position: 2, kind: 'news' }, { canvas: { width: 1080, height: 1350 } })
        const room = headlineRoomForLines(base, { body: BODY, eyebrow: undefined, secondaryBody: undefined }, 1350, { headlineLines: 3, bodyLines }, { keepBodyInside: true, ...(liftOffBody ? { liftOffBody } : {}) })!
        return { headline: room.safeArea.slots.headline.box, body: room.safeArea.slots.body.box }
      }
      expect(at(0.7, 2, 0.04)).toEqual(at(0.7, 2))
      const [held, lifted] = [at(0.87, 4), at(0.87, 4, 0.03)]
      expect(lifted.body).toEqual(held.body)
      expect(lifted.headline.height).toBeCloseTo(held.headline.height, 6)
      expect(lifted.body.y - lifted.headline.y - lifted.headline.height).toBeCloseTo(0.03, 6)
    })

    it('a headline past its box over nothing is drawn exactly as before', async () => {
      const slide = await compose(set(...slots(0.8)), { keepBody: false })
      expect(slide.metrics.headline).toMatchObject({ fontSizePx: 64, lines: 3 })
      expect(slide.box.height).toBeCloseTo(0.11, 5)
      expect(slide.call.safeArea.slots.body.box.y).toBeCloseTo(0.8, 5)
      expect(slide.headline.bottom).toBeLessThanOrEqual(slide.body.top)
    })
  })

  it('keptTypeFloorPx: 85% of each slot\'s size, never under the readable minimum', async () => {
    const { keptTypeFloorPx } = await import('@/lib/content/render-html-carousel')
    const slots = (headline: number, body: number) => ({
      archetype: { headingSizePx: 54 },
      headline: { typography: { sizePx: headline } },
      body: { typography: { sizePx: body } },
      safeArea: { slots: { headline: { budget: { minFontSizePx: 32 } }, body: { budget: { minFontSizePx: 24 } } } },
    }) as never
    expect(keptTypeFloorPx(slots(88, 34))).toEqual({ headline: 75, body: 29 })
    expect(keptTypeFloorPx(slots(36, 26))).toEqual({ headline: 32, body: 24 })
  })
})
