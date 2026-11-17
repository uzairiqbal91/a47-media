// @vitest-environment node
// jsdom's typed arrays fail sharp's input check (see carousel-satori-compositor.test.ts); production is Node.
/**
 * ENG-866 — a layered (real-photos) slide is never dropped, or clipped, for copy that its own words
 * can fit.
 *
 * Production, 30 days to 28 Sept 2026: 9 of 43 layered decks lost a slide to copy fit (7 covers, 2
 * `screenshot_card` slides). The three since ENG-760's shortener shipped all failed the same way —
 * the words were inside the slot's caps (or the rewriter made them worse), but a word was wider than
 * the box, and the compositor shrinks only for line count, never for a clipped word:
 *
 * - `bbc11a3e` (andre-trungphan (test), "Carousel · 23 Jul" collage): cover "Paramount wins", 2 of
 *   3 words and 14 of 18 characters, set in capitals at 88px in a 349px box → "PARA…" / "WINS".
 * - `8686f93b`: slide 4 (`screenshot_card`), 2 words / 13 characters / 1 line. The writer's "More
 *   Coming" fitted smaller; the rewriter replaced it with "Neighborhood Scale" (18 characters).
 *
 * The geometry below is those slides', read from the production render records.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { layoutSatoriSlideText, type ComposeSatoriSlideParams } from '@/lib/content/carousel-satori-compositor'
import {
  carouselBodyFallbackCandidates,
  carouselHeadlineFallbackCandidates,
  carouselHeadlineMaxWordLetters,
  carouselLayeredWordLengthRule,
  compileCarouselGenerationCopyContracts,
  fitCarouselCopyWithFallback,
  resolveCarouselCopySlots,
  rewriteCarouselCopyToFit,
  type CarouselFallbackCopy,
} from '@/lib/content/carousel-copy-fit'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  resolveCarouselReferenceEntry,
  type CarouselSlideArchetype,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'
import {
  buildCarouselQaSnapshot,
  carouselQaHasHardBlocker,
  COPY_FIT_FALLBACK_USED_CODE,
} from '@/lib/content/carousel-qa-snapshot'

const W = 1080
const H = 1350
const theme = { background: '#e6dec9', foreground: '#060605', accent: '#060605' }

// ── Production `bbc11a3e`, slide 1 ──────────────────────────────────────────────────────────────
const coverCollage = {
  id: 'cover-collage', role: 'cover', mediaMode: 'top_panel', imageHeightPercent: 68, imageInsetPx: 0,
  imageRadiusPx: 0, textAlign: 'center', contentTopGapPx: 24, backgroundTreatment: 'solid',
  headingFamily: 'heavy_sans', headingWeight: 800, headingUppercase: true, headingSizePx: 68,
  headingLineHeight: 0.95, bodyWeight: 700, gradientAnchorXPercent: 50, gradientAnchorYPercent: 50,
  gradientRadiusPercent: 50, gradientOpacity: 0,
  colors: { accent: '#060605', background: '#e6dec9', foreground: '#060605' },
  slots: {
    headline: {
      presence: 'forbidden', box: { x: 0.1, y: 0.42, width: 0.8, height: 0.18 }, align: 'left', verticalAlign: 'center',
      targetLines: 2, minLines: 1, maxLines: 2, minWords: 2, maxWords: 6, overflow: 'fit',
    },
    body: {
      presence: 'required', box: { x: 0.14, y: 0.82, width: 0.55, height: 0.1 }, align: 'left', verticalAlign: 'top',
      targetLines: 3, minLines: 2, maxLines: 4, minWords: 10, maxWords: 24, overflow: 'fit',
    },
  },
} as unknown as CarouselSlideArchetype

const COVER_PROFILE = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  slideArchetypes: [...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes, coverCollage],
  referenceSequence: [{
    position: 1,
    archetypeId: 'cover-collage',
    layout: {
      source: 'reconciled_component_analysis' as const,
      confidence: 0.92,
      warnings: [],
      mediaBox: { x: 0.083, y: 0.051, width: 0.844, height: 0.724 },
      headlineSlot: {
        presence: 'required' as const, box: { x: 0.237, y: 0.388, width: 0.323, height: 0.117 }, align: 'center' as const,
        verticalAlign: 'center' as const, targetLines: 1, minLines: 1, maxLines: 2, minWords: 1, maxWords: 1, observedWords: 1,
        overflow: 'fit' as const, typography: { family: 'serif' as const, sizePx: 88, weight: 700, lineHeight: 1, letterSpacingEm: 0, color: '#ffffff' },
      },
      bodySlot: {
        presence: 'required' as const, box: { x: 0.138, y: 0.846, width: 0.518, height: 0.065 }, align: 'left' as const,
        verticalAlign: 'top' as const, targetLines: 3, minLines: 2, maxLines: 4, minWords: 13, maxWords: 14, observedWords: 14,
        overflow: 'fit' as const, typography: { family: 'sans' as const, sizePx: 21, weight: 700, lineHeight: 1.3, letterSpacingEm: 0.02, color: '#3d3731' },
      },
    },
  }],
} as unknown as CarouselStyleProfile
const COVER_SLIDE = { position: 1, kind: 'cover' as const, styleArchetypeId: 'cover-collage', styleArchetypeRole: 'cover' as const }
const COVER_BODY = 'Warner Bros. Discovery drew competing bids from Paramount, Netflix and Comcast. Now Paramount has the deal.'

// ── Production `8686f93b`, slide 4 (`screenshot_card`) ─────────────────────────────────────────
const CARD_PROFILE = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [{
    position: 4,
    archetypeId: 'screenshot-card',
    layout: {
      source: 'reconciled_component_analysis' as const,
      confidence: 0.94,
      warnings: [],
      headlineSlot: {
        presence: 'required' as const, box: { x: 0.081, y: 0.118, width: 0.265, height: 0.045 }, align: 'left' as const,
        verticalAlign: 'top' as const, targetLines: 1, minLines: 1, maxLines: 2, minWords: 2, maxWords: 6, observedWords: 2,
        overflow: 'fit' as const, typography: { family: 'condensed_sans' as const, sizePx: 52, weight: 800, lineHeight: 1, letterSpacingEm: 0.02, color: '#000000' },
      },
      bodySlot: {
        presence: 'required' as const, box: { x: 0.085, y: 0.179, width: 0.555, height: 0.171 }, align: 'left' as const,
        verticalAlign: 'top' as const, targetLines: 6, minLines: 3, maxLines: 8, minWords: 15, maxWords: 50, observedWords: 38,
        overflow: 'fit' as const, typography: { family: 'sans' as const, sizePx: 21, weight: 400, lineHeight: 1.25, letterSpacingEm: 0, color: '#1a1a1a' },
      },
    },
  }],
} as unknown as CarouselStyleProfile
const CARD_SLIDE = { position: 4, kind: 'decode' as const, styleArchetypeId: 'screenshot-card', styleArchetypeRole: 'screenshot_card' as const }
const CARD_BODY = 'Nine community malls opening through 2027 bring retail closer to residents. Le Meryeme debuts two locations late 2026 in Liwan and The Villa.'

type Fixture = { profile: CarouselStyleProfile; slide: typeof COVER_SLIDE | typeof CARD_SLIDE }
const COVER: Fixture = { profile: COVER_PROFILE, slide: COVER_SLIDE }
const CARD: Fixture = { profile: CARD_PROFILE, slide: CARD_SLIDE }

/** The slots and compose params exactly as `renderHtmlCarouselForRun` builds them for this slide. */
function setUp(fixture: Fixture, copy: CarouselFallbackCopy) {
  const slots = resolveCarouselCopySlots(fixture.profile, fixture.slide, {
    copySample: `${copy.headline} ${copy.body ?? ''}`,
    canvas: { width: W, height: H },
  })
  const params: ComposeSatoriSlideParams = {
    slide: { ...copy, eyebrow: '' },
    archetype: slots.archetype,
    headlineSlot: slots.headline,
    bodySlot: slots.body,
    theme,
    width: W,
    height: H,
    referenceLayout: resolveCarouselReferenceEntry(fixture.profile, fixture.slide)?.layout,
    safeArea: slots.safeArea,
  }
  const layout = async (trial: CarouselFallbackCopy, fitFloorPx: ComposeSatoriSlideParams['fitFloorPx']) =>
    (await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...trial }, fitFloorPx })).metrics
  return { slots, params, layout }
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length

