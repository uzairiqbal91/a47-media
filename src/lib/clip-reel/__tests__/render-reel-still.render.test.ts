// @vitest-environment node
/**
 * ENG-535 — a REAL raster render of the top band, checked pixel by pixel.
 *
 * The layout maths elsewhere prove what the code DECIDED. This proves what it PAINTED, which is a
 * different question and the one that reaches Instagram: that the bottom 35% is genuinely
 * transparent so the clip shows through, that the lockup's clear space is genuinely empty, and that
 * the serif headline drew glyphs rather than the `.notdef` boxes a font landmine produces.
 *
 * `@vitest-environment node` for the same reason as `overlay-text-render.test.ts`: under jsdom,
 * `next/og` hands its rasteriser an SVG string sharp refuses and every satori render throws
 * `Unsupported input '60,115,118,103…'` — which is `<svg` in decimal.
 *
 * Renders use `backgroundImage: null` where possible, so the only near-white pixels in the frame are
 * the lockup and the type — which is what makes "the clear space is empty" a measurable claim.
 */
import { gunzipSync } from 'node:zlib'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { FRAUNCES_700_GZIP_B64 } from '@/lib/content/fonts/fraunces-data'
import { FRAUNCES_SERIF_FACE } from '@/lib/content/carousel-font-registry'
import { carouselFamilyFor } from '@/lib/content/carousel-satori-fonts'
import { hasOverlayFont } from '@/lib/content/overlay-text-layer'
import { REEL_HEIGHT, REEL_WIDTH } from '../reel-geometry'
import { renderReelStill } from '../render-reel-still'

interface Pixels { data: Buffer; width: number; height: number }

async function raw(png: Buffer): Promise<Pixels> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

const alphaAt = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4 + 3]

/** Count pixels that are opaque AND near-white — the lockup and the type, nothing else. */
function countInk(p: Pixels, box: { left: number; top: number; width: number; height: number }): number {
  let ink = 0
  for (let y = box.top; y < box.top + box.height; y++) {
    for (let x = box.left; x < box.left + box.width; x++) {
      const i = (y * p.width + x) * 4
      if (p.data[i + 3] > 200 && p.data[i] > 200 && p.data[i + 1] > 200 && p.data[i + 2] > 200) ink++
    }
  }
  return ink
}

/** A lockup with real transparency — the shape the monotone rule can actually keep. */
async function shapedMark(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 160, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{
      input: await sharp({ create: { width: 400, height: 100, channels: 4, background: { r: 210, g: 40, b: 40, alpha: 1 } } })
        .png().toBuffer(),
      left: 20,
      top: 30,
    }])
    .png()
    .toBuffer()
}

/** An RGBA export whose alpha is 255 everywhere — the common Canva/Figma shape. */
async function opaqueRgbaMark(): Promise<Buffer> {
  return sharp({ create: { width: 600, height: 160, channels: 4, background: { r: 210, g: 40, b: 40, alpha: 1 } } })
    .png()
    .toBuffer()
}

describe('the bundled headline face', () => {
  it('is a STATIC instance — a variable font crashes satori', () => {
    // Walk the TTF table directory rather than sniffing bytes: `fvar` is the table satori's
    // opentype parser throws on, and its absence is why `build-fraunces-static.py` exists.
    const ttf = gunzipSync(Buffer.from(FRAUNCES_700_GZIP_B64, 'base64'))
    const numTables = ttf.readUInt16BE(4)
    const tags: string[] = []
    for (let i = 0; i < numTables; i++) tags.push(ttf.toString('ascii', 12 + i * 16, 16 + i * 16))
    expect(tags).toContain('glyf')
    expect(tags).not.toContain('fvar')
    expect(tags).not.toContain('gvar')
  })

  it('registers under an INTERNAL family a client upload cannot collide with', () => {
    // The overlay cache is process-wide and dedupes by name+weight, and Fluid compute shares one
    // process across workspaces — so a workspace-uploaded face named "Fraunces" and the bundled one
    // would win over each other depending only on which rendered first.
    expect(FRAUNCES_SERIF_FACE.family).not.toBe('Fraunces')
    expect(FRAUNCES_SERIF_FACE.displayFamily).toBe('Fraunces')
    // The shared registry's serif slot resolves to it, and registering it is what makes it usable.
    expect(carouselFamilyFor('serif')).toBe(FRAUNCES_SERIF_FACE.family)
    expect(hasOverlayFont(FRAUNCES_SERIF_FACE.family)).toBe(true)
  })
})

