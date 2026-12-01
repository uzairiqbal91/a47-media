import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import {
  contrastRatio,
  FULL_BLEED_COPY_CONTRAST,
  fullBleedCompositePhoto,
  fullBleedCopyRegions,
  isFullBleedSpot,
  matteRegion,
  relativeLuminance,
} from '@/lib/content/carousel-photo-full-bleed'
import { PHOTO_PASTE_MAX_UPSCALE } from '@/lib/content/carousel-photo-window'

const W = 1080, H = 1350
const PANEL: [number, number, number] = [12, 12, 14]
const MAGENTA: [number, number, number] = [250, 2, 248]
type Paint = (x: number, y: number) => [number, number, number]

function raw(width: number, height: number, paint: Paint): Buffer {
  const out = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set(paint(x, y), (y * width + x) * 3)
  return out
}
const pngOf = (width: number, height: number, paint: Paint) => sharp(raw(width, height, paint), { raw: { width, height, channels: 3 } }).png().toBuffer()
async function pixelOf(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const p = (y * info.width + x) * 3
  return [data[p], data[p + 1], data[p + 2]]
}

/** Two copy lines (white bars, the "glyphs") at the foot of the spot, as a full-bleed style sets them. */
const LINES = [{ x0: 80, y0: 1000, x1: 900, y1: 1040 }, { x0: 80, y0: 1060, x1: 700, y1: 1100 }]
const inLine = (x: number, y: number) => LINES.some((l) => x >= l.x0 && x < l.x1 && y >= l.y0 && y < l.y1)
/** OCR's word boxes for those lines: each line read as two words, a little looser than the ink. */
const WORDS = LINES.flatMap((l) => {
  const mid = Math.round((l.x0 + l.x1) / 2)
  return [{ x0: l.x0 - 2, x1: mid - 6, y0: l.y0 - 3, y1: l.y1 + 3 }, { x0: mid + 6, x1: l.x1 + 2, y0: l.y0 - 3, y1: l.y1 + 3 }]
}).map((b) => ({ x: b.x0 / W, y: b.y0 / H, width: (b.x1 - b.x0) / W, height: (b.y1 - b.y0) / H }))
// Bars split by a 12 px gap where the two "words" meet, so they read as two words of one line.
const glyph = (x: number, y: number) => inLine(x, y) && !LINES.some((l) => Math.abs(x - Math.round((l.x0 + l.x1) / 2)) < 6 && y >= l.y0 && y < l.y1)
const BOX = { x0: 0, y0: 0, x1: W, y1: 1137 }

describe('ENG-984 — isFullBleedSpot', () => {
  it('a spot that is (nearly) the whole slide is full-bleed; a top band or a framed picture is not', () => {
    expect(isFullBleedSpot({ x: 0, y: 0, width: 1, height: 0.842 })).toBe(true)
    expect(isFullBleedSpot({ x: 0, y: 0, width: 1, height: 1 })).toBe(true)
    expect(isFullBleedSpot({ x: 0, y: 0, width: 1, height: 0.6 })).toBe(false)
    expect(isFullBleedSpot({ x: 0.14, y: 0.26, width: 0.72, height: 0.75 })).toBe(false)
  })
})

describe('ENG-984 — fullBleedCopyRegions', () => {
  it('merges the words of a line (and lines that touch) into one region, and drops words outside the spot', () => {
    const outside = { x: 0.1, y: 1200 / H, width: 0.3, height: 30 / H }
    const regions = fullBleedCopyRegions([...WORDS, outside], { width: W, height: H }, BOX)
    expect(regions).toHaveLength(1)
    expect(regions[0].y0).toBeLessThan(1000)
    expect(regions[0].y1).toBeGreaterThan(1100)
  })
})

