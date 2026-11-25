import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import {
  cleanStyleReferencePng,
  isPaintedSamplePath,
  paintedSampleAssetIds,
  styleReferenceCleaning,
} from '@/lib/content/carousel-style-reference-clean'
import type { CarouselReferenceLayout } from '@/lib/content/carousel-style-profile'

const W = 200
const H = 250

/** White page; a striped "photo" in the top 40%; a black "KT" square at the foot; a black headline bar. */
async function examplePng(): Promise<Buffer> {
  const stripes = Buffer.alloc(W * 100 * 3)
  for (let y = 0; y < 100; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const o = (y * W + x) * 3
      const on = Math.floor(x / 4) % 2 === 0
      stripes[o] = on ? 255 : 0
      stripes[o + 1] = 0
      stripes[o + 2] = on ? 0 : 255
    }
  }
  return sharp({ create: { width: W, height: H, channels: 3, background: '#ffffff' } })
    .composite([
      { input: await sharp(stripes, { raw: { width: W, height: 100, channels: 3 } }).png().toBuffer(), left: 0, top: 0 },
      { input: { create: { width: 20, height: 20, channels: 3, background: '#000000' } }, left: 170, top: 210 },
      { input: { create: { width: 120, height: 10, channels: 3, background: '#000000' } }, left: 20, top: 150 },
    ])
    .removeAlpha()
    .png()
    .toBuffer()
}

async function pixel(png: Buffer, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const o = (y * info.width + x) * info.channels
  return [data[o]!, data[o + 1]!, data[o + 2]!]
}

/** Within a JPEG's rounding of the colour expected (a cleaned reference travels as a JPEG). */
function expectNear(actual: [number, number, number], expected: [number, number, number]) {
  actual.forEach((value, channel) => expect(Math.abs(value - expected[channel]!)).toBeLessThanOrEqual(12))
}

const layout = {
  photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 0.4 }, overlayRoles: [] }],
  logoSlot: { box: { x: 0.85, y: 0.84, width: 0.1, height: 0.08 }, confidence: 0.9 },
  headlineSlot: { box: { x: 0.1, y: 0.6, width: 0.6, height: 0.04 } },
} as unknown as CarouselReferenceLayout

describe('styleReferenceCleaning', () => {
  it('blurs the photo spots and the measured media box, and fills the mark', () => {
    const cleaning = styleReferenceCleaning({ ...layout, mediaBox: { x: 0, y: 0, width: 1, height: 0.5 } } as CarouselReferenceLayout)
    expect(cleaning?.pictures).toEqual([{ x: 0, y: 0, width: 1, height: 0.4 }, { x: 0, y: 0, width: 1, height: 0.5 }])
    expect(cleaning?.logos).toEqual([{ x: 0.85, y: 0.84, width: 0.1, height: 0.08 }])
    expect(cleaning?.words).toEqual([{ x: 0.1, y: 0.6, width: 0.6, height: 0.04 }])
  })

  it('on a pre-keyed photo window touches nothing on or beside its keyed spot', () => {
    // The mark sits clear of the spot: filled. The spot itself is never blurred.
    expect(styleReferenceCleaning(layout, { window: true })).toMatchObject({ pictures: [], logos: [layout.logoSlot!.box], window: true })
    // A monogram in the photo's corner is part of the keyed area: left alone (its ring is key colour).
    const inCorner = { ...layout, logoSlot: { box: { x: 0.03, y: 0.03, width: 0.1, height: 0.06 }, confidence: 0.9 } } as unknown as CarouselReferenceLayout
    expect(styleReferenceCleaning(inCorner, { window: true })).toBeNull()
    // A second picture clear of the spot is still blurred.
    const insetBox = { x: 0.6, y: 0.6, width: 0.3, height: 0.2 }
    const inset = { ...layout, semanticElements: [{ componentId: 'media_2', role: 'media', kind: 'generic', box: insetBox, relations: [], confidence: 0.9 }] } as unknown as CarouselReferenceLayout
    expect(styleReferenceCleaning(inset, { window: true })?.pictures).toEqual([insetBox])
    // A window keyed on the media box (a picture-box window) keeps that box too.
    const pictureBox = { ...layout, photoSpots: [], mediaBox: { x: 0, y: 0, width: 1, height: 0.4 }, logoSlot: { box: { x: 0.03, y: 0.03, width: 0.1, height: 0.06 }, confidence: 0.9 } } as unknown as CarouselReferenceLayout
    expect(styleReferenceCleaning(pictureBox, { window: true })).toBeNull()
  })

  it("fills words that name the publisher (its handle in a footer) as it fills the mark", () => {
    const footer = { componentId: 'footer_1', role: 'footer', kind: 'source_attribution', box: { x: 0.1, y: 0.9, width: 0.4, height: 0.04 }, relations: [], confidence: 0.8 }
    const cleaning = styleReferenceCleaning({ semanticElements: [footer] } as unknown as CarouselReferenceLayout)
    expect(cleaning?.logos).toEqual([footer.box])
    expect(cleaning?.words).toEqual([])
  })

  it('leaves a mark read with low confidence alone, and a box placed for a photo ask', () => {
    expect(styleReferenceCleaning({ logoSlot: { box: layout.logoSlot!.box, confidence: 0.3 } } as CarouselReferenceLayout)).toBeNull()
    expect(styleReferenceCleaning({ mediaBox: { x: 0, y: 0, width: 1, height: 0.5 }, mediaBoxOrigin: 'photo_ask' } as CarouselReferenceLayout)).toBeNull()
  })

  it('has nothing to clean on a reference with no picture and no mark, or no layout', () => {
    expect(styleReferenceCleaning({ headlineSlot: layout.headlineSlot } as CarouselReferenceLayout)).toBeNull()
    expect(styleReferenceCleaning(undefined)).toBeNull()
  })
})