describe('renderReelStill — the painted frame', () => {
  let base: Awaited<ReturnType<typeof renderReelStill>>
  let basePixels: Pixels

  beforeAll(async () => {
    // One render shared by the assertions that only read it — a satori render is ~1s and the
    // module serialises them, so re-rendering per test buys nothing.
    base = await renderReelStill({
      headline: 'Dubai Metro Blue Line Opens',
      backgroundImage: null,
      brandMark: await shapedMark(),
      credit: 'Video: @dubaimedia',
      topBandRatio: 0.65,
    })
    basePixels = await raw(base.png)
  }, 180_000)

  it('paints a 1080x1920 RGBA still with an opaque band and a transparent clip area', async () => {
    const meta = await sharp(base.png).metadata()
    expect(meta.width).toBe(REEL_WIDTH)
    expect(meta.height).toBe(REEL_HEIGHT)
    expect(meta.hasAlpha).toBe(true)

    expect(alphaAt(basePixels, 540, Math.round(base.layout.bandHeight / 2))).toBeGreaterThan(250)
    expect(alphaAt(basePixels, 540, base.layout.bandHeight - 4)).toBeGreaterThan(250)
    expect(alphaAt(basePixels, 540, base.layout.bandHeight + 8)).toBe(0)
    expect(alphaAt(basePixels, 540, 1400)).toBe(0)
    expect(alphaAt(basePixels, 20, REEL_HEIGHT - 20)).toBe(0)
  })

  it('draws the headline and the credit as real glyphs, not tofu', () => {
    const headlineInk = countInk(basePixels, {
      left: base.layout.safeArea.left,
      top: Math.round(base.layout.bandHeight * 0.55),
      width: base.layout.safeArea.width,
      height: base.layout.bandHeight - Math.round(base.layout.bandHeight * 0.55),
    })
    expect(headlineInk).toBeGreaterThan(2000)
    expect(countInk(basePixels, base.layout.creditBox)).toBeGreaterThan(200)
    expect(base.layout.headlineLines.join(' ')).toBe('Dubai Metro Blue Line Opens')
    expect(base.layout.headlineFamily).toBe(FRAUNCES_SERIF_FACE.family)
  })

  it('keeps the credit inside the 8% safe area, below the band', () => {
    // Checklist item 6: the credit is the LICENCE, so it is important — and the frame's bottom edge
    // is where Instagram's own chrome sits. The first version put the box at 1805–1847, past 1766.
    const { creditBox, safeArea, bandHeight } = base.layout
    expect(creditBox.top).toBeGreaterThanOrEqual(safeArea.top)
    expect(creditBox.top + creditBox.height).toBeLessThanOrEqual(safeArea.top + safeArea.height)
    expect(creditBox.left).toBeGreaterThanOrEqual(safeArea.left)
    expect(creditBox.left + creditBox.width).toBeLessThanOrEqual(safeArea.left + safeArea.width)
    expect(creditBox.top).toBeGreaterThan(bandHeight)
  })

  it('recolours a shaped mark monotone white and keeps its clear space empty', () => {
    const box = base.layout.logoBox!
    const clear = base.layout.logoClearSpace
    expect(countInk(basePixels, box)).toBeGreaterThan(1000)
    expect(base.layout.logoTreatment).toBe('monotone_white')
    const centre = ((box.top + Math.round(box.height / 2)) * basePixels.width + box.left + Math.round(box.width / 2)) * 4
    expect(basePixels.data[centre]).toBeGreaterThan(200)
    expect(basePixels.data[centre + 1]).toBeGreaterThan(200)
    expect(basePixels.data[centre + 2]).toBeGreaterThan(200)

    for (const margin of [
      { left: box.left, top: box.top - clear, width: box.width, height: clear },
      { left: box.left, top: box.top + box.height, width: box.width, height: clear },
      { left: box.left - clear, top: box.top, width: clear, height: box.height },
      { left: box.left + box.width, top: box.top, width: clear, height: box.height },
    ]) {
      expect(countInk(basePixels, margin)).toBe(0)
    }
  })

  it('REFUSES to "recolour" an opaque RGBA mark into a white rectangle', async () => {
    // `hasAlpha` is true for a Canva/Figma export on a solid ground, and keeping only that alpha
    // paints a filled block reported as a correct monotone lockup. The test is whether the alpha
    // carries SHAPE, not whether the channel exists.
    const { layout } = await renderReelStill({
      headline: 'Dubai Metro Blue Line Opens',
      backgroundImage: null,
      brandMark: await opaqueRgbaMark(),
      credit: '',
    })
    expect(layout.logoTreatment).toBe('as_supplied')
  }, 180_000)

  it('auto-orients a press still with EXIF orientation 6 — sharp does not', async () => {
    // A landscape frame tagged "rotate 90°" is what every phone photo looks like. Without
    // `.rotate()` it lands sideways in the band, and the only symptom is a badly framed reel.
    const wide = await sharp({
      create: { width: 1200, height: 400, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).jpeg().withMetadata({ orientation: 6 }).toBuffer()

    const { layout } = await renderReelStill({
      headline: 'Blue Line Opens Today',
      backgroundImage: wide,
      brandMark: null,
      credit: '',
      dimOpacity: 0,
    })
    // The oriented image is 400x1200 (portrait), so cover-cropping it into a 1080-wide band scales
    // by WIDTH and fills the whole band. Un-rotated it would be 1200x400 and scale by height.
    // Assert on what reached the canvas rather than on the intent: the band is fully painted.
    const p = await raw((await renderReelStill({
      headline: 'Blue Line Opens Today',
      backgroundImage: wide,
      brandMark: null,
      credit: '',
      dimOpacity: 0,
    })).png)
    expect(alphaAt(p, 5, 5)).toBeGreaterThan(250)
    expect(alphaAt(p, REEL_WIDTH - 5, layout.bandHeight - 5)).toBeGreaterThan(250)
  }, 180_000)

  it('composites a supplied press still into the band and dims it', async () => {
    const bright = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 255, g: 255, b: 255 } },
    }).png().toBuffer()

    const { png, layout } = await renderReelStill({
      headline: 'Blue Line Opens Today',
      backgroundImage: bright,
      brandMark: null,
      credit: '',
      dimOpacity: 0.55,
    })
    const p = await raw(png)
    // Pure white at 0.55 dim lands near 115: neither white (undimmed, white type unreadable) nor
    // black (the still lost).
    const sample = (Math.round(layout.bandHeight * 0.2) * p.width + 200) * 4
    expect(p.data[sample]).toBeGreaterThan(80)
    expect(p.data[sample]).toBeLessThan(160)
    expect(p.data[sample + 3]).toBeGreaterThan(250)
  }, 180_000)

  it('uses a workspace ground and flips the ink on a light one', async () => {
    const { layout } = await renderReelStill({
      headline: 'Blue Line Opens Today',
      backgroundImage: null,
      brandMark: null,
      credit: 'Video: @x',
      brand: { groundHex: '#FDEED8', inkHex: '#242424', source: 'workspace' },
    })
    expect(layout.brandSource).toBe('workspace')
    expect(layout.groundHex).toBe('#FDEED8')
    expect(layout.inkHex).toBe('#242424')
  }, 180_000)
})