describe('the replayed slots carry production’s budgets', () => {
  it('the collage cover: required, 3 words, 18 characters, 2 lines, readable minimum 32px', () => {
    const { slots } = setUp(COVER, { headline: 'Paramount wins', body: COVER_BODY })
    expect(slots.headline).toMatchObject({ presence: 'required', maxWords: 3, maxCharacters: 18, maxLines: 2 })
    expect(slots.safeArea.slots.headline.budget.minFontSizePx).toBe(32)
    expect(slots.archetype.headingUppercase).toBe(true)
  })

  it('the screenshot card: required, 2 words, 13 characters, 1 line, readable minimum 32px', () => {
    const { slots } = setUp(CARD, { headline: 'Neighborhood Scale', body: CARD_BODY })
    expect(slots.archetype.role).toBe('screenshot_card')
    expect(slots.headline).toMatchObject({ presence: 'required', maxWords: 2, maxCharacters: 13, maxLines: 1 })
    expect(slots.safeArea.slots.headline.budget.minFontSizePx).toBe(32)
  })
})

describe('ROOT CAUSE: the ordinary layout clips a word too wide for the box and never shrinks for it', () => {
  it('"Paramount wins" is clipped at 88px on the cover — the render that withheld production’s cover', async () => {
    const { params } = setUp(COVER, { headline: 'Paramount wins', body: COVER_BODY })
    const laid = await layoutSatoriSlideText(params)
    expect(laid.metrics.headline).toMatchObject({ truncated: true, fontSizePx: 88 })
    expect(laid.metrics.safeArea?.violations.map((violation) => violation.code)).toContain('text_clipped')
  })
})