describe('cleanStyleReferencePng', () => {
  it('fills the publisher mark with the page colour, blurs the photo and keeps the headline sharp', async () => {
    const { bytes, cleaned, mimeType } = await cleanStyleReferencePng(await examplePng(), styleReferenceCleaning(layout)!)
    expect(cleaned).toBe(2)
    // No transparency in, a JPEG out: a composited RGBA PNG of a photo is past the provider's cap.
    expect(mimeType).toBe('image/jpeg')
    // The "KT" mark is gone: the page's white.
    expectNear(await pixel(bytes, 180, 220), [255, 255, 255])
    // The stripes are blurred toward their average (no pure red or pure blue left mid-photo).
    const [r, , b] = await pixel(bytes, 100, 50)
    expect(r).toBeGreaterThan(60)
    expect(b).toBeGreaterThan(60)
    // The headline bar is untouched.
    expectNear(await pixel(bytes, 60, 155), [0, 0, 0])
  })

  it("never lets a mark's padding erase the headline beside it", async () => {
    // A mark box that ends just above the headline bar: padded, it would reach into it.
    const beside = { ...layout, photoSpots: [], logoSlot: { box: { x: 0.1, y: 0.53, width: 0.2, height: 0.06 }, confidence: 0.9 } } as unknown as CarouselReferenceLayout
    const { bytes } = await cleanStyleReferencePng(await examplePng(), styleReferenceCleaning(beside)!)
    expectNear(await pixel(bytes, 30, 150), [0, 0, 0])
  })

  it('keeps a headline set mostly over the photo blurred: putting it back sharp would put the photo back', async () => {
    const overPhoto = { ...layout, headlineSlot: { box: { x: 0.1, y: 0.1, width: 0.6, height: 0.1 } } } as unknown as CarouselReferenceLayout
    const { bytes } = await cleanStyleReferencePng(await examplePng(), styleReferenceCleaning(overPhoto)!)
    const [r, , b] = await pixel(bytes, 100, 37)
    expect(r).toBeGreaterThan(60)
    expect(b).toBeGreaterThan(60)
  })

  it('leaves a mark alone when even its own box would reach a word', async () => {
    const onHeadline = { ...layout, photoSpots: [], logoSlot: { box: { x: 0.05, y: 0.58, width: 0.2, height: 0.06 }, confidence: 0.9 } } as unknown as CarouselReferenceLayout
    const { bytes, cleaned } = await cleanStyleReferencePng(await examplePng(), styleReferenceCleaning(onHeadline)!)
    expect(cleaned).toBe(0)
    expectNear(await pixel(bytes, 30, 155), [0, 0, 0])
  })

  it('fills a mark that only shares an edge with the headline (a rounding pixel is not an overlap)', async () => {
    // The mark ends exactly where the headline box starts, on a fractional pixel (150.375 of 250):
    // floor and ceil give the two boxes one shared row. The headline runs under the mark's column.
    const touching = { ...layout, photoSpots: [], logoSlot: { box: { x: 0.75, y: 0.5, width: 0.1, height: 0.1015 }, confidence: 0.9 }, headlineSlot: { box: { x: 0.1, y: 0.6015, width: 0.8, height: 0.04 } } } as unknown as CarouselReferenceLayout
    const { cleaned } = await cleanStyleReferencePng(await examplePng(), styleReferenceCleaning(touching)!)
    expect(cleaned).toBe(1)
  })

  it('counts a word box over the same picture once, however many boxes name that picture', async () => {
    // The headline is 20% over the photo; the spot, the media box and a media component are one picture.
    const repeated = {
      ...layout,
      mediaBox: { x: 0, y: 0, width: 1, height: 0.4 },
      semanticElements: [{ componentId: 'media_1', role: 'media', kind: 'generic', box: { x: 0, y: 0, width: 1, height: 0.4 }, relations: [], confidence: 0.9 }],
      headlineSlot: { box: { x: 0.1, y: 0.38, width: 0.6, height: 0.1 } },
    } as unknown as CarouselReferenceLayout
    const page = await sharp(await examplePng()).composite([{ input: { create: { width: 120, height: 10, channels: 3, background: '#000000' } }, left: 20, top: 105 }]).removeAlpha().png().toBuffer()
    const { bytes } = await cleanStyleReferencePng(page, styleReferenceCleaning(repeated)!)
    expectNear(await pixel(bytes, 60, 110), [0, 0, 0])
  })

  it('reads a sideways-stored JPEG upright, as the boxes were measured', async () => {
    // Stored 250 wide × 200 tall with EXIF orientation 6: upright it is 200 × 250, the mark at its foot right.
    const upright = await examplePng()
    const stored = await sharp(upright).rotate(-90).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer()
    const { bytes } = await cleanStyleReferencePng(stored, styleReferenceCleaning({ logoSlot: layout.logoSlot } as unknown as CarouselReferenceLayout)!)
    const meta = await sharp(bytes).metadata()
    expect([meta.width, meta.height]).toEqual([W, H])
    expectNear(await pixel(bytes, 180, 220), [255, 255, 255])
  })

  it('ENG-2370 — a 3277 px example is cleaned quickly, the picture gone, however many boxes name it', async () => {
    const width = 3277, height = 4096
    const bytes = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/><g>${Array.from({ length: 16 }, (_, i) => `<rect x="${i * 205}" y="0" width="102" height="2500" fill="#000"/>`).join('')}</g></svg>`)).jpeg({ quality: 92 }).toBuffer()
    const photo = { x: 0, y: 0, width: 1, height: 0.6 }
    const started = performance.now()
    const out = await cleanStyleReferencePng(bytes, { pictures: [photo, photo, { x: 0.1, y: 0.1, width: 0.3, height: 0.3 }, photo], logos: [], words: [], window: false })
    const took = performance.now() - started
    // Two identical boxes and one inside a later one are drawn once, and still counted as cleaned.
    expect(out.cleaned).toBe(4)
    // The stripes are an even grey, with no seam where the inner box was.
    for (const [x, y] of [[300, 300], [620, 900], [1310, 1500], [2000, 1200]]) {
      const [r] = await pixel(out.bytes, x, y)
      expect(r, `${x},${y}`).toBeGreaterThan(90)
      expect(r, `${x},${y}`).toBeLessThan(165)
    }
    // The full-size blur took 8 s or more here; generous, so a busy machine never fails it.
    expect(took).toBeLessThan(6_000)
  })

  it('ENG-2370 review — nothing of the sharp picture shows through the blur of an opaque picture with an alpha channel', async () => {
    const width = 1600, height = 2000
    // Fine black and white stripes: blurred they are an even grey, and a trace of them would be a pattern.
    const png = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/><g>${Array.from({ length: 100 }, (_, i) => `<rect x="${i * 16}" y="0" width="8" height="2000" fill="#000"/>`).join('')}</g></svg>`)).ensureAlpha().png().toBuffer()
    const out = await cleanStyleReferencePng(png, { pictures: [{ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }], logos: [], words: [], window: false })
    const { data, info } = await sharp(out.bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number, c: number) => data[(y * info.width + x) * info.channels + c]!
    let widest = 0
    for (let x = 700; x < 900; x += 1) widest = Math.max(widest, Math.abs(at(x, 1000, 0) - at(x + 8, 1000, 0)))
    expect(widest).toBeLessThanOrEqual(1)
    expect(at(800, 1000, 3)).toBe(255)
  })

  it('hands back the bytes it was given when nothing could be cleaned', async () => {
    const png = await examplePng()
    const { bytes, cleaned } = await cleanStyleReferencePng(png, { pictures: [], logos: [], words: [], window: false })
    expect(cleaned).toBe(0)
    expect(bytes).toBe(png)
  })
})

