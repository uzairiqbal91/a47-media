// @vitest-environment node
// jsdom is a separate realm: the typed array @vercel/og hands to sharp fails sharp's input check
// (see hero-render.smoke.test.ts, which documents the same artifact). Production is plain Node.
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { composeSatoriCarouselSlide, DEFAULT_LAYERED_LOGO_BOX, layoutSatoriSlideText } from './carousel-satori-compositor'
import { registerUploadedHeadingFont } from './carousel-satori-fonts'
import { hasOverlayFont } from './overlay-text-layer'
import type { CarouselSlideArchetype, CarouselTextSlotContract } from './carousel-style-profile'

const W = 540
const H = 675

const archetype = {
  id: 'cover', role: 'cover', mediaMode: 'full_bleed', imageHeightPercent: 0, imageInsetPx: 0,
  imageRadiusPx: 0, textAlign: 'left', contentTopGapPx: 16, backgroundTreatment: 'solid',
  headingFamily: 'sans', headingWeight: 700, headingUppercase: false, headingSizePx: 40,
  headingLineHeight: 1.1, bodyWeight: 500, gradientAnchorXPercent: 50, gradientAnchorYPercent: 100,
  gradientRadiusPercent: 80, gradientOpacity: 0.5,
  slots: {} as never, colors: { background: '#101418', foreground: '#ffffff', accent: '#4fd1b5' },
} as unknown as CarouselSlideArchetype

function slot(overrides: Partial<CarouselTextSlotContract> = {}): CarouselTextSlotContract {
  return {
    presence: 'required',
    box: { x: 0.08, y: 0.62, width: 0.84, height: 0.2 },
    align: 'left', verticalAlign: 'top',
    targetLines: 2, minLines: 1, maxLines: 3, minWords: 1, maxWords: 40,
    overflow: 'rewrite',
    ...overrides,
  } as CarouselTextSlotContract
}

const theme = { background: '#101418', foreground: '#ffffff', accent: '#4fd1b5' }

describe('composeSatoriCarouselSlide', () => {
  it('renders headline with a colored highlight run, body, and returns both composite and clean bg', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Why Gold Rises When the Dollar Falls', body: 'A five-decade inverse relationship.', highlightPhrase: 'Dollar Falls' },
      archetype, headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme, width: W, height: H,
    })
    const meta = await sharp(result.composite).metadata()
    expect([meta.width, meta.height]).toEqual([W, H])
    expect(result.metrics.headline!.lines).toBeGreaterThan(0)
    expect(result.metrics.body!.lines).toBeGreaterThan(0)
    expect(result.metrics.highlightRun).toBe('rendered')
    // The clean background must NOT contain the text — composite and bg differ.
    expect(Buffer.compare(result.composite, result.background)).not.toBe(0)
  })

  it('centered slots fall back to whole-headline color instead of mis-positioned runs', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold and the Dollar', highlightPhrase: 'Dollar' },
      archetype, headlineSlot: slot({ align: 'center' }), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    expect(result.metrics.highlightRun).toBe('fallback_whole_headline')
  })

  it('shrinks then truncates copy that cannot fit the slot, and records it', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'An extremely long headline that keeps going well past any reasonable slot capacity for a single line' },
      archetype, headlineSlot: slot({ maxLines: 1, targetLines: 1 }), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    expect(result.metrics.headline!.truncated).toBe(true)
    expect(result.metrics.headline!.fitScale).toBeLessThan(1)
  })

  it('composites a logo at measured aspect inside the Canva export box', async () => {
    const wideLogo = await sharp({ create: { width: 400, height: 80, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const withLogo = await composeSatoriCarouselSlide({
      slide: { headline: 'Headline' }, archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H, logo: wideLogo, logoBox: DEFAULT_LAYERED_LOGO_BOX,
    })
    const raw = await sharp(withLogo.composite).raw().toBuffer({ resolveWithObject: true })
    const px = (x: number, y: number) => {
      const i = (y * raw.info.width + x) * raw.info.channels
      return [raw.data[i], raw.data[i + 1], raw.data[i + 2]]
    }
    const left = Math.round(DEFAULT_LAYERED_LOGO_BOX.x * W)
    const top = Math.round(DEFAULT_LAYERED_LOGO_BOX.y * H)
    expect(px(left + 4, top + 4)[0]).toBeGreaterThan(200)
    expect(px(left + 4, top + 4)[1]).toBeLessThan(80)
    expect(px(left + 4, top + 40)[0]).toBeLessThan(120)
  })

  it('empty copy renders background-only without throwing', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: '' }, archetype, headlineSlot: slot(), bodySlot: slot(),
      theme, width: W, height: H,
    })
    expect(result.metrics.headline).toBeNull()
    expect(result.metrics.body).toBeNull()
    expect((await sharp(result.composite).metadata()).width).toBe(W)
  })
})

