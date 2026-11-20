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
import { composeDeckTemplateSlide, measureDeckTemplateSlide, type HtmlCarouselContext } from './render-html-carousel'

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
    const { result, matched } = await composeDeckTemplateSlide({ context, slide: input, picture: await photo(), headlinePx: 56, bodyPx: 30 })
    expect(matched).toBe(true)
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
})
