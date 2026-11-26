/**
 * ENG-1822 (Metrocon, 2 Nov: the style's photos sit in ovals and arches; the carousel showed plain
 * rectangles) — the photo spot's shape read off the reference's pixels, and drawn the same way after.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { photoSpotShapeFill, photoSpotShapeSvg, readPhotoSpotShape, type PhotoSpotShape } from '@/lib/content/carousel-photo-spot-shape'
import { buildPhotoWindowBlock, containedPhotoTop, CONTAINED_PHOTO_WORD_GAP_PX, hardCompositePhoto, photoWindowGate, prekeyReference, fitPhotoToWindow, PHOTO_WINDOW_KEYS } from '@/lib/content/carousel-photo-window'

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

describe('ENG-2404 — a photo shown whole over its blur stands clear of the words', () => {
  // Staging ec2c2fdf slide 2: a 1600x900 photo whole in a 1080x1350 window (610 px tall, set at 370 in the middle); a
  // four-line headline's letters from 154 to 522, the body's to 562, a second block from 807 to 1003.
  const headline = { y0: 154, y1: 522 }
  const body = { y0: 512, y1: 562 }
  const second = { y0: 807, y1: 1003 }
  const covers = (top: number, height: number, row: { y0: number; y1: number }) => top < row.y1 && row.y0 < top + height

  it('the long headline and its body stay on the blur: the photo stands below them, the gap clear', () => {
    const top = containedPhotoTop(610, 1350, [headline, body, second])
    expect(top).toBe(body.y1 + CONTAINED_PHOTO_WORD_GAP_PX)
    expect(covers(top, 610, headline)).toBe(false)
    expect(covers(top, 610, body)).toBe(false)
    expect(top + 610).toBeLessThanOrEqual(1350)
  })

  it('in the middle, as before, when no words lie on it there (a short headline, no words, a photo as tall as its window)', () => {
    expect(containedPhotoTop(610, 1350, [{ y0: 154, y1: 340 }, { y0: 350, y1: 368 }])).toBe(370)
    expect(containedPhotoTop(610, 1350, [])).toBe(370)
    expect(containedPhotoTop(1350, 1350, [headline])).toBe(0)
  })

  it('words low on the slide move it up; words it cannot clear are covered as little as it can', () => {
    const low = { y0: 820, y1: 1200 }
    const top = containedPhotoTop(610, 1350, [low])
    expect(top + 610).toBeLessThanOrEqual(low.y0 - CONTAINED_PHOTO_WORD_GAP_PX)
    // Words at both ends leave no clear place: it lies under the shorter block, never more of them than in the middle.
    const rows = [{ y0: 100, y1: 600 }, { y0: 900, y1: 1000 }]
    const covered = (at: number) => rows.reduce((sum, row) => sum + Math.max(0, Math.min(row.y1, at + 610) - Math.max(row.y0, at)), 0)
    const placed = containedPhotoTop(610, 1350, rows)
    expect(covered(placed)).toBeLessThan(covered(370))
    expect(covers(placed, 610, rows[0])).toBe(false)
  })

  it('a free band that fits the photo but not its gaps still takes it with no letter covered (review, PR #2814)', () => {
    for (const rows of [[{ y0: 0, y1: 380 }, { y0: 690, y1: 1000 }], [{ y0: 0, y1: 360 }, { y0: 680, y1: 1000 }]]) {
      const top = containedPhotoTop(300, 1000, rows)
      expect(rows.some((row) => covers(top, 300, row))).toBe(false)
    }
  })

  it('a headline and a body over the same rows count once', () => {
    // No clear place: anywhere from 300 to 400 the photo covers 100 rows of letters, the upper block's or the lower's.
    // Counted twice, the shared upper rows would push it down onto the lower block; counted once it stays nearest the middle.
    const top = containedPhotoTop(400, 1000, [{ y0: 100, y1: 400 }, { y0: 100, y1: 400 }, { y0: 700, y1: 1000 }])
    expect(top).toBe(300)
    expect(covers(top, 400, { y0: 700, y1: 1000 })).toBe(false)
  })

  it('no clear spot: the headline and second block stay off the photo, the body takes it (staging 372b389d, slide 4)', () => {
    // A 608 px photo in 1350: the headline 169-230 and second block 466-590 above a five-line body 740-999. Counting
    // rows alone put the photo at the top, over both titles (191 rows) to spare the body (248).
    const title = [{ y0: 169, y1: 230, title: true }, { y0: 466, y1: 590, title: true }]
    const body = { y0: 740, y1: 999 }
    const top = containedPhotoTop(608, 1350, [...title, body])
    expect(title.some((row) => covers(top, 608, row))).toBe(false)
    expect(top).toBeGreaterThanOrEqual(590 + CONTAINED_PHOTO_WORD_GAP_PX)
    // Untagged, the same rows are all one kind: the fewest rows, as before.
    expect(containedPhotoTop(608, 1350, [{ y0: 169, y1: 230 }, { y0: 466, y1: 590 }, body])).toBe(0)
  })

  it('titles it cannot clear are covered as little as it can, before any body row counts', () => {
    // Titles at both ends leave no clear place between them: it covers the shorter one, and only then spares the body.
    const rows = [{ y0: 0, y1: 300, title: true }, { y0: 600, y1: 700, title: true }, { y0: 320, y1: 580 }]
    const top = containedPhotoTop(500, 1000, rows)
    expect(covers(top, 500, rows[0])).toBe(false)
    expect(covers(top, 500, rows[1])).toBe(true)
    // From 300 to 500 it covers the lower title whole; at 500 it covers the fewest body rows (80).
    expect(top).toBe(500)
  })

  it('the fitted photo is drawn where it stands, its rect with it; with no words it stays in the middle', async () => {
    const photo = await sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 220, g: 40, b: 40 } } }).png().toBuffer()
    const wide = [{ x: 0, y: 0.05, width: 1, height: 0.1 }]
    const centred = await fitPhotoToWindow(photo, 540, 675, { protect: wide })
    expect(centred.edits).toEqual(['text_safe_contain_on_blur'])
    expect(centred.letterbox).toMatchObject({ top: Math.floor((675 - centred.letterbox!.height) / 2) })
    const moved = await fitPhotoToWindow(photo, 540, 675, { protect: wide, wordRows: [{ y0: 77, y1: 281 }] })
    const top = 281 + CONTAINED_PHOTO_WORD_GAP_PX
    expect(moved.letterbox).toMatchObject({ top, height: centred.letterbox!.height })
    expect(moved.photoRect).toMatchObject({ top })
    const red = (fitted: typeof moved, y: number) => fitted.raw[(y * 540 + 270) * 3] > 200
    expect(red(moved, top + 2)).toBe(true)
    expect(red(moved, top - 2)).toBe(false)
    // A cover crop (no letterbox) never reads the words.
    const cropped = await fitPhotoToWindow(photo, 540, 675, { protect: [{ x: 0.45, y: 0.3, width: 0.1, height: 0.1 }], wordRows: [{ y0: 77, y1: 281 }] })
    expect(cropped.edits).toContain('text_safe_crop')
  })
})
