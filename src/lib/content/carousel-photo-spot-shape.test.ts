/**
 * ENG-1822 (Metrocon, 2 Nov: the style's photos sit in ovals and arches; the carousel showed plain
 * rectangles) — the photo spot's shape read off the reference's pixels, and drawn the same way after.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { photoSpotShapeFill, photoSpotShapeSvg, readPhotoSpotShape, type PhotoSpotShape } from '@/lib/content/carousel-photo-spot-shape'
import { buildPhotoWindowBlock, hardCompositePhoto, photoWindowGate, prekeyReference, fitPhotoToWindow, PHOTO_WINDOW_KEYS } from '@/lib/content/carousel-photo-window'

const W = 540, H = 675
const BOX = { x: 0.2, y: 0.2, width: 0.6, height: 0.4 }

/** A cream panel with a noisy "photo" cut to `shape` inside BOX. */
async function reference(shape: PhotoSpotShape): Promise<{ data: Buffer; width: number; height: number; channels: number }> {
  const bw = Math.round(BOX.width * W), bh = Math.round(BOX.height * H)
  const noise = Buffer.alloc(bw * bh * 3)
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 97 + (i % 3) * 40
  const photo = await sharp(noise, { raw: { width: bw, height: bh, channels: 3 } })
    .ensureAlpha()
    .composite([{ input: Buffer.from(`<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">${photoSpotShapeSvg(shape, 0, 0, bw, bh, '#fff')}</svg>`), blend: 'dest-in' }])
    .png()
    .toBuffer()
  const { data, info } = await sharp({ create: { width: W, height: H, channels: 3, background: { r: 240, g: 232, b: 214 } } })
    .composite([{ input: photo, left: Math.round(BOX.x * W), top: Math.round(BOX.y * H) }])
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, channels: info.channels }
}

describe('photo spot shape', () => {
  for (const shape of ['rect', 'rounded', 'ellipse', 'arch'] as const) {
    it(`reads a ${shape} photo as ${shape}`, async () => {
      expect(readPhotoSpotShape(await reference(shape), BOX)).toBe(shape)
    })
  }

  it('review — a box drawn loose round a rectangular photo, or a photo running off the slide\'s top, is a rectangle', async () => {
    const image = await reference('rect')
    const loose = { x: BOX.x - 12 / W, y: BOX.y - 12 / H, width: BOX.width + 24 / W, height: BOX.height + 24 / H }
    expect(readPhotoSpotShape(image, loose)).toBe('rect')
    expect(readPhotoSpotShape(image, { x: BOX.x, y: 0, width: BOX.width, height: BOX.y + BOX.height })).toBe('rect')
  })

  it('review — a wide solid arch passes the gate (its floor is read on its own proportions)', () => {
    const det = { windows: [{ detected: true, matteIou: 0.9, solidFill: 0.79, bbox: { x0: 0, y0: 0, x1: 800, y1: 400 } }], farStrayPx: 0, keyTintedOutsidePct: 0 }
    expect(photoSpotShapeFill('arch', 800, 400)).toBeLessThan(0.8)
    expect(photoWindowGate(det, { prekeyed: true, shapes: ['arch'] }).usable).toBe(true)
  })

  it('a photo with no flat panel around it (full-bleed, textured) is a rectangle', async () => {
    const noise = Buffer.alloc(W * H * 3)
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251
    expect(readPhotoSpotShape({ data: noise, width: W, height: H, channels: 3 }, BOX)).toBe('rect')
  })

  it('a solid oval window passes the gate on its own floor; a rectangle\'s floor is unchanged', () => {
    const det = { windows: [{ detected: true, matteIou: 0.9, solidFill: 0.78 }], farStrayPx: 0, keyTintedOutsidePct: 0 }
    expect(photoWindowGate(det, { prekeyed: true }).reasons).toContain('window_not_solid')
    expect(photoWindowGate(det, { prekeyed: true, shapes: ['ellipse'] }).usable).toBe(true)
    expect(photoSpotShapeFill('arch', 400, 400)).toBeGreaterThan(0.85)
  })

  it('the painter is told the window\'s shape; a rectangle keeps today\'s words', () => {
    const base = { boxes: [{ x0: 100, y0: 100, x1: 500, y1: 400 }], canvas: { width: 1080, height: 1440 }, key: 'magenta' as const, prekeyed: true, overlayRoles: [] }
    expect(buildPhotoWindowBlock(base)).toContain('It is a plain axis-aligned rectangle with hard straight edges and square corners.')
    const oval = buildPhotoWindowBlock({ ...base, shapes: ['ellipse'] })
    expect(oval).toContain('It is an oval (an ellipse that touches all four sides of that box)')
    expect(oval).toContain('in that shape')
    expect(oval).not.toContain('square corners')
  })

  it('review — the hard paste is cut to an oval only when no key would show round it; else the whole box is pasted', async () => {
    const hex = PHOTO_WINDOW_KEYS.magenta.hex
    const paint = async (svg: string) => (await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 240, g: 232, b: 214 } } })
      .composite([{ input: Buffer.from(`<svg width="300" height="300" xmlns="http://www.w3.org/2000/svg">${svg}</svg>`) }]).removeAlpha().raw().toBuffer())
    const photo = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 20, g: 120, b: 40 } } }).png().toBuffer()
    const box = { x0: 50, y0: 50, x1: 250, y1: 250 }
    const centred = await hardCompositePhoto({ painted: await paint(photoSpotShapeSvg('ellipse', 50, 50, 200, 200, hex)), width: 300, height: 300, box, photo, key: 'magenta', shape: 'ellipse' })
    expect('edits' in centred && centred.edits).toContain('cut_to_ellipse')
    const offCentre = await hardCompositePhoto({ painted: await paint(photoSpotShapeSvg('ellipse', 30, 50, 200, 200, hex).replace('cx="130"', 'cx="135"')), width: 300, height: 300, box: { x0: 40, y0: 50, x1: 240, y1: 250 }, photo, key: 'magenta', shape: 'ellipse' })
    expect('edits' in offCentre && offCentre.edits).not.toContain('cut_to_ellipse')
  })

  it('the pre-keyed reference carries the key in the spot\'s shape: an oval leaves its corners as they were', async () => {
    const png = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 240, g: 232, b: 214 } } }).png().toBuffer()
    const keyed = await prekeyReference(png, [{ x: 0, y: 0, width: 1, height: 1, shape: 'ellipse' }], 'magenta')
    const { data, info } = await sharp(keyed).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3))
    expect(at(100, 100)).toEqual([...PHOTO_WINDOW_KEYS.magenta.rgb])
    expect(at(3, 3)).toEqual([240, 232, 214])
  })
})