describe('painted samples', () => {
  it("knows a saved set's painted sample by where adoptVariation stored it", () => {
    expect(isPaintedSamplePath('b583593f-8114-48c6-b13b-866f202a3e9f/4aeafb33-8b48-4720-98a0-4cdf0d63bf52/style-sets/0a60bee8-51c7-4a48-a7d7-d3601626c295/D/v1/0.png')).toBe(true)
    expect(isPaintedSamplePath('b583593f/4aeafb33/80c7adaa/c8890468f474dddb9249b53941918de82ce2861e.jpg')).toBe(false)
    expect(isPaintedSamplePath(null)).toBe(false)
  })

  it('reads the ids of the painted samples among the references, and none on a read error', async () => {
    const rows = [
      { id: 'a', storage_path: 'w/k/style-sets/0a60bee8-51c7-4a48-a7d7-d3601626c295/D/v1/0.png' },
      { id: 'b', storage_path: 'w/k/c8890468.jpg' },
    ]
    const client = (result: { data: unknown; error: unknown }) => ({ from: vi.fn(() => ({ select: () => ({ in: async () => result }) })) }) as never
    expect([...await paintedSampleAssetIds(client({ data: rows, error: null }), ['a', 'b'])]).toEqual(['a'])
    expect([...await paintedSampleAssetIds(client({ data: null, error: { message: 'down' } }), ['a'])]).toEqual([])
  })
})