describe('the cover (3 words, 18 characters) is rendered with a fallback that fits — never dropped', () => {
  it('the slide’s own "Paramount wins", set smaller: unclipped, at least 32px, inside the caps', async () => {
    const current = { headline: 'Paramount wins', body: COVER_BODY, highlightPhrase: 'Paramount' }
    const { slots, params, layout } = setUp(COVER, current)
    const fitted = await fitCarouselCopyWithFallback({
      current,
      planned: [current],
      slots,
      overflow: { headline: true, body: false },
      layout,
    })
    expect(fitted).not.toBeNull()
    expect(fitted!.fallback).toEqual({ headline: 'smaller_type' })
    expect(fitted!.copy.headline).toBe('Paramount wins')
    expect(fitted!.copy.highlightPhrase).toBe('Paramount')
    expect(fitted!.fitFloorPx).toEqual({ headline: 32 })

    // The slide as it is then composed: nothing clipped, no smaller than the readable minimum.
    const laid = await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...fitted!.copy }, fitFloorPx: fitted!.fitFloorPx })
    // "PARAMOUNT" / "WINS" at 49px.
    expect(laid.metrics.headline).toMatchObject({ truncated: false, lines: 2, fontSizePx: 49 })
    const codes = laid.metrics.safeArea!.violations.map((violation) => violation.code)
    expect(codes).not.toContain('text_clipped')
    expect(codes).not.toContain('text_outside_safe_area')
    expect(laid.metrics.safeArea!.status).not.toBe('fail')
  })

  it('ENG-2133 — with a floor of 85% (75px) "smaller" stops there: one word wider than the box at 75px fits no candidate', async () => {
    const current = { headline: 'Paramount wins', body: COVER_BODY, highlightPhrase: 'Paramount' }
    const { slots, layout } = setUp(COVER, current)
    const floors: Array<number | undefined> = []
    const fitted = await fitCarouselCopyWithFallback({
      current,
      planned: [current],
      slots,
      overflow: { headline: true, body: false },
      layout: (trial, fitFloorPx) => {
        floors.push(fitFloorPx?.headline)
        return layout(trial, fitFloorPx)
      },
      floorPx: { headline: 75 },
    })
    // "PARAMOUNT" alone needs 49px in this 349px box: nothing is set smaller than 75px to reach it. The
    // template rescue then falls back to the readable minimum (the case above) rather than cut the word.
    expect(fitted).toBeNull()
    expect(floors.length).toBeGreaterThan(0)
    expect(floors.every((floor) => floor === 75)).toBe(true)
  })

  it('ENG-2133 — a floor under the readable minimum is never used: 32px stays the floor', async () => {
    const current = { headline: 'Paramount wins', body: COVER_BODY, highlightPhrase: 'Paramount' }
    const { slots, layout } = setUp(COVER, current)
    const fitted = await fitCarouselCopyWithFallback({
      current, planned: [current], slots, overflow: { headline: true, body: false }, layout, floorPx: { headline: 20 },
    })
    expect(fitted!.fitFloorPx).toEqual({ headline: 32 })
  })

  it('a long writer headline: a fitting headline of its own words, inside 3 words and 18 characters — never the keyword string', async () => {
    const writer = {
      headline: 'Paramount Skydance wins Warner Bros Discovery bidding war over Netflix',
      body: COVER_BODY,
      highlightPhrase: 'Paramount Skydance',
    }
    // What the render holds after two refused rewrites and ENG-760's cut to 3 words: 22 characters.
    const current = { headline: 'Paramount Skydance wins', body: COVER_BODY, highlightPhrase: 'Paramount Skydance' }
    const { slots, params, layout } = setUp(COVER, current)
    const fitted = await fitCarouselCopyWithFallback({
      current,
      planned: [current, writer],
      slots,
      overflow: { headline: true, body: false },
      layout,
    })
    expect(fitted).not.toBeNull()
    const headline = fitted!.copy.headline
    expect(words(headline)).toBeLessThanOrEqual(3)
    expect(headline.length).toBeLessThanOrEqual(18)
    expect(headline).not.toBe(writer.headline)
    expect(`${current.headline} ${writer.headline}`.toLowerCase()).toContain(headline.toLowerCase())
    expect(fitted!.fallback.headline).toBe('highlight_phrase')
    expect(headline).toBe('Paramount Skydance')
    const laid = await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...fitted!.copy }, fitFloorPx: fitted!.fitFloorPx })
    expect(laid.metrics.headline!.truncated).toBe(false)
    expect(laid.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(32)
  })

  it('never offers a headline over either cap, and never the over-cap original', () => {
    const current = { headline: 'NASA Webb telescope smallest brown dwarfs IC 348', body: '' }
    const candidates = carouselHeadlineFallbackCandidates({
      current,
      planned: [current],
      slot: { maxWords: 3, maxCharacters: 18 },
    })
    expect(candidates.length).toBeGreaterThan(0)
    for (const candidate of candidates) {
      expect(words(candidate.text)).toBeLessThanOrEqual(3)
      expect(candidate.text.length).toBeLessThanOrEqual(18)
      expect(candidate.text).not.toBe(current.headline)
      expect(current.headline.toLowerCase().startsWith(candidate.text.toLowerCase())).toBe(true)
      // A cut never ends on a dangling connective.
      expect(candidate.text).not.toMatch(/\b(?:and|of|the|to|in|for|with)$/i)
    }
  })
})