describe('ENG-1822 — the text-safe crop (Aurum "47 IPOs": a listing banner cut by a 1.16:1 window)', () => {
  /** A 1.70:1 grey photo with a white "banner" on its left third. */
  async function bannerPhoto(): Promise<Buffer> {
    return sharp({ create: { width: 850, height: 500, channels: 3, background: { r: 90, g: 90, b: 90 } } })
      .composite([{ input: { create: { width: 260, height: 60, channels: 3, background: { r: 255, g: 255, b: 255 } } }, left: 20, top: 40 }])
      .png()
      .toBuffer()
  }
  const banner = [{ x: 20 / 850, y: 40 / 500, width: 260 / 850, height: 60 / 500 }]

  it('the crop moves to keep the banner whole', async () => {
    const fitted = await fitPhotoToWindow(await bannerPhoto(), 580, 500, { protect: banner })
    expect(fitted.edits).toContain('text_safe_crop')
    // The banner's left end is still in the picture: white at x ≈ 30.
    const px = fitted.raw.subarray((70 * 580 + 30) * 3, (70 * 580 + 30) * 3 + 3)
    expect(Array.from(px)).toEqual([255, 255, 255])
  })

  it('text wider than the window shows the whole photo over a blur of itself', async () => {
    const wide = [{ x: 0.02, y: 0.1, width: 0.96, height: 0.12 }]
    const fitted = await fitPhotoToWindow(await bannerPhoto(), 300, 500, { protect: wide })
    expect(fitted.edits).toEqual(['text_safe_contain_on_blur'])
    expect(fitted.letterbox).toMatchObject({ width: 300 })
  })

  it('no text: the crop is the salient one, as before', async () => {
    const fitted = await fitPhotoToWindow(await bannerPhoto(), 580, 500)
    expect(fitted.edits).not.toContain('text_safe_crop')
  })
})

describe('ENG-1822 (staging 136dde9a) — the matcher\'s read of a photo\'s sign keeps it whole', () => {
  it('a box in thousandths becomes fractions; outside, slivers and junk are no box', async () => {
    const { sceneTextBox } = await import('@/lib/content/carousel-image-matcher')
    expect(sceneTextBox({ left: 0, top: 120, right: 980, bottom: 560 })).toEqual({ x: 0, y: 0.12, width: 0.98, height: expect.closeTo(0.44, 5) })
    expect(sceneTextBox(null)).toBeUndefined()
    expect(sceneTextBox({ left: 10, top: 10, right: 20, bottom: 500 })).toBeUndefined()
    // Small print is no sign.
    expect(sceneTextBox({ left: 100, top: 900, right: 600, bottom: 920 })).toBeUndefined()
    expect(sceneTextBox({ left: 0, top: 0, right: Number.NaN, bottom: 5 })).toBeUndefined()
  })

  it('a sign wider than the window shows the whole photo over its blur: no letter is cut', async () => {
    const photo = await sharp({ create: { width: 1240, height: 782, channels: 3, background: { r: 30, g: 40, b: 120 } } }).png().toBuffer()
    const fitted = await fitPhotoToWindow(photo, 671, 652, { protect: [{ x: 0, y: 0.12, width: 0.98, height: 0.44 }] })
    expect(fitted.edits).toEqual(['text_safe_contain_on_blur'])
  })
})
