// @vitest-environment node
/**
 * ENG-2229 (Andre, 21 Nov) — the deck layout sets each slide in its own style-set template: the words in the template's
 * boxes at exactly the deck's sizes, the template's alignment and capitals, the photo where the template puts it.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { resolveCarouselCopySlots } from './carousel-copy-fit'
import type { CarouselRenderInput, CarouselRenderSlide } from './carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from './carousel-style-profile'
import { composeDeckTemplateSlide, deckBodyWidened, drawnCrossings, measureDeckTemplateSlide, type HtmlCarouselContext } from './render-html-carousel'

const theme = {
  background: '#101418', surface: '#1b2026', foreground: '#ffffff', muted: '#9aa3ad', accent: '#f2c230',
  headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
}
const context = {
  input: {
    runId: 'run-deck', contentOutputId: 'output-deck', width: 1080, height: 1350,
    theme, styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE, slides: [],
  } as unknown as CarouselRenderInput,
} as unknown as HtmlCarouselContext

const slide = (overrides: Partial<CarouselRenderSlide> = {}): CarouselRenderSlide => ({
  position: 2,
  kind: 'news',
  headline: 'Selectors meet on Monday',
  body: 'They will name a new number four for the England tour.',
  asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
  ...overrides,
} as CarouselRenderSlide)

const photo = () => sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#4a6b8a' } }).png().toBuffer()

describe('ENG-2229 — the size search measures each slide in its own template box', () => {
  it('a short headline fits its box at the minimum; a very long one does not fit at the top size', () => {
    expect(measureDeckTemplateSlide({ context, slide: slide(), hasPicture: true, headlinePx: 48, bodyPx: 28 })).toEqual({ headline: true, body: true })
    const long = slide({ headline: 'Selectors weigh a younger batting order for the England tour after a summer of collapses and injuries across the whole top order' })
    expect(measureDeckTemplateSlide({ context, slide: long, hasPicture: true, headlinePx: 88, bodyPx: 28 }).headline).toBe(false)
  })
})

describe('ENG-2229 — a deck slide is drawn in its template at exactly the deck\'s sizes', () => {
  it('the headline and body sit in the template\'s own boxes, at the sizes asked for, aligned as the template is', async () => {
    const input = slide({ resolvedImageUrl: 'data:image/png;base64,AA==' })
    const { result, fit } = await composeDeckTemplateSlide({ context, slide: input, picture: await photo(), headlinePx: 56, bodyPx: 30 })
    expect(fit).toBe('deck_size')
    expect(result.metrics?.headline?.fontSizePx).toBe(56)
    expect(result.metrics?.body?.fontSizePx).toBe(30)
    expect(result.metrics?.headline?.truncated).toBe(false)
    const slots = resolveCarouselCopySlots(DEFAULT_CAROUSEL_STYLE_PROFILE, input, { canvas: { width: 1080, height: 1350 } })
    const headlineLines = (result.textItems ?? []).filter((item) => item.slot === 'headline')
    expect(headlineLines.length).toBeGreaterThan(0)
    const box = slots.headline.box
    for (const line of headlineLines) {
      // Each headline line starts inside the template's headline column, and sits in its vertical band (with room
      // the template may make below it, never above it).
      expect(line.align).toBe(slots.headline.align === 'center' ? 'center' : slots.headline.align === 'right' ? 'right' : 'left')
      expect(line.baseline / 1350).toBeGreaterThanOrEqual(box.y - 0.02)
    }
    expect(result.textItems?.some((item) => item.slot === 'body')).toBe(true)
  })

  it('a slide with no picture, on a template that has a picture box, takes the plain page at the same sizes', async () => {
    // The default style set's cover template holds a photo (`top_panel`); its inside slides are text cards.
    const { result } = await composeDeckTemplateSlide({ context, slide: slide({ position: 1, kind: 'cover', body: 'A short standfirst under the cover headline.' }), headlinePx: 56, bodyPx: 30 })
    expect(result.textOnlyPage).toBe(true)
    expect(result.metrics?.headline?.fontSizePx).toBe(56)
    expect(result.metrics?.body?.fontSizePx).toBe(30)
  })

  it('a dim highlight on the slide is never shipped dim', async () => {
    const olive = { ...context, input: { ...context.input, theme: { ...theme, accent: '#7c7a3a' } } } as unknown as HtmlCarouselContext
    const dark = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#14161a' } }).png().toBuffer()
    const { result } = await composeDeckTemplateSlide({
      context: olive, slide: slide({ headline: 'Euro 2016 victory', highlightPhrase: 'Euro 2016', resolvedImageUrl: 'data:image/png;base64,AA==' }),
      picture: dark, headlinePx: 56, bodyPx: 30,
    })
    expect(result.metrics?.colorsUsed.headlineEmphasisContrast).toBeGreaterThanOrEqual(4.5)
  })

  it('staging — words that cannot take their template box are never shrunk under the minimum or cut', async () => {
    // A headline far too long for the template's box, at a large deck size: the slide falls back to the minimum,
    // then lets the words run past the template's other areas, before any shrinking or cutting.
    const input = slide({
      headline: 'Ronaldo ends a twenty-three year international career with Portugal after a record number of caps and goals',
      body: 'He announced the end of his international career in November 2026, after 23 years representing Portugal at five World Cups.',
      resolvedImageUrl: 'data:image/png;base64,AA==',
    })
    const { result, fit } = await composeDeckTemplateSlide({
      context, slide: input, picture: await photo(), headlinePx: 88, bodyPx: 40, floor: { headlinePx: 48, bodyPx: 28 },
    })
    expect(fit).not.toBe('template_own')
    expect(result.metrics?.headline?.truncated).toBe(false)
    expect(result.metrics?.body?.truncated).toBe(false)
    expect(result.metrics!.headline!.fontSizePx).toBeGreaterThanOrEqual(48)
    expect(result.metrics!.body!.fontSizePx).toBeGreaterThanOrEqual(28)
    expect(result.drawnCopy).toBeUndefined()
    // Review — never over other words, the logo or past the safe area (only the template's photo may be covered).
    const crossings = [...drawnCrossings(result.metrics!, { width: 1080, height: 1350 }, (region) => region.kind === 'media' && region.id === 'media').keys()]
    expect(crossings.filter((key) => key.startsWith('text:') || key.startsWith('ink:') || key.endsWith('outside_safe_area'))).toEqual([])
  })
})

describe('ENG-2229 staging (Torchlight 10) — a body column made for small type is widened, not shrunk', () => {
  const safeArea = { x: 0.06, y: 0.05, width: 0.88, height: 0.9 }
  type Box = { x: number; y: number; width: number; height: number }
  const slots = (align: 'left' | 'right' | 'center', body: Box, extra: { regions?: Array<{ kind: string; id: string; box: Box }>; headline?: Box } = {}) => {
    const headline = extra.headline ?? { x: 0.1, y: 0.2, width: 0.7, height: 0.1 }
    const budget = { maxLines: 3, maxWords: 10, maxCharacters: 60 }
    return {
      headline: { box: headline },
      body: { align, box: body },
      safeArea: { safeArea, protectedRegions: extra.regions ?? [], slots: { headline: { box: headline }, body: { box: body, requestedBox: body, budget } } },
    } as never
  }
  type Widened = { body: { box: Box }; safeArea: { slots: { body: { box: Box; requestedBox: Box; budget: { maxCharacters: number } } } } }
  const narrow = { x: 0.6, y: 0.7, width: 0.25, height: 0.08 }
  it('right-aligned: widens to the headline\'s width keeping its right edge', () => {
    const out = deckBodyWidened(slots('right', narrow)) as unknown as Widened
    expect(out.body.box.width).toBeCloseTo(0.7)
    expect(out.body.box.x + out.body.box.width).toBeCloseTo(0.85)
    expect(out.safeArea.slots.body.requestedBox).toEqual(out.safeArea.slots.body.box)
    expect(out.safeArea.slots.body.budget.maxCharacters).toBeGreaterThan(60)
  })
  it('left-aligned: keeps its left edge until the safe area stops it, then is pushed in', () => {
    const out = deckBodyWidened(slots('left', narrow)) as unknown as Widened
    expect(out.body.box.width).toBeCloseTo(0.7)
    expect(out.body.box.x).toBeCloseTo(safeArea.x + safeArea.width - 0.7)
  })
  it('centred: grows both ways about its centre', () => {
    const out = deckBodyWidened(slots('center', { x: 0.375, y: 0.7, width: 0.25, height: 0.08 })) as unknown as Widened
    expect(out.body.box.x + out.body.box.width / 2).toBeCloseTo(0.5)
  })
  it('stops short of a logo it did not touch; never widens onto it', () => {
    const logo = { kind: 'logo', id: 'logo', box: { x: 0.1, y: 0.7, width: 0.12, height: 0.06 } }
    const out = deckBodyWidened(slots('right', narrow, { regions: [logo] })) as unknown as Widened
    expect(out).not.toBeNull()
    expect(out.body.box.x).toBeGreaterThanOrEqual(logo.box.x + logo.box.width - 0.01)
    expect(out.body.box.width).toBeGreaterThan(narrow.width)
  })
  it('a body already that wide is left as the template draws it', () => {
    expect(deckBodyWidened(slots('left', { x: 0.1, y: 0.7, width: 0.8, height: 0.1 }))).toBeNull()
  })
})