describe('a quotation headline is never cut (ENG-764)', () => {
  const QUOTE = '“We will not sell the studios”'

  it('only the whole quote is ever a candidate — no fragment, no highlight cut out of it', () => {
    const current = { headline: QUOTE, body: '', highlightPhrase: 'sell the studios' }
    const candidates = carouselHeadlineFallbackCandidates({ current, planned: [current], slot: { maxWords: 3, maxCharacters: 18 } })
    expect(candidates).toEqual([{ text: QUOTE, fallback: 'smaller_type', highlightPhrase: 'sell the studios' }])
  })

  it('a quote that fits in smaller type ships whole, over its word cap, at no less than 32px', async () => {
    const current = { headline: QUOTE, body: COVER_BODY }
    const { slots, params, layout } = setUp(COVER, current)
    const fitted = await fitCarouselCopyWithFallback({ current, planned: [current], slots, overflow: { headline: true, body: false }, layout })
    expect(fitted).not.toBeNull()
    expect(fitted!.copy.headline).toBe(QUOTE)
    expect(fitted!.fallback.headline).toBe('smaller_type')
    const laid = await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...fitted!.copy }, fitFloorPx: fitted!.fitFloorPx })
    expect(laid.metrics.headline).toMatchObject({ truncated: false, fontSizePx: 32 })
  })

  it('a quote too long for the box even at the minimum is withheld, never shipped as a fragment', async () => {
    const long = '“We will not sell the studios, the networks, or the streaming service to anyone this year”'
    const current = { headline: long, body: COVER_BODY }
    const { slots, layout } = setUp(COVER, current)
    const fitted = await fitCarouselCopyWithFallback({ current, planned: [current], slots, overflow: { headline: true, body: false }, layout })
    expect(fitted).toBeNull()
  })
})

describe('a headline that already fits is left alone', () => {
  it('lays out at its own size, unclipped — the renderer never reaches the fallback', async () => {
    const { params } = setUp(COVER, { headline: 'Deal done', body: COVER_BODY })
    const laid = await layoutSatoriSlideText(params)
    expect(laid.metrics.headline!.truncated).toBe(false)
    expect(laid.metrics.headline!.fontSizePx).toBe(88)
  })

  it('with nothing overflowing, the fallback returns nothing and calls no layout', async () => {
    const current = { headline: 'Deal done', body: COVER_BODY }
    const { slots } = setUp(COVER, current)
    const layout = vi.fn()
    expect(await fitCarouselCopyWithFallback({ current, planned: [current], slots, overflow: { headline: false, body: false }, layout })).toBeNull()
    expect(layout).not.toHaveBeenCalled()
  })

  it('without a fallback floor the ordinary layout is unchanged: line-count shrink to 0.7×, then clip', async () => {
    // 58px is where production `bec773a0` (same cover) stopped: 88 → 81 → 75 → 69 → 63 → 58.
    const { params } = setUp(COVER, { headline: 'Paramount Skydance wins the bid', body: COVER_BODY })
    const laid = await layoutSatoriSlideText(params)
    expect(laid.metrics.headline).toMatchObject({ truncated: true, fontSizePx: 58 })
  })
})

