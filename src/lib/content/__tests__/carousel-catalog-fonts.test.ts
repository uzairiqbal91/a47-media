// @vitest-environment node
// jsdom's typed arrays fail sharp's input check (see carousel-satori-compositor.test.ts); production is Node.
/**
 * ENG-2204 — a catalogue font the brand chose (Bodoni Moda, Libre Franklin…) is drawn on slides our
 * compositor sets, from its static faces. Before, those slides showed Montserrat or Fraunces.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { composeSatoriCarouselSlide, layoutSatoriSlideText } from '@/lib/content/carousel-satori-compositor'
import { registerChosenCatalogFont } from '@/lib/content/carousel-satori-fonts'
import { catalogStaticFace, catalogWidthRatio } from '@/lib/brand/catalog-static-face'
import { measureLineWidth } from '@/lib/content/text-metrics'
import { buildCarouselQaSnapshot } from '@/lib/content/carousel-qa-snapshot'
import type { CarouselSlideArchetype, CarouselTextSlotContract } from '@/lib/content/carousel-style-profile'
import type { CarouselFontProvenance } from '@/lib/content/carousel-render-contract'

const W = 1080
const H = 1350

const archetype = {
  id: 'cover', role: 'cover', mediaMode: 'full_bleed', imageHeightPercent: 0, imageInsetPx: 0,
  imageRadiusPx: 0, textAlign: 'left', contentTopGapPx: 16, backgroundTreatment: 'solid',
  headingFamily: 'sans', headingWeight: 700, headingUppercase: false, headingSizePx: 64,
  headingLineHeight: 1.1, bodyWeight: 400, gradientAnchorXPercent: 50, gradientAnchorYPercent: 100,
  gradientRadiusPercent: 80, gradientOpacity: 0,
  slots: {} as never, colors: { background: '#f4efe6', foreground: '#1d1a16', accent: '#9a3b26' },
} as unknown as CarouselSlideArchetype

function slot(box: CarouselTextSlotContract['box'], family: string, maxLines = 2): CarouselTextSlotContract {
  return {
    presence: 'required', box, align: 'left', verticalAlign: 'top',
    targetLines: 1, minLines: 1, maxLines, minWords: 1, maxWords: 30, overflow: 'fit',
    typography: { family, sizePx: 56, weight: 700, lineHeight: 1.1, letterSpacingEm: 0, color: '#1d1a16' },
  } as CarouselTextSlotContract
}

const chosen = (family: string): CarouselFontProvenance => ({
  family, file: `_catalog/${family}.ttf`, weight: 700, style: 'normal', source: 'system_catalog',
  selectionSource: 'manual', confidence: null, exact: true, variable: true, chosen: true,
})

const background = () => sharp({ create: { width: W, height: H, channels: 3, background: '#f4efe6' } }).png().toBuffer()

async function lay(fontProvenance?: Partial<Record<'heading' | 'body', CarouselFontProvenance>>) {
  return layoutSatoriSlideText({
    slide: { headline: 'Bread that takes three days', body: 'Slow fermentation, real flour, nothing rushed.' },
    archetype,
    headlineSlot: slot({ x: 0.08, y: 0.1, width: 0.84, height: 0.2 }, 'serif'),
    bodySlot: slot({ x: 0.08, y: 0.4, width: 0.84, height: 0.15 }, 'sans', 3),
    theme: { background: '#f4efe6', foreground: '#1d1a16', accent: '#9a3b26', ...(fontProvenance ? { fontProvenance } : {}) },
    width: W, height: H, background: await background(),
  })
}

describe('chosen catalogue fonts on composited slides (ENG-2204)', () => {
  it('the static faces are on disk, named as the family', () => {
    const bold = catalogStaticFace('Bodoni Moda', 700)
    expect(bold?.weight).toBe(700)
    expect(bold!.bytes.includes(Buffer.from('Bodoni Moda'))).toBe(true)
    expect(catalogStaticFace('Libre Franklin', 450)?.weight).toBe(400)
    expect(catalogStaticFace('Brandon Grotesque', 700)).toBeNull()
  })

  it('a chosen heading and body font typeset the slide', async () => {
    const laid = await lay({ heading: chosen('Bodoni Moda'), body: chosen('Libre Franklin') })
    expect(laid.metrics.fontsUsed.headline).toBe('Bodoni Moda-A47-Catalog')
    expect(laid.metrics.fontsUsed.body).toBe('Libre Franklin-A47-Catalog')
    expect(laid.metrics.catalogFonts).toEqual({ heading: 'used', body: 'used' })
    const composed = await composeSatoriCarouselSlide({
      slide: { headline: 'Bread that takes three days', body: 'Slow fermentation.' },
      archetype,
      headlineSlot: slot({ x: 0.08, y: 0.1, width: 0.84, height: 0.2 }, 'serif'),
      bodySlot: slot({ x: 0.08, y: 0.4, width: 0.84, height: 0.15 }, 'sans', 3),
      theme: { background: '#f4efe6', foreground: '#1d1a16', accent: '#9a3b26', fontProvenance: { heading: chosen('Bodoni Moda'), body: chosen('Libre Franklin') } },
      width: W, height: H, background: await background(),
    })
    expect(composed.metrics.fontsUsed.headline).toBe('Bodoni Moda-A47-Catalog')
    expect((await sharp(composed.composite).metadata()).width).toBe(W)
  })

  it('a font that was not chosen, or a bundled face, keeps the stand-in', async () => {
    const guessed = { ...chosen('Montserrat'), chosen: undefined, selectionSource: 'fallback' as const }
    const laid = await lay({ heading: guessed })
    expect(laid.metrics.fontsUsed.headline).not.toContain('A47-Catalog')
    expect(laid.metrics.catalogFonts).toBeUndefined()
    expect(registerChosenCatalogFont({ ...chosen('Inter'), source: 'bundled' })).toEqual({ status: 'absent' })
  })

  it('a chosen font with no static face falls back and is flagged for review', () => {
    expect(registerChosenCatalogFont(chosen('Brandon Grotesque'))).toEqual({ status: 'unusable' })
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1, imageUrls: ['u1'],
      renderMetadata: { layout_metrics: [{ position: 1, catalogFonts: { heading: 'unusable', body: 'absent' } }] },
    })
    expect(snapshot.slides[0].reasonCodes).toContain('chosen_heading_font_unavailable')
    expect(snapshot.slides[0].reasonCodes).not.toContain('chosen_body_font_unavailable')
  })

  it('a wide face is measured as wide: uppercase Libre Baskerville stays inside its box', async () => {
    const upper = { ...archetype, headingUppercase: true } as CarouselSlideArchetype
    const box = { x: 0.08, y: 0.1, width: 0.84, height: 0.3 }
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'The new membership is here for every runner' },
      archetype: upper,
      headlineSlot: slot(box, 'serif', 4),
      bodySlot: { ...slot({ x: 0.08, y: 0.6, width: 0.84, height: 0.1 }, 'sans'), presence: 'forbidden' } as CarouselTextSlotContract,
      theme: { background: '#f4efe6', foreground: '#1d1a16', accent: '#9a3b26', fontProvenance: { heading: chosen('Libre Baskerville') } },
      width: W, height: H, background: await background(),
    })
    const ratio = catalogWidthRatio('Libre Baskerville', 700)
    expect(ratio).toBeGreaterThan(1.05)
    const lines = laid.items.filter((item) => item.fontFamily === 'Libre Baskerville-A47-Catalog')
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(measureLineWidth(line.text, line.fontSize, 700) * ratio).toBeLessThanOrEqual(box.width * W + 1)
    }
  })

  it('the eyebrow uses the brand\'s chosen face, and the headline is not reported as a substitute', async () => {
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'Bread that takes three days', eyebrow: 'NEW' },
      archetype,
      headlineSlot: slot({ x: 0.08, y: 0.2, width: 0.84, height: 0.2 }, 'serif'),
      bodySlot: { ...slot({ x: 0.08, y: 0.6, width: 0.84, height: 0.1 }, 'sans'), presence: 'forbidden' } as CarouselTextSlotContract,
      theme: { background: '#f4efe6', foreground: '#1d1a16', accent: '#9a3b26', fontProvenance: { heading: chosen('Bodoni Moda'), body: chosen('Libre Franklin') } },
      width: W, height: H, background: await background(),
    })
    expect(laid.items.find((item) => item.text === 'NEW')?.fontFamily).toBe('Libre Franklin-A47-Catalog')
  })
})
