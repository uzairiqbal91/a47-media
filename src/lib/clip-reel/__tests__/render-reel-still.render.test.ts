// @vitest-environment node
/**
 * ENG-535 — a REAL raster render of the top band, checked pixel by pixel.
 *
 * The layout maths in `render-reel-still.test.ts` prove what the code decided. This proves what it
 * painted, which is a different question and the one that reaches Instagram: that the bottom 35% is
 * genuinely transparent so the clip shows through, that the lockup's clear space is genuinely empty,
 * and that the serif headline drew glyphs rather than the `.notdef` boxes a font landmine produces.
 *
 * `@vitest-environment node` for the same reason as `overlay-text-render.test.ts`: under jsdom,
 * `next/og` hands its rasteriser an SVG string sharp refuses and every satori render throws.
 *
 * Rendered with `backgroundImage: null`, so the only near-white pixels in the frame are the lockup
 * and the type — which is what makes "the clear space is empty" a measurable claim rather than an
 * intention.
 */
import { gunzipSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { FRAUNCES_700_GZIP_B64 } from '@/lib/content/fonts/fraunces-data'
import {
  REEL_HEADLINE_FAMILY,
  REEL_HEIGHT,
  REEL_WIDTH,
  hasReelHeadlineFont,
  renderReelStill,
} from '../render-reel-still'

/** A transparent-background white lockup, generated rather than committed as a fixture. */
async function testBrandMark(): Promise<Buffer> {
  return sharp({
    create: { width: 600, height: 160, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{
      input: await sharp({
        create: { width: 560, height: 120, channels: 4, background: { r: 210, g: 40, b: 40, alpha: 1 } },
      }).png().toBuffer(),
      left: 20,
      top: 20,
    }])
    .png()
    .toBuffer()
}

interface Pixels {
  data: Buffer
  width: number
  height: number
}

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

describe('the bundled headline face', () => {
  it('is registered, and is a STATIC instance — a variable font crashes satori', () => {
    expect(hasReelHeadlineFont()).toBe(true)

    // Walk the TTF table directory rather than sniffing bytes: `fvar` is the table satori's
    // opentype parser throws on (`parseFvarAxis` TypeError), and its absence is the whole reason
    // `scripts/build-fraunces-static.py` exists.
    const ttf = gunzipSync(Buffer.from(FRAUNCES_700_GZIP_B64, 'base64'))
    const numTables = ttf.readUInt16BE(4)
    const tags: string[] = []
    for (let i = 0; i < numTables; i++) tags.push(ttf.toString('ascii', 12 + i * 16, 16 + i * 16))
    expect(tags).toContain('glyf')
    expect(tags).not.toContain('fvar')
    expect(tags).not.toContain('gvar')
    expect(REEL_HEADLINE_FAMILY).toBe('Fraunces')
  })
})

describe('renderReelStill — the painted frame', () => {
  it('paints a 1080x1920 RGBA still with an opaque band and a transparent clip area', async () => {
    const { png, layout } = await renderReelStill({
      headline: 'Dubai Metro Blue Line Opens',
      backgroundImage: null,
      brandMark: await testBrandMark(),
      credit: 'Video: @dubaimedia',
      topBandRatio: 0.65,
    })

    const meta = await sharp(png).metadata()
    expect(meta.width).toBe(REEL_WIDTH)
    expect(meta.height).toBe(REEL_HEIGHT)
    expect(meta.hasAlpha).toBe(true)

    const p = await raw(png)
    // Inside the band: opaque ground, so white type reads over whatever the clip is doing.
    expect(alphaAt(p, 540, Math.round(layout.bandHeight / 2))).toBeGreaterThan(250)
    expect(alphaAt(p, 540, layout.bandHeight - 4)).toBeGreaterThan(250)
    // Below it: transparent, so the clip plays through. Sampled well clear of the credit line.
    expect(alphaAt(p, 540, layout.bandHeight + 8)).toBe(0)
    expect(alphaAt(p, 540, 1400)).toBe(0)
    expect(alphaAt(p, 20, REEL_HEIGHT - 20)).toBe(0)
  }, 120_000)

  it('draws the headline and the credit as real glyphs, not tofu', async () => {
    const { png, layout } = await renderReelStill({
      headline: 'Dubai Metro Blue Line Opens',
      backgroundImage: null,
      brandMark: null,
      credit: 'Video: @dubaimedia',
    })
    const p = await raw(png)

    // Headline ink lives between the lockup band and the band edge.
    const headlineInk = countInk(p, {
      left: layout.safeArea.left,
      top: Math.round(layout.bandHeight * 0.55),
      width: layout.safeArea.width,
      height: layout.bandHeight - Math.round(layout.bandHeight * 0.55),
    })
    expect(headlineInk).toBeGreaterThan(2000)

    // The credit's own box carries ink even though the region around it is transparent.
    expect(countInk(p, layout.creditBox)).toBeGreaterThan(200)

    // Checklist item 6: the credit is the LICENCE, so it is important, so it stays inside the 8%
    // safe area — including at the bottom, where Instagram's own chrome sits over a reel. The first
    // version of this renderer put the baseline at 1835 and the box ran to 1847, past the 1766 edge.
    expect(layout.creditBox.top).toBeGreaterThanOrEqual(layout.safeArea.top)
    expect(layout.creditBox.top + layout.creditBox.height)
      .toBeLessThanOrEqual(layout.safeArea.top + layout.safeArea.height)
    expect(layout.creditBox.left).toBeGreaterThanOrEqual(layout.safeArea.left)
    expect(layout.creditBox.left + layout.creditBox.width)
      .toBeLessThanOrEqual(layout.safeArea.left + layout.safeArea.width)
    // …and below the band, so it reads over the clip rather than over the dimmed still.
    expect(layout.creditBox.top).toBeGreaterThan(layout.bandHeight)

    // The wrapped lines are what the layout said they were.
    expect(layout.headlineLines.length).toBeGreaterThanOrEqual(2)
    expect(layout.headlineLines.length).toBeLessThanOrEqual(4)
    expect(layout.headlineLines.join(' ')).toBe('Dubai Metro Blue Line Opens')
  }, 120_000)

  it('keeps the lockup\'s clear space empty and recolours the mark monotone white', async () => {
    const { png, layout } = await renderReelStill({
      headline: 'Dubai Metro Blue Line Opens',
      backgroundImage: null,
      brandMark: await testBrandMark(),
      credit: 'Video: @dubaimedia',
    })
    const p = await raw(png)
    const box = layout.logoBox!
    const clear = layout.logoClearSpace

    // The mark painted…
    expect(countInk(p, box)).toBeGreaterThan(1000)
    // …in WHITE, not the red it was supplied in (Brand Book: monotone on photo/colour).
    expect(layout.logoTreatment).toBe('monotone_white')
    const centre = ((box.top + Math.round(box.height / 2)) * p.width + box.left + Math.round(box.width / 2)) * 4
    expect(p.data[centre]).toBeGreaterThan(200)
    expect(p.data[centre + 1]).toBeGreaterThan(200)
    expect(p.data[centre + 2]).toBeGreaterThan(200)

    // …and nothing else entered its 1x margin, on any of the four sides.
    expect(countInk(p, { left: box.left, top: box.top - clear, width: box.width, height: clear })).toBe(0)
    expect(countInk(p, { left: box.left, top: box.top + box.height, width: box.width, height: clear })).toBe(0)
    expect(countInk(p, { left: box.left - clear, top: box.top, width: clear, height: box.height })).toBe(0)
    expect(countInk(p, { left: box.left + box.width, top: box.top, width: clear, height: box.height })).toBe(0)
  }, 120_000)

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
    // A pure-white still at 0.55 dim lands near 115; the point is that it is neither white (undimmed,
    // white type unreadable) nor black (the still lost).
    const sample = (Math.round(layout.bandHeight * 0.2) * p.width + 200) * 4
    expect(p.data[sample]).toBeGreaterThan(80)
    expect(p.data[sample]).toBeLessThan(160)
    expect(p.data[sample + 3]).toBeGreaterThan(250)
  }, 120_000)
})