describe('the screenshot_card slot behaves the same way (production `8686f93b`, slide 4)', () => {
  it('the rewriter’s "Neighborhood Scale" (18 of 13 characters) gives way to the writer’s own "More Coming", set smaller', async () => {
    const current = { headline: 'Neighborhood Scale', body: CARD_BODY, highlightPhrase: 'Neighborhood Scale' }
    const planned = [{ headline: 'More Coming', body: CARD_BODY, highlightPhrase: 'More Coming' }]
    const { slots, params, layout } = setUp(CARD, current)
    expect((await layoutSatoriSlideText(params)).metrics.headline!.truncated).toBe(true)
    const fitted = await fitCarouselCopyWithFallback({ current, planned, slots, overflow: { headline: true, body: false }, layout })
    expect(fitted).not.toBeNull()
    expect(fitted!.copy.headline).toBe('More Coming')
    expect(fitted!.fallback.headline).toBe('planned_copy')
    const laid = await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...fitted!.copy }, fitFloorPx: fitted!.fitFloorPx })
    expect(laid.metrics.headline).toMatchObject({ truncated: false, lines: 1 })
    expect(laid.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(32)
  })

  it('with no planned copy to fall back on, its own leading word inside the caps', async () => {
    const current = { headline: 'Neighborhood Scale', body: CARD_BODY }
    const { slots, params, layout } = setUp(CARD, current)
    const fitted = await fitCarouselCopyWithFallback({ current, planned: [], slots, overflow: { headline: true, body: false }, layout })
    expect(fitted).not.toBeNull()
    expect(fitted!.copy.headline).toBe('Neighborhood')
    expect(fitted!.fallback.headline).toBe('shortened')
    const laid = await layoutSatoriSlideText({ ...params, slide: { ...params.slide, ...fitted!.copy }, fitFloorPx: fitted!.fitFloorPx })
    expect(laid.metrics.headline!.truncated).toBe(false)
    expect(laid.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(32)
  })
})

describe('a body that does not fit keeps complete sentences of its own', () => {
  it('offers only complete prose inside both caps, longest first', () => {
    const body = 'Paramount settled with the states. The deal still carries film-production and newsroom commitments, and a review.'
    const candidates = carouselBodyFallbackCandidates({
      current: { headline: 'x', body },
      planned: [],
      slot: { maxWords: 12, maxCharacters: 80 },
      completeProse: true,
    })
    expect(candidates[0]).toEqual({ text: 'Paramount settled with the states.', fallback: 'shortened' })
    for (const candidate of candidates) {
      expect(candidate.text).toMatch(/[.!?]$/)
      expect(words(candidate.text)).toBeLessThanOrEqual(12)
      expect(candidate.text.length).toBeLessThanOrEqual(80)
    }
  })
})

describe('the slide is flagged for review, not blocked', () => {
  const metadata = (metric: Record<string, unknown>) => ({
    layout_metrics: [{
      position: 1, headingFontLoaded: true, bodyFontLoaded: true, bodyBoldFontLoaded: true, accentFontLoaded: true,
      headlineSize: 49, supportingSize: 21, fitScale: 1, headlineAnchorOffset: 0, headlineLines: 2, bodyLines: 3,
      headlineOverflow: false, bodyOverflow: false, copyRewriteAttempts: 2, ...metric,
    }],
    asset_decisions: [{ position: 1, asset_type: 'real_photo', image_assigned: true, image_rendered: true }],
  })

  it('a fallback slide renders with `copy_fit_fallback_used`, needs review, and is no hard blocker', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-bbc11a3e', contentOutputId: 'out', phase: 'complete', expectedSlideCount: 1,
      imageUrls: ['https://example.com/slide-1.png'],
      renderMetadata: metadata({ copyFitStatus: 'rewrite_failed', copyFitReasons: [], copyFitFallback: { headline: 'smaller_type' } }),
    })
    expect(snapshot.slides[0].rendered).toBe(true)
    expect(snapshot.slides[0].reasonCodes).toContain(COPY_FIT_FALLBACK_USED_CODE)
    expect(snapshot.slides[0].status).toBe('needs_review')
    expect(snapshot.status).toBe('needs_review')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(false)
  })

  it('when nothing fits, the chat’s summary names the missing slide and why', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-bbc11a3e', contentOutputId: 'out', phase: 'complete', expectedSlideCount: 1,
      imageUrls: [''],
      renderMetadata: metadata({ copyFitStatus: 'blocked', copyFitReasons: ['headline_overfilled'], headlineOverflow: true }),
    })
    expect(snapshot.safeSummary).toMatch(/^Slide 1 \(the cover\) is missing: its headline does not fit the style's headline box, even in the smallest readable type/)
    expect(snapshot.safeSummary).toContain('Carousel render failed (0/1 slides available)')
    expect(carouselQaHasHardBlocker(snapshot)).toBe(true)
  })

  it('a slide withheld on another position is named by its number', () => {
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-8686f93b', contentOutputId: 'out', phase: 'complete', expectedSlideCount: 2,
      imageUrls: ['https://example.com/slide-1.png', ''],
      renderMetadata: {
        layout_metrics: [
          { position: 1, copyFitStatus: 'pass', copyFitReasons: [], headlineOverflow: false, bodyOverflow: false, fitScale: 1 },
          { position: 2, copyFitStatus: 'blocked', copyFitReasons: ['body_overfilled'], headlineOverflow: false, bodyOverflow: true, fitScale: 1 },
        ],
        asset_decisions: [],
      },
    })
    expect(snapshot.safeSummary).toMatch(/^Slide 2 is missing: its body text does not fit/)
    expect(snapshot.safeSummary).not.toContain('Slide 1')
  })
})

