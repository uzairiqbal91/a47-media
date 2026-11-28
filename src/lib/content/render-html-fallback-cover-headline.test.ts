import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { composeHtmlFallbackSlide } from '@/lib/content/render-html-carousel'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { photoSubjectBox } from '@/lib/content/carousel-satori-compositor'

/**
 * ENG-2430 (production Kettle & Co `7cda50fe`, 27 Nov) — a cover whose photo window failed fell back to the plain
 * template, and its ten-word headline was cut to "KETTLE" at the kept size; the logo badge sat on the can. Andre:
 * shrink the whole headline first, hold the slide when it still does not fit, and keep the logo off the product.
 * The real compose, nothing stubbed.
 */
const HEADLINE = 'KETTLE & CO SPECIALTY COLD BREW STARTS WITH SPECIALTY-GRADE BEANS'
const BODY = 'Specialty-grade beans.'

const headlineSlot = (box: { x: number; y: number; width: number; height: number }) => ({
  box, align: 'left', maxLines: 5, maxWords: 14, minLines: 1, minWords: 4, overflow: 'rewrite', presence: 'required',
  typography: { color: '#1a1a1a', family: 'sans', sizePx: 72, weight: 800, lineHeight: 1.1, letterSpacingEm: 0 }, targetLines: 3, verticalAlign: 'top',
})
const bodySlot = {
  box: { x: 0.08, y: 0.3, width: 0.5, height: 0.06 }, align: 'left', maxLines: 2, maxWords: 20, minLines: 1, minWords: 1, overflow: 'hide_optional', presence: 'optional',
  typography: { color: '#1a1a1a', family: 'sans', sizePx: 28, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 }, targetLines: 2, verticalAlign: 'top',
}

function contextFor(layout: { headlineBox: { x: number; y: number; width: number; height: number }; mediaBox: object; logoBox?: object }) {
  const entry = {
    source: 'reconciled_component_analysis', confidence: 0.95,
    headlineSlot: headlineSlot(layout.headlineBox), bodySlot, mediaBox: layout.mediaBox,
    logoSlot: { box: layout.logoBox ?? { x: 0.844, y: 0.036, width: 0.106, height: 0.087 }, confidence: 0.97 },
    overlayTreatments: [], warnings: [],
  }
  return {
    input: {
      runId: 'r', contentOutputId: 'o', width: 1080, height: 1350,
      theme: { background: '#f5e6d3', surface: '#ffffff', foreground: '#1a1a1a', muted: '#888888', accent: '#d2691e', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Kettle & Co' },
      styleProfile: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, referenceKind: 'reference_set', referenceCount: 2,
        referenceSequence: [{ position: 1, slideClass: 'cover', layout: entry }, { position: 2, slideClass: 'content', layout: entry }],
      },
      slides: [],
    } as unknown as CarouselRenderInput,
  } as never
}