describe('ENG-984 — matteRegion', () => {
  it('lifts type off the key it was painted on: solid type keeps its own colour, the key goes', () => {
    const painted = raw(W, H, (x, y) => (glyph(x, y) ? [255, 255, 255] : MAGENTA))
    const matte = matteRegion(painted, W, H, { x0: 60, y0: 980, x1: 920, y1: 1120 })
    const rw = 860
    expect(matte.alpha[(1020 - 980) * rw + (300 - 60)]).toBe(1)
    expect(matte.alpha[(1050 - 980) * rw + (300 - 60)]).toBe(0)
    expect(matte.markLuminance).toBeGreaterThan(0.95)
    expect(matte.separation).toBeGreaterThan(200)
  })

  it('fills a logo\'s inside even where it matches the surround (a white mark in a red disc on white)', () => {
    const painted = raw(W, H, (x, y) => {
      const d = Math.hypot(x - 980, y - 90)
      if (d < 20) return [255, 255, 255]
      return d < 50 ? [220, 40, 50] : [255, 255, 255]
    })
    const region = { x0: 900, y0: 10, x1: 1060, y1: 170 }
    const plain = matteRegion(painted, W, H, region)
    const filled = matteRegion(painted, W, H, region, { fillHoles: true })
    const centre = (90 - 10) * 160 + (980 - 900)
    expect(plain.alpha[centre]).toBe(0)
    expect(filled.alpha[centre]).toBe(1)
    expect(Array.from(filled.fg.slice(centre * 3, centre * 3 + 3))).toEqual([255, 255, 255])
  })
})