describe('budget up front: the writer is told a narrow headline box’s longest word', () => {
  it('the collage cover holds no word longer than 8 letters in capitals — "Paramount" (9) is over it', () => {
    const { slots } = setUp(COVER, { headline: 'Paramount wins', body: COVER_BODY })
    const letters = carouselHeadlineMaxWordLetters(slots)
    expect(letters).toBeDefined()
    expect(letters!).toBeLessThan('Paramount'.length)
    const rule = carouselLayeredWordLengthRule([{ position: 1, headline: { ...slots.headline, maxWordLetters: letters } }])
    expect(rule).toContain(`slide 1: no word longer than ${letters} letters`)
  })

  it('the contracts compiled for the writer carry it on the narrow slot only', () => {
    const [cover] = compileCarouselGenerationCopyContracts(COVER_PROFILE, 5)
    expect(cover.headline.maxWordLetters).toBeDefined()
    expect(carouselLayeredWordLengthRule(compileCarouselGenerationCopyContracts(COVER_PROFILE, 5))).toMatch(/^- NARROW HEADLINE BOXES \(slide 1: no word longer than \d+ letters\)/)
  })

  it('the default style’s wide boxes state nothing, so ordinary decks’ prompts are unchanged', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5)
    expect(contracts.every((contract) => contract.headline.maxWordLetters === undefined)).toBe(true)
    expect(carouselLayeredWordLengthRule(contracts)).toBe('')
  })

  it('the layered writer prompt carries the rule, inside the layered-only caps rule', () => {
    const source = readFileSync(join(__dirname, '../../automation/pipeline.ts'), 'utf8')
    expect(source).toContain('const layeredWordLengthRule = carouselLayeredWordLengthRule(generationCopyContracts)')
    const layeredRule = source.slice(source.indexOf('const layeredHardCapsRule = intent?.carouselRenderMethod === \'html_css\''))
    expect(layeredRule.slice(0, 1200)).toContain('${layeredWordLengthRule ?')
  })
})

describe('the layered render’s rewrites are told the longest word too; the deck pass is not', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    openRouterMock.mockResolvedValue(JSON.stringify({ headline: 'Deal done', body: COVER_BODY, highlightPhrase: '' }))
  })
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
    vi.restoreAllMocks()
  })

  const rewrite = (layered: boolean) => rewriteCarouselCopyToFit({
    slide: {
      ...COVER_SLIDE,
      headline: 'Paramount wins',
      body: COVER_BODY,
      asset: { assetType: 'real_photo', reasonCode: 'semantic_match' },
    } as never,
    metric: { headlineLines: 2, bodyLines: 3, fitScale: 1, headlineOverflow: true },
    profile: COVER_PROFILE,
    articleTitle: 'Paramount wins Warner Bros. Discovery',
    articleSummary: COVER_BODY,
    reasons: ['headline_overfilled'],
    siblingSlides: [],
    ...(layered ? { layered: true } : {}),
  })

  it('layered: the prompt states the limit', async () => {
    await rewrite(true)
    expect(openRouterMock.mock.calls[0][1]).toMatch(/- headline words: none longer than \d+ letters/)
  })

  it('deck pass (both render paths): the prompt is as before', async () => {
    await rewrite(false)
    expect(openRouterMock.mock.calls[0][1]).not.toContain('headline words: none longer than')
  })
})