async function compose(layout: Parameters<typeof contextFor>[0], options: { position?: number; logo?: boolean } = {}) {
  const photo = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#e07020' } }).png().toBuffer()
  const logo = options.logo ? await sharp({ create: { width: 200, height: 80, channels: 4, background: '#000000ff' } }).png().toBuffer() : undefined
  const slide = {
    position: options.position ?? 1, kind: options.position && options.position > 1 ? 'content' : 'cover', headline: HEADLINE, body: BODY,
    resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}`, asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo' },
  } as unknown as CarouselRenderSlide
  const result = await composeHtmlFallbackSlide({ context: contextFor(layout), slide, keepBody: true, ...(logo ? { logo } : {}) } as never)
  return { result, metrics: result.metrics! }
}

const WIDE = { headlineBox: { x: 0.08, y: 0.05, width: 0.5, height: 0.24 }, mediaBox: { x: 0.25, y: 0.45, width: 0.5, height: 0.5 } }

describe('a fallback cover keeps a real headline (ENG-2430)', () => {
  it('sets the whole headline smaller before it would cut it, down to the readable minimum', async () => {
    const { result, metrics } = await compose(WIDE)
    expect(result.composedCopy?.headline).toBe(HEADLINE)
    expect(metrics.headline!.truncated).toBe(false)
    expect(metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(32)
    expect(result.copyShortening ?? []).not.toContain('cover_headline_cut')
  })

  it('a box too small for the whole headline even at the readable minimum: drawn cut, and the slide is held', async () => {
    const { result } = await compose({ ...WIDE, headlineBox: { x: 0.08, y: 0.05, width: 0.2, height: 0.04 } })
    expect(result.composedCopy?.headline).not.toBe(HEADLINE)
    expect(result.copyShortening).toContain('cover_headline_cut')
  })

  it('review — a cover where nothing fits, not even one word, is still held', async () => {
    const { result } = await compose({ ...WIDE, headlineBox: { x: 0.08, y: 0.05, width: 0.04, height: 0.02 } })
    expect(result.copyShortening).toContain('cover_headline_cut')
  })

  it('review — a headline that ends on its own "…" and is drawn whole is not held', async () => {
    const photo = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#e07020' } }).png().toBuffer()
    const slide = {
      position: 1, kind: 'cover', headline: 'Something big is brewing…', body: BODY,
      resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}`, asset: { assetType: 'real_photo', reasonCode: 'brand_product_photo' },
    } as unknown as CarouselRenderSlide
    const result = await composeHtmlFallbackSlide({ context: contextFor(WIDE), slide, keepBody: true } as never)
    expect(result.composedCopy?.headline).toBe('Something big is brewing…')
    expect(result.copyShortening ?? []).not.toContain('cover_headline_cut')
  })

  it('an inner slide is unchanged: its words are cut at the kept size, and nothing holds it for that', async () => {
    const { result } = await compose({ ...WIDE, headlineBox: { x: 0.08, y: 0.05, width: 0.2, height: 0.04 } }, { position: 2 })
    expect(result.copyShortening ?? []).not.toContain('cover_headline_cut')
  })
})

describe('the logo badge keeps off the photo\'s subject (ENG-2430)', () => {
  it('the subject is the middle of the drawn photo, clear of a full page\'s top corners and bottom edge', () => {
    expect(photoSubjectBox({ x0: 0, y0: 0, x1: 1000, y1: 1000 })).toEqual({ x0: 200, y0: 150, x1: 800, y1: 850 })
  })

  it('review — over a photo that fills the page, the style\'s bottom-centre logo spot is kept', async () => {
    const masthead = { x: 0.43, y: 0.84, width: 0.14, height: 0.1 }
    const { metrics } = await compose({ ...WIDE, mediaBox: { x: 0, y: 0, width: 1, height: 1 }, logoBox: masthead }, { logo: true })
    expect(metrics.logo!.movedOffText).toBe(false)
    expect(metrics.logo!.box).toMatchObject(masthead)
  })

  it('a badge whose spot lands on the product moves to a clear place', async () => {
    // The reference's logo spot is bottom-centre, over the product photo (Kettle & Co: the badge on the can).
    const onProduct = { x: 0.43, y: 0.7, width: 0.14, height: 0.056 }
    const { metrics } = await compose({ ...WIDE, logoBox: onProduct }, { logo: true })
    expect(metrics.logo).toBeTruthy()
    expect(metrics.logo!.movedOffText).toBe(true)
    const subject = photoSubjectBox({ x0: 0.25 * 1080, y0: 0.45 * 1350, x1: 0.75 * 1080, y1: 0.95 * 1350 })
    const box = metrics.logo!.box
    const overlaps = box.x * 1080 < subject.x1 && (box.x + box.width) * 1080 > subject.x0 && box.y * 1350 < subject.y1 && (box.y + box.height) * 1350 > subject.y0
    expect(overlaps).toBe(false)
  })
})