describe('ENG-984 — fullBleedCompositePhoto', () => {
  // A misplaced window (the 2 Oct failure): key over the top half, the copy on a dark panel below it.
  const misplaced = raw(W, H, (x, y) => (glyph(x, y) ? [250, 250, 250] : y < 640 && x > 40 && x < 1040 ? MAGENTA : PANEL))

  it('puts the untouched photo across the whole spot, under the paint\'s copy, and leaves no key', async () => {
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    // Where the key window was, and where the painter's panel was: the photo's own bytes.
    expect(await pixelOf(out.result.png, 500, 300)).toEqual([40, 120, 200])
    expect(await pixelOf(out.result.png, 20, 700)).toEqual([40, 120, 200])
    // The copy is still the copy.
    expect(await pixelOf(out.result.png, 300, 1020)).toEqual([250, 250, 250])
    // Below the spot: the paint as it was.
    expect(await pixelOf(out.result.png, 500, 1300)).toEqual(PANEL)
    expect(out.result.untouchedPct).toBeGreaterThan(60)
    expect(out.result.copyRegions).toBe(1)
  })

  it('lays a dark gradient under light copy over a bright photo, just enough to read at the AAA bar', async () => {
    const photo = await pngOf(1200, 900, () => [235, 235, 225])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    const [scrim] = out.result.copyScrims
    expect(scrim).toMatchObject({ side: 'bottom', color: 'black' })
    expect(scrim.opacity).toBeGreaterThan(0.5)
    expect(out.result.minContrast).toBeGreaterThanOrEqual(FULL_BLEED_COPY_CONTRAST)
    // Between the lines, the photo under the copy is dark enough for white type.
    const between = await pixelOf(out.result.png, 300, 1050)
    expect(contrastRatio(relativeLuminance(250, 250, 250), relativeLuminance(between[0], between[1], between[2]))).toBeGreaterThanOrEqual(FULL_BLEED_COPY_CONTRAST)
    // Far above the copy the photo is untouched.
    expect(await pixelOf(out.result.png, 500, 200)).toEqual([235, 235, 225])
  })

  it('the photo meets the paint below the spot on the paint\'s own colour, with no seam, even under a copy gradient (staging dc76affc)', async () => {
    const navy: [number, number, number] = [14, 28, 60]
    const painted = raw(W, H, (x, y) => (glyph(x, y) ? [250, 250, 250] : y < 640 ? MAGENTA : navy))
    const photo = await pngOf(1200, 900, () => [200, 60, 70])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    expect(out.result.copyScrims[0].opacity).toBeGreaterThan(0)
    const lastRow = await pixelOf(out.result.png, 1000, BOX.y1 - 1)
    lastRow.forEach((value, ch) => expect(Math.abs(value - navy[ch])).toBeLessThanOrEqual(2))
  })

  it('a dark photo needs no gradient: none is drawn', async () => {
    const photo = await pngOf(1200, 900, () => [20, 24, 30])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    expect(out.result.copyScrims[0].opacity).toBe(0)
  })

  it('keeps the painted logo over the photo (its area lifted like the copy)', async () => {
    const painted = raw(W, H, (x, y) => (Math.hypot(x - 980, y - 90) < 40 ? [220, 40, 50] : glyph(x, y) ? [250, 250, 250] : y < BOX.y1 ? MAGENTA : PANEL))
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS, markBoxes: [{ x0: 900, y0: 10, x1: 1060, y1: 170 }] })
    if ('refused' in out) throw new Error(out.refused)
    expect(await pixelOf(out.result.png, 980, 90)).toEqual([220, 40, 50])
    expect(await pixelOf(out.result.png, 1070, 160)).toEqual([40, 120, 200])
    expect(out.result.keptMarks).toBe(1)
  })

  it('key beside the copy (the window\'s edge inside a word\'s padding) is never lifted with it (review, round 1)', async () => {
    const painted = raw(W, H, (x, y) => (glyph(x, y) ? [250, 250, 250] : y >= 990 && y < 997 && x > 100 && x < 880 ? MAGENTA : PANEL))
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    const stripe = await pixelOf(out.result.png, 400, 993)
    expect(stripe[1]).toBeGreaterThan(stripe[0])
    expect(await pixelOf(out.result.png, 300, 1020)).toEqual([250, 250, 250])
  })

  it('a half-key fringe at the window\'s edge is not lifted either: it would un-mix to the key (review, round 2)', async () => {
    const fringe: [number, number, number] = [131, 7, 131]
    const painted = raw(W, H, (x, y) => (glyph(x, y) ? [250, 250, 250] : y >= 990 && y < 997 && x > 100 && x < 880 ? fringe : PANEL))
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(out.refused)
    const stripe = await pixelOf(out.result.png, 400, 993)
    expect(stripe[1]).toBeGreaterThan(stripe[0])
  })

  it('mid-tone type gets the gradient that can make it read (black under green), never the one that cannot (review, round 1)', async () => {
    const painted = raw(W, H, (x, y) => (glyph(x, y) ? [76, 175, 80] : PANEL))
    const photo = await pngOf(1200, 900, () => [60, 60, 60])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(`${out.refused} ${JSON.stringify(out.detail)}`)
    expect(out.result.copyScrims[0]).toMatchObject({ color: 'black' })
    expect(out.result.minContrast).toBeGreaterThanOrEqual(FULL_BLEED_COPY_CONTRAST)
  })

  it('refuses a photo too small to cover the spot (it would ship inside bars) (review, round 1)', async () => {
    const photo = await pngOf(200, 200, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    expect(out).toMatchObject({ refused: 'photo_too_small' })
  })

  // ENG-2208 — the spot is 1080 x 1137: a photo 1/2.5, 1/4 and 1/4.5 of that needs that enlargement.
  it.each([[432, 455, 2.5], [270, 285, 4]])('ENG-2208 — a %ix%i photo (%sx) is enlarged to cover the full-bleed spot, the scale recorded', async (pw, ph, scale) => {
    const photo = await pngOf(pw, ph, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    if ('refused' in out) throw new Error(`${out.refused} ${JSON.stringify(out.detail)}`)
    expect(out.result.photoScale).toBeCloseTo(scale, 1)
    expect(out.result.edits).toContain(`upscale_${scale.toFixed(2)}x_lanczos3_sharpen`)
    expect(await pixelOf(out.result.png, 500, 300)).toEqual([40, 120, 200])
  })

  it('ENG-2208 — past the full-bleed cap (4.5x) the photo is still refused', async () => {
    expect(PHOTO_PASTE_MAX_UPSCALE.fullBleed).toBe(4)
    const photo = await pngOf(240, 253, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted: misplaced, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    expect(out).toMatchObject({ refused: 'photo_too_small', detail: { needed_scale: 4.5, max_scale: 4 } })
  })

  it('refuses when key is left outside the spot (it would show on the slide)', async () => {
    const painted = raw(W, H, (x, y) => (y > 1200 ? MAGENTA : PANEL))
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    expect(out).toMatchObject({ refused: 'key_outside_box' })
  })

  it('refuses copy that cannot be told from what is painted behind it (lifting it would lift the background)', async () => {
    const painted = raw(W, H, () => PANEL)
    const photo = await pngOf(1200, 900, () => [40, 120, 200])
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo, key: 'magenta', textBoxes: WORDS })
    expect(out).toMatchObject({ refused: 'copy_not_separable' })
  })
})