describe('the layered renderer wires the fallback after the shortener', () => {
  const source = readFileSync(join(__dirname, '../render-html-carousel.ts'), 'utf8')
  const loop = source.slice(source.indexOf('export async function renderHtmlCarouselForRun('))

  it('runs only on a slot still clipped, and composes at the floor it fitted at', () => {
    const shortener = loop.indexOf('const shortened = shortenCarouselCopyToFit(slide, copySlots,')
    const fallback = loop.indexOf('const fitted = await fitCarouselCopyWithFallback({')
    expect(shortener).toBeGreaterThan(0)
    expect(fallback).toBeGreaterThan(shortener)
    expect(loop).toContain('if (fitUnresolved && (fallbackOverflow.headline || fallbackOverflow.body) && !requiredSlotEmpty())')
    expect(loop).toContain('...(fitFloorPx ? { fitFloorPx } : {}),')
    expect(loop).toContain('...(copyFitFallback ? { copy_fit_fallback: copyFitFallback } : {}),')
    expect(loop).toContain('layered: true,')
  })

  it('round 3, finding 3 — a cover whose words fit but whose box does not gets ONE shorter-headline rewrite, then smaller type', () => {
    const gate = loop.indexOf('if (!triedSmallerType && coverWordsFitButBoxDoesNot(slide, copySlots, lastReasons, metric)) {')
    const shorter = loop.indexOf('const shorter = await rewriteCarouselCopyRemembering(')
    const smaller = loop.indexOf("setSmallerByDesign = 'cover'")
    const rewrite = loop.indexOf('const rewritten = await rewriteCarouselCopyRemembering(')
    expect(gate).toBeGreaterThan(0)
    expect(shorter).toBeGreaterThan(gate)
    expect(smaller).toBeGreaterThan(shorter)
    expect(rewrite).toBeGreaterThan(smaller)
    const block = loop.slice(gate, rewrite)
    expect(block).toContain('if (!triedCoverRewrite && rewriteAttempts < 2 && !deadlineClose()) {')
    expect(block).toContain('carouselWordCount(shorter.headline) < carouselWordCount(slide.headline)')
    expect(block).toContain('carouselWordCount(shorter.headline) >= copySlots.headline.minWords')
    expect(block).toContain('.reasons.some(isCoverMeaningReason)')
    expect(block).toContain('onlySmallerType: true')
    expect(block).not.toContain('copyFitFallback =')
  })

  it('ENG-890 review 7 — the render-time rewrite reads the slide\'s stored job, the end card\'s "no facts" as the fallback', () => {
    expect(loop).toContain("const narrativeJob = storedJob || (endCardSlide ? END_CARD_NARRATIVE_JOB : '')")
    const rewrite = loop.slice(loop.indexOf('const rewritten = await rewriteCarouselCopyRemembering('))
    expect(rewrite.slice(0, 1_200)).toContain('...(narrativeJob ? { narrativeJob } : {}),')
  })

  it('ENG-890 review 14 / round 2 (4, 11) — fit reasons keep two real-box rewrites a slide; meaning-only rewrites skip what the deck pass tried and are capped per deck', () => {
    const gate = loop.slice(loop.indexOf('const fitRewrite'), loop.indexOf('const rewritten = await rewriteCarouselCopyRemembering('))
    expect(gate).toContain('const fitRewrite = lastReasons.some((reason) => !isCarouselMeaningReason(reason))')
    expect(gate).toContain('lastReasons.some((reason) => !deckTriedReasons.has(reason))')
    expect(gate).toContain('meaningRewritesUsed < RENDER_MEANING_REWRITES_PER_DECK')
    expect(loop).toContain('Date.now() + RENDER_REWRITE_MIN_REMAINING_MS > options.deadlineAt')
    expect(gate).toContain('if (rewriteAttempts >= 2 || (!fitRewrite && !meaningRewrite) || deadlineClose()) {')
    expect(gate).toContain('if (!fitRewrite) meaningRewritesUsed++')
    expect(source).toContain('export const RENDER_MEANING_REWRITES_PER_DECK = 3')
  })

  it('round 3, finding 7 — meaning reasons alone never block or fail a slide; no rewrite made, no "rewrite_failed"', () => {
    const gate = loop.slice(loop.indexOf('const fitRewrite'), loop.indexOf('const rewritten = await rewriteCarouselCopyRemembering('))
    expect(gate).toContain('if (fitRewrite) {')
    expect(gate).toContain(": rewriteAttempts > 0 ? 'rewrite_failed' : 'pass'")
    expect(loop).toContain("const unresolvedStatus = (): CarouselLayoutMetric['copyFitStatus'] => (rewriteAttempts > 0 ? 'rewrite_failed' : 'pass')")
    expect(loop).not.toContain("? 'blocked'\n            : 'rewrite_failed'")
    expect(loop).toContain('const meaningNotes = lastReasons.filter(isCarouselMeaningReason)')
    expect(loop).toContain('...(meaningNotes.length > 0 ? { meaning_notes: meaningNotes } : {}),')
    expect(loop).toContain('...(copyReviewNotes.length > 0 ? { copyReviewNotes } : {}),')
  })

  it('round 3, finding 8 — the deck pass\'s operator_claim_unsupported survives the render\'s re-judging', () => {
    expect(source).toContain("const DECK_PASS_ONLY_REASON_CODES = new Set(['operator_claim_unsupported'])")
    expect(loop).toContain('reason_codes: [...new Set<string>([...lastReasons, ...deckOnlyCodes])],')
    expect(loop).toContain('const copyReviewNotes = [...new Set<string>([...meaningNotes, ...deckOnlyCodes])]')
  })

  it('round 2, finding 3 — the layered render never takes the painted allowances', () => {
    expect(loop).toContain('const deckMeaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined')
  })

  it('round 3, findings 1 and 2 — the operator\'s words: the stored mark, only their field set smaller, kept whole and flagged, never cut', () => {
    expect(loop).toContain('readOperatorWordFields(storedPolicy.operator_fields)')
    expect(loop).toContain('const operatorOverflow = fieldsOverflowingTheirBox(copySlots, metric).filter(operatorField)')
    expect(loop).toContain("const overflow = { headline: operatorOverflow.includes('headline'), body: operatorOverflow.includes('body') }")
    expect(loop).toContain("copyShortening.push('operator_words_kept_over_box')")
    // Their overfill is the box's problem, their designed shrink is not `layout_scaled`, their kept
    // overflow never withholds the slide, and neither the shortener nor the fallback touches them.
    expect(loop).toContain("&& !(reason === 'headline_overfilled' && operatorField('headline'))")
    expect(loop).toContain("!(reason === 'layout_scaled' && scaledByDesign)")
    expect(loop).toContain('carouselCopyBlockingReasons(slide, lastReasons), blockingMetric(), {')
    // PR #1254 review, finding 7 — the same marks, plus which slide keeps its takeaway.
    expect(loop).toContain("shortenCarouselCopyToFit(slide, copySlots, { headline: operatorField('headline'), body: operatorField('body'), takeaway: finalStorySlide })")
    expect(loop).toContain("headline: Boolean(metric!.headlineOverflow) && !operatorField('headline'),")
    expect(loop).toContain("...(setSmallerByDesign === 'cover' ? { cover_set_smaller: true } : {}),")
  })

  it('ENG-890 review 8 and 15 (round 3, findings 4, 9 and 14) — the stored policy only; the fallback compose draws unpainted', () => {
    // PR #1254 review, round 2 finding 11 — plus the saved role of the deck's last slide.
    expect(source).toContain('const storedMeaning = readCarouselCopyMeaning(\n    carouselCopy.copy_meaning,\n    storedSlides.length,')
    expect(source).toContain('const copyMeaning: CarouselCopyMeaningPolicy | undefined = storedMeaning')
    expect(source).not.toContain('stampedLanguage')
    const fallback = source.slice(source.indexOf('export async function composeHtmlFallbackSlide('), source.indexOf('export async function renderHtmlCarouselForRun('))
    expect(fallback).toContain('const meaning = context.copyMeaning ? { ...context.copyMeaning, painted: false } : undefined')
    expect(fallback).toContain('...(meaning ? { meaning } : {}),')
    // ENG-1733 — the render's own style, its cover headline moved into an empty panel when it has one.
    expect(fallback).toContain('const styleProfile = coverHeadlineInEmptyPanel(context.input.styleProfile, slide) ?? context.input.styleProfile')
    expect(fallback).toContain('normalizeCarouselCopyForSlots(slide, styleProfile, meaning)')
  })

  it('round 3, finding 9 — the retry-slide routes hand the render their deadline', () => {
    const regenerate = readFileSync(join(__dirname, '../../../app/api/content-feed/[id]/regenerate-slide/route.ts'), 'utf8')
    expect(regenerate).toContain('const deadlineAt = Date.now() + maxDuration * 1_000')
    expect(regenerate).toContain('{ deadlineAt },')
    const paint = readFileSync(join(__dirname, '../../api/v1/start-content-paint.ts'), 'utf8')
    const slide = paint.slice(paint.indexOf('async function startSlide('))
    expect(slide.slice(0, 600)).toContain('deadlineAt: Date.now() + maxDurationSeconds * 1_000')
  })
})