describe('U2 — brand fonts', () => {
  it('condensed archetype typesets Bebas, sans body typesets Montserrat — recorded in fontsUsed', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold Explainer', body: 'Body copy.' },
      archetype: { ...archetype, headingFamily: 'condensed_sans' } as never,
      headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.86, width: 0.84, height: 0.1 } }),
      theme, width: W, height: H,
    })
    expect(result.metrics.fontsUsed.headline).toBe('Bebas Neue')
    expect(result.metrics.fontsUsed.body).toBe('Montserrat')
    expect(result.metrics.uploadedFont).toBe('absent')
  })

  it('an unusable uploaded font is REPORTED and falls back to the category face', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold Explainer' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme: {
        ...theme,
        headingFontDataUrl: 'data:font/woff2;base64,AAAA',
        headingFontResolvedName: 'ClientFace',
        fontProvenance: { heading: { source: 'workspace_upload' } as never },
      },
      width: W, height: H,
    })
    expect(result.metrics.uploadedFont).toBe('unusable')
    expect(result.metrics.fontsUsed.headline).toBe('Montserrat')
  })

  it('does not register bundled Newsreader-Variable into the shared overlay cache', () => {
    const dataUrl = `data:font/ttf;base64,${Buffer.alloc(32).toString('base64')}`
    const result = registerUploadedHeadingFont(dataUrl, 'Newsreader', {
      variable: true,
      source: 'bundled',
    })
    expect(result).toEqual({ status: 'absent' })
    expect(hasOverlayFont('Newsreader')).toBe(false)
    const laidOut = layoutSatoriSlideText({
      slide: { headline: 'Serif Headline' },
      archetype: { ...archetype, headingFamily: 'serif' } as never,
      headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme: {
        ...theme,
        headingFontDataUrl: dataUrl,
        headingFontResolvedName: 'Newsreader',
        headingFontVariable: true,
        fontProvenance: { heading: { source: 'bundled' } as never },
      },
      width: W, height: H,
    })
    expect(laidOut.metrics.uploadedFont).toBe('absent')
    expect(laidOut.metrics.fontsUsed.headline).toBe('Montserrat')
  })

  it('a variable workspace upload is unusable and does not join the cache', () => {
    const dataUrl = `data:font/ttf;base64,${Buffer.alloc(32).toString('base64')}`
    const result = registerUploadedHeadingFont(dataUrl, 'ClientVariable', {
      variable: true,
      source: 'workspace_upload',
    })
    expect(result).toEqual({ status: 'unusable' })
    expect(hasOverlayFont('ClientVariable')).toBe(false)
  })

  it('concurrent renders with different families do not corrupt the glyph cache (mutex)', async () => {
    const render = (family: string) => composeSatoriCarouselSlide({
      slide: { headline: 'Concurrent Render Test' },
      archetype: { ...archetype, headingFamily: family } as never,
      headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    const results = await Promise.all([render('condensed_sans'), render('serif'), render('heavy_sans'), render('sans')])
    expect(results).toHaveLength(4)
    for (const r of results) expect(r.metrics.headline!.lines).toBeGreaterThan(0)
  })
})