describe('ENG-2208 — the copy gradient, extracted (`blendCopyGradient`), draws the paste exactly as before', () => {
  // Hashes recorded on the paste before the gradient was extracted: the same pixels and record, byte for byte.
  const lines = [{ x0: 80, y0: 1000, x1: 900, y1: 1040 }, { x0: 80, y0: 1060, x1: 700, y1: 1100 }, { x0: 80, y0: 120, x1: 600, y1: 170 }]
  const onLine = (x: number, y: number) => lines.some((l) => x >= l.x0 && x < l.x1 && y >= l.y0 && y < l.y1)
  const words = lines.map((l) => ({ x: (l.x0 - 2) / W, y: (l.y0 - 3) / H, width: (l.x1 - l.x0 + 4) / W, height: (l.y1 - l.y0 + 6) / H }))
  const painted = raw(W, H, (x, y) => (onLine(x, y) ? [250, 250, 250] : y < 640 && x > 40 && x < 1040 ? MAGENTA : PANEL))
  const scrims = [{ side: 'bottom' as const, extent: 0.4, opacity: 0.55, color: '#101010', bandPx: 400 }, { side: 'top' as const, extent: 0.2, opacity: 0.3 }]
  const patterned = () => pngOf(1300, 1000, (x, y) => [(x * 7 + y * 3) % 256, (x * 2 + y * 5) % 256, 180 + ((x + y) % 60)])

  it('a top and a bottom gradient over a patterned photo, with the reference\'s scrims: identical pixels and record', async () => {
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: BOX, photo: await patterned(), key: 'magenta', textBoxes: words, scrims })
    if ('refused' in out) throw new Error(out.refused)
    const { png, ...record } = out.result
    // The byte-exact hash was recorded on macOS. libvips on Linux CI enlarges the photo (lanczos3) a
    // shade differently, so there it can never match (ENG-2503). Every platform instead checks a pixel
    // in each band the gradient draws, to within that resampling difference.
    if (process.platform === 'darwin') {
      expect(createHash('sha256').update(await sharp(png).raw().toBuffer()).digest('hex')).toBe('02110359b289e27c5975d7a34003961c3c53d0f69ccd45c913ec15a70a129f16')
    }
    const bands: Array<[x: number, y: number, rgb: number[]]> = [
      [500, 100, [52, 75, 72]], // top scrim, solid
      [500, 300, [130, 61, 162]], // top scrim, ramp
      [500, 600, [195, 119, 236]], // between the scrims: the photo as pasted
      [500, 850, [66, 147, 163]], // bottom scrim, ramp
      [500, 1120, [12, 16, 23]], // bottom scrim, solid
      [300, 1020, [250, 250, 250]], // the copy, lifted over the gradient
      [500, 1250, [12, 12, 14]], // below the spot: the painted panel, untouched
    ]
    for (const [x, y, rgb] of bands) {
      const got = await pixelOf(png, x, y)
      got.forEach((v, i) => expect(Math.abs(v - rgb[i]), `(${x}, ${y}) channel ${i}: ${v} vs ${rgb[i]}`).toBeLessThanOrEqual(3))
    }
    expect(record).toEqual({
      edits: ['upscale_1.14x_lanczos3_sharpen', 'copy_scrim_top_black_0.6', 'copy_scrim_bottom_black_0.4'],
      placedBox: BOX, untouchedPct: 28.1, copyRegions: 2, keptMarks: 0,
      copyScrims: [
        { side: 'top', solidFrom: 0, solidTo: 190, rampFrom: 417, opacity: 0.6, color: 'black' },
        { side: 'bottom', solidFrom: 983, solidTo: 1137, rampFrom: 756, opacity: 0.4, color: 'black' },
      ],
      minContrast: 7.64, photoScale: 1.14,
    })
  })

  it('an inner spot whose edge fades leave the copy unreadable: refused with the same detail', async () => {
    const out = await fullBleedCompositePhoto({ painted, width: W, height: H, box: { x0: 40, y0: 60, x1: 1040, y1: 1300 }, photo: await patterned(), key: 'magenta', textBoxes: words, scrims, unkeyed: true })
    expect(out).toEqual({ refused: 'copy_unreadable', detail: { contrast: 5.84 } })
  })
})
