import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

import {
  boxIou,
  buildPhotoWindowBlock,
  choosePhotoWindowKey,
  compositePhotoWindows,
  detectPhotoWindows,
  fitPhotoToWindow,
  OPERATOR_PHOTO_CENTRE,
  hardCompositePhoto,
  personKeepBoxes,
  photoWindowGate,
  medianColour,
  prekeyReference,
  providerWindowBox,
  readReferencePhotoSpot,
  slideWindowBox,
  type PixelBox,
} from '@/lib/content/carousel-photo-window'

/**
 * ENG-891 — the photo window's pixel code on synthetic paints: the four ways a painter's window
 * went wrong in the feasibility run (noise in the key, a key-to-panel fade, an anti-aliased halo, the
 * key leaking into the palette) plus stray key, a moved window and none at all.
 */

const W = 540
const H = 675
type RGB = [number, number, number]

/** A seeded pseudo-random stream, so the noise is the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

function canvas(fill: RGB, width = W, height = H): Buffer {
  const out = Buffer.alloc(width * height * 3)
  for (let p = 0; p < width * height; p++) { out[p * 3] = fill[0]; out[p * 3 + 1] = fill[1]; out[p * 3 + 2] = fill[2] }
  return out
}

function paintRect(buf: Buffer, box: PixelBox, colour: RGB | ((x: number, y: number) => RGB), width = W): void {
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const c = typeof colour === 'function' ? colour(x, y) : colour
      const p = (y * width + x) * 3
      buf[p] = c[0]; buf[p + 1] = c[1]; buf[p + 2] = c[2]
    }
  }
}

const PANEL: RGB = [18, 18, 22]
/** The key as gpt-image-2 painted it (REPORT: about (243, 3, 235), ΔE 7.6 from pure magenta). */
const PAINTED_MAGENTA: RGB = [243, 3, 235]
const PAINTED_GREEN: RGB = [10, 234, 110]
const WINDOW: PixelBox = { x0: 0, y0: 0, x1: W, y1: 400 }

function noisyKey(key: RGB, seed = 7) {
  const next = rng(seed)
  return (): RGB => key.map((v) => Math.max(0, Math.min(255, Math.round(v + (next() - 0.5) * 16)))) as RGB
}

/** A slide: dark panel, a white headline bar below the window, and the window painted in `key`. */
function paintedSlide(key: RGB = PAINTED_MAGENTA): Buffer {
  const buf = canvas(PANEL)
  const noise = noisyKey(key)
  paintRect(buf, WINDOW, () => noise())
  paintRect(buf, { x0: 40, y0: 470, x1: 500, y1: 520 }, [245, 245, 245])
  return buf
}

async function photo(width = 800, height = 600): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3
      raw[p] = (x * 7 + y * 3) % 256
      raw[p + 1] = (x * 2 + y * 5) % 200
      raw[p + 2] = (x + y) % 180
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer()
}

describe('ENG-891 — detecting the painted window', () => {
  it('finds a noisy key window where it was asked for, solid, with nothing left over', () => {
    const det = detectPhotoWindows(paintedSlide(), W, H, 'magenta', [WINDOW])
    const [window] = det.windows
    expect(window.detected).toBe(true)
    expect(window.iou).toBeGreaterThan(0.98)
    expect(window.solidFill).toBeGreaterThan(0.99)
    expect(window.keyMeasured![0]).toBeGreaterThan(230)
    expect(det.farStrayPx).toBe(0)
    expect(det.keyTintedOutsidePct).toBeLessThan(0.1)
    expect(photoWindowGate(det, { prekeyed: true })).toEqual({ usable: true, reasons: [] })
  })

  it('reads a green key the same way', () => {
    const det = detectPhotoWindows(paintedSlide(PAINTED_GREEN), W, H, 'green', [WINDOW])
    expect(det.windows[0].detected).toBe(true)
    expect(photoWindowGate(det, { prekeyed: false }).usable).toBe(true)
  })

  it('un-mixes a painter-drawn fade from the key into the panel instead of calling it a missing window', async () => {
    const buf = paintedSlide()
    // A 60 px fade below the window, key → panel.
    paintRect(buf, { x0: 0, y0: 400, x1: W, y1: 460 }, (_x, y) => {
      const t = (y - 400) / 60
      return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + PANEL[i] * t)) as RGB
    })
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].fadePx).toBeGreaterThan(0)
    expect(photoWindowGate(det, { prekeyed: true }).usable).toBe(true)
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()] })
    expect(composite.residualKeyPx).toBe(0)
  })

  it('removes an anti-aliased halo round the window: no key fringe survives the composite', async () => {
    const buf = paintedSlide()
    // A 2 px half-and-half edge between the window and the panel.
    paintRect(buf, { x0: 0, y0: 400, x1: W, y1: 402 }, PAINTED_MAGENTA.map((k, i) => Math.round((k + PANEL[i]) / 2)) as RGB)
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].spillPx).toBeGreaterThan(0)
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()] })
    expect(composite.residualKeyPx).toBe(0)
    expect(composite.residualTintPx).toBeLessThan(W)
  })

  it('fails the gate when the key leaks into the palette (d3-00: a purple panel beside a magenta window)', () => {
    const buf = paintedSlide()
    paintRect(buf, { x0: 0, y0: 540, x1: W, y1: 675 }, [150, 40, 150])
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.keyTintedOutsidePct).toBeGreaterThan(2)
    expect(photoWindowGate(det, { prekeyed: true })).toEqual({ usable: false, reasons: ['key_leak'] })
  })

  it('fails on stray key left elsewhere, but folds a brushed fragment next to the window into it', () => {
    const stray = paintedSlide()
    paintRect(stray, { x0: 300, y0: 560, x1: 360, y1: 620 }, PAINTED_MAGENTA)
    expect(photoWindowGate(detectPhotoWindows(stray, W, H, 'magenta', [WINDOW]), { prekeyed: true }).reasons).toEqual(['stray_key'])
    const brushed = paintedSlide()
    // A ragged stroke 10 px below the window's edge (d6-03).
    paintRect(brushed, { x0: 100, y0: 410, x1: 200, y1: 418 }, PAINTED_MAGENTA)
    const det = detectPhotoWindows(brushed, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].absorbedPx).toBeGreaterThan(0)
    expect(det.farStrayPx).toBe(0)
  })

  it('fails when the window is not where the set puts its photo, or not there at all', () => {
    const moved = canvas(PANEL)
    paintRect(moved, { x0: 0, y0: 300, x1: W, y1: 675 }, PAINTED_MAGENTA)
    const det = detectPhotoWindows(moved, W, H, 'magenta', [{ x0: 0, y0: 0, x1: W, y1: 380 }])
    expect(photoWindowGate(det, { prekeyed: false }).reasons).toContain('window_misplaced')
    const none = detectPhotoWindows(canvas(PANEL), W, H, 'magenta', [WINDOW])
    expect(photoWindowGate(none, { prekeyed: false }).reasons).toEqual(['window_not_found'])
  })

  it('counts text painted over the window as window, and keeps it on top of the photo', async () => {
    const buf = paintedSlide()
    paintRect(buf, { x0: 60, y0: 300, x1: 480, y1: 340 }, [250, 250, 250])
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].fillRatio).toBeLessThan(0.95)
    expect(det.windows[0].solidFill).toBeGreaterThan(0.99)
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()] })
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const p = (320 * W + 270) * 3
    expect([data[p], data[p + 1], data[p + 2]]).toEqual([250, 250, 250])
  })
})

describe('ENG-891 — the gate on the feasibility run\'s own paints (results.json)', () => {
  const paint = (matteIou: number, solidFill: number, farStrayPx: number, keyTintedOutsidePct: number) =>
    ({ windows: [{ detected: true, matteIou, solidFill }], farStrayPx, keyTintedOutsidePct })
  it('agrees with the human review', () => {
    // d3-00 magenta, standard: the key leaked into a purple panel — visual fail.
    expect(photoWindowGate(paint(0.793, 0.996, 0, 7.694), { prekeyed: false }).reasons).toEqual(['key_leak'])
    // d3-00 magenta, pre-keyed: fixed.
    expect(photoWindowGate(paint(0.915, 1, 0, 0), { prekeyed: true }).usable).toBe(true)
    // d12-01 magenta and d6-03 magenta (a faint tint, visually fine).
    expect(photoWindowGate(paint(0.862, 0.996, 0, 0.001), { prekeyed: false }).usable).toBe(true)
    expect(photoWindowGate(paint(0.852, 0.973, 0, 0.052), { prekeyed: false }).usable).toBe(true)
    // d9-04 green, standard: the inset window went full-bleed (IoU 0.476).
    expect(photoWindowGate(paint(0.476, 0.998, 0, 0), { prekeyed: false }).reasons).toEqual(['window_misplaced'])
    // d9-04 pre-keyed (confirmation run): 0.665, composited cleanly — passes the pre-keyed bar.
    expect(photoWindowGate(paint(0.665, 1, 0, 0), { prekeyed: true }).usable).toBe(true)
    // d6-04 standard: 0.629 — passes the plain bar, fails a pre-keyed one it would never be held to.
    expect(photoWindowGate(paint(0.629, 1, 0, 0), { prekeyed: false }).usable).toBe(true)
  })
})

describe('ENG-891 — compositing the photo', () => {
  it('writes the photo byte for byte inside the window\'s solid core', async () => {
    const buf = paintedSlide()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    const source = await photo()
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [source] })
    expect(composite.photoPixelsUntouched).toBe(true)
    expect(composite.untouchedPct).toBeGreaterThan(98)
    // Independently: the core of the window is the fitted photo's own pixels.
    const box = det.windows[0].matteBox!
    const fitted = await fitPhotoToWindow(source, box.x1 - box.x0, box.y1 - box.y0)
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    for (const [x, y] of [[20, 20], [270, 200], [500, 380]]) {
      const out = (y * W + x) * 3
      const src = ((y - box.y0) * (box.x1 - box.x0) + (x - box.x0)) * 3
      expect([data[out], data[out + 1], data[out + 2]]).toEqual([fitted.raw[src], fitted.raw[src + 1], fitted.raw[src + 2]])
    }
    // The panel below is untouched paint.
    const panel = (600 * W + 20) * 3
    expect([data[panel], data[panel + 1], data[panel + 2]]).toEqual(PANEL)
  })

  it('draws the reference\'s fade in code when the painter drew a hard edge', async () => {
    const buf = paintedSlide()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()], fades: ['bottom'] })
    expect(composite.codeFade).toEqual([true])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    // The last row of the window is (almost) the panel colour.
    const p = (398 * W + 270) * 3
    expect(Math.abs(data[p] - PANEL[0])).toBeLessThan(12)
  })

  it('never enlarges past 2x: a window that needs more gets the photo at 2x, letterboxed on the panel colour, with the TRUE scale recorded (review, 1 Oct)', async () => {
    const fitted = await fitPhotoToWindow(await photo(200, 150), 540, 400, { background: [18, 18, 22] })
    expect(fitted.neededScale).toBeCloseTo(2.7, 1)
    expect(fitted.scale).toBeLessThanOrEqual(2)
    expect(fitted.letterbox).toEqual({ left: 70, top: 50, width: 400, height: 300 })
    expect(fitted.edits).toEqual(['upscale_2.00x_lanczos3_sharpen', 'letterboxed_window_needed_2.70x'])
    // The band around the photo is the panel colour, exactly.
    expect([fitted.raw[0], fitted.raw[1], fitted.raw[2]]).toEqual([18, 18, 22])
    // Within 2x it is a plain cover fit, its scale recorded as it is.
    const within = await fitPhotoToWindow(await photo(300, 225), 540, 400)
    expect(within.letterbox).toBeUndefined()
    expect(within.edits).toEqual([`upscale_${within.neededScale.toFixed(2)}x_lanczos3_sharpen`])
  })

  it('de-spills only the matte\'s edge band, feathered: a near-key panel further out keeps its colour (review, 1 Oct)', async () => {
    const buf = paintedSlide()
    // A panel with a faint magenta lean, 30 px below the window: not a halo, the set's own colour.
    const NEAR_KEY: RGB = [60, 50, 58]
    paintRect(buf, { x0: 300, y0: 430, x1: 540, y1: 460 }, NEAR_KEY)
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()] })
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => { const p = (y * W + x) * 3; return [data[p], data[p + 1], data[p + 2]] }
    expect(at(400, 445)).toEqual(NEAR_KEY)
  })

  it('upscales a small photo with lanczos3 and a mild sharpen, never generatively, and says so', async () => {
    const fitted = await fitPhotoToWindow(await photo(400, 300), 540, 400)
    expect(fitted.scale).toBeGreaterThan(1.3)
    expect(fitted.edits[0]).toMatch(/^upscale_1\.\d\dx_lanczos3_sharpen$/)
    const same = await fitPhotoToWindow(await photo(1600, 1200), 540, 400)
    expect(same.edits).toEqual([])
  })

  it('a full-bleed window fading at the bottom edge still gets its fade, read from the panel beside it (review, 1 Oct)', async () => {
    // Design 3: the photo runs to the slide's bottom edge; nothing lies below it to sample.
    const FULL_BLEED: PixelBox = { x0: 0, y0: 275, x1: W, y1: H }
    const buf = canvas(PANEL)
    const noise = noisyKey(PAINTED_MAGENTA)
    paintRect(buf, FULL_BLEED, () => noise())
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FULL_BLEED])
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()], fades: ['bottom'] })
    expect(composite.codeFade).toEqual([true])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const p = ((H - 1) * W + 270) * 3
    expect(Math.abs(data[p] - PANEL[0])).toBeLessThan(12)
    expect(Math.abs(data[p + 2] - PANEL[2])).toBeLessThan(12)
  })

  it('the hard composite refuses a paste that covers a fifth of one word (review, 1 Oct: the bar was a quarter)', async () => {
    const painted = paintedSlide()
    // A word whose top 20% dips into the window's box (y 0..400 of 675).
    const word = { x: 0.1, y: (400 - 12) / H, width: 0.3, height: 60 / H }
    expect(await hardCompositePhoto({ painted, width: W, height: H, box: WINDOW, photo: await photo(), key: 'magenta', textBoxes: [word] })).toEqual({ refused: 'covers_copy' })
  })

  it('a pre-keyed reference is brought under the provider\'s byte ceiling, and its key stays exact (review, 1 Oct)', async () => {
    // A busy photographic reference: noise does not compress, so a 1536 px PNG would pass 4 MB.
    const w = 2400, h = 3000
    const raw = Buffer.alloc(w * h * 3)
    const next = rng(11)
    for (let i = 0; i < raw.length; i++) raw[i] = Math.floor(next() * 256)
    const reference = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer()
    const keyed = await prekeyReference(reference, [{ x: 0, y: 0, width: 1, height: 0.5 }], 'magenta')
    expect(keyed.length).toBeLessThanOrEqual(4_000_000)
    const { data, info } = await sharp(keyed).raw().toBuffer({ resolveWithObject: true })
    expect(Math.max(info.width, info.height)).toBeLessThanOrEqual(1536)
    const centre = (Math.floor(info.height / 4) * info.width + Math.floor(info.width / 2)) * info.channels
    expect([data[centre], data[centre + 1], data[centre + 2]]).toEqual([255, 0, 255])
  })

  it('the hard composite pastes into the requested box, and refuses to cover the copy or leave key behind', async () => {
    const painted = paintedSlide()
    const box = WINDOW
    const placed = await hardCompositePhoto({ painted, width: W, height: H, box, photo: await photo(), key: 'magenta', textBoxes: [{ x: 0.07, y: 0.7, width: 0.85, height: 0.07 }] })
    expect('png' in placed).toBe(true)
    const covering = await hardCompositePhoto({ painted, width: W, height: H, box, photo: await photo(), key: 'magenta', textBoxes: [{ x: 0.1, y: 0.2, width: 0.5, height: 0.05 }] })
    expect(covering).toEqual({ refused: 'covers_copy' })
    const leftover = paintedSlide()
    paintRect(leftover, { x0: 300, y0: 560, x1: 360, y1: 620 }, PAINTED_MAGENTA)
    expect(await hardCompositePhoto({ painted: leftover, width: W, height: H, box, photo: await photo(), key: 'magenta' })).toEqual({ refused: 'key_outside_box' })
  })
})

describe('review round 2 — one median sampler, a histogram', () => {
  it('gives the per-channel median a sort would', () => {
    const next = rng(3)
    const data = Array.from({ length: 3 * 1001 }, () => Math.floor(next() * 256))
    const offsets = Array.from({ length: 1001 }, (_, i) => i * 3)
    const sorted = [0, 1, 2].map((ch) => offsets.map((o) => data[o + ch]).sort((a, b) => a - b)[500])
    expect(medianColour(data, offsets)).toEqual(sorted)
    expect(medianColour(data, [])).toBeUndefined()
  })
})

describe('ENG-891 — the key, the geometry, the words', () => {
  it('chooses the key furthest from the STYLE description\'s palette', () => {
    // d3-00: a purple reference photo — magenta would leak; the description chose green.
    expect(choosePhotoWindowKey(['#6b3096', '#dba821', '#000000', '#ffffff', '#7b6127', '#e2e2e7']).key).toBe('green')
    // d2-00: black, white and a lime accent — magenta.
    expect(choosePhotoWindowKey(['#111216', '#f1f1f1', '#cad52b', '#868a8f', '#45474c', '#b8bcc2']).key).toBe('magenta')
    expect(choosePhotoWindowKey([]).key).toBe('magenta')
  })

  it('projects a full-bleed spot onto GPT\'s 1080x1440 canvas and back onto the delivered slide', () => {
    const slide = { width: 1080, height: 1350 }
    const provider = providerWindowBox({ x: 0, y: 0, width: 1, height: 0.7 }, slide, 45)
    expect(provider).toEqual({ x0: 0, y0: 0, x1: 1080, y1: 990 })
    expect(slideWindowBox(provider, slide, 45)).toEqual({ x0: 0, y0: 0, x1: 1080, y1: 945 })
    const inset = providerWindowBox({ x: 0.03, y: 0.58, width: 0.94, height: 0.4 }, slide, 0)
    expect(boxIou(inset, { x0: 32, y0: 783, x1: 1048, y1: 1323 })).toBeGreaterThan(0.99)
  })

  it('states the window with the recommended wording', () => {
    const block = buildPhotoWindowBlock({ boxes: [{ x0: 0, y0: 0, x1: 1080, y1: 1053 }], canvas: { width: 1080, height: 1440 }, key: 'magenta', prekeyed: true, overlayRoles: ['headline'] })
    expect(block).toContain('#FF00FF')
    expect(block).toContain('x 0 to 1080 px and y 0 to 1053 px of your 1080 x 1440 canvas')
    expect(block).toContain('already shows the window as a flat #FF00FF block')
    expect(block).toContain('hard straight edges')
    expect(block).toContain('fade into the background')
    expect(block).toContain('describes the photograph that goes INTO the window later')
    expect(block).toContain('Do not use #FF00FF, or any colour close to it, anywhere outside the window')
    expect(block).toContain('the headline STYLE sets over its photograph')
    expect(buildPhotoWindowBlock({ boxes: [{ x0: 0, y0: 0, x1: 10, y1: 10 }], canvas: { width: 1080, height: 1350 }, key: 'green', prekeyed: false, overlayRoles: [] }))
      .not.toContain('already shows the window')
  })

  it('pre-keys the STYLE reference: its photo spot becomes a flat key block', async () => {
    const reference = await sharp({ create: { width: 200, height: 250, channels: 3, background: '#223344' } }).png().toBuffer()
    const keyed = await prekeyReference(reference, [{ x: 0, y: 0, width: 1, height: 0.5 }], 'green')
    const { data } = await sharp(keyed).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([data[(10 * 200 + 10) * 3], data[(10 * 200 + 10) * 3 + 1], data[(10 * 200 + 10) * 3 + 2]]).toEqual([0, 255, 102])
    expect([data[(200 * 200 + 10) * 3], data[(200 * 200 + 10) * 3 + 1]]).toEqual([0x22, 0x33])
  })
})

/**
 * Staging, 29 Sep (run 3b546bef, Design 3 "Full-Bleed Hero") — measured on the set's eight real
 * references: the photo fades into a pure-black (#000) panel that begins at 0.68–0.70 of the height,
 * but the analysis cut three of the spots at 0.58 (where the photo turned dark), and two of the four
 * painted windows ended on a hard edge. These synthetic references have the same shape.
 */
describe('staging 29 Sep — a reference\'s spot, read from its own pixels', () => {
  const RW = 540, RH = 675
  /** A textured photo (never flat: a new colour every few px). */
  const texture = (x: number, y: number): RGB => [60 + ((x * 7 + y * 3) % 170), 50 + ((x * 3 + y * 5) % 150), 40 + ((x + y * 2) % 160)]
  function reference(paint: (x: number, y: number) => RGB) {
    const data = Buffer.alloc(RW * RH * 3)
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) data.set(paint(x, y), (y * RW + x) * 3)
    return { data, width: RW, height: RH, channels: 3 }
  }
  /** Design 3: photo, darkening from 0.5 to black at 0.69, then #000 with two lines of white copy. */
  const design3 = reference((x, y) => {
    const f = y / RH
    if (f < 0.69) {
      const t = f < 0.5 ? 0 : (f - 0.5) / 0.19
      return texture(x, y).map((v) => Math.round(v * (1 - t))) as RGB
    }
    const copyRow = (f >= 0.72 && f < 0.74) || (f >= 0.78 && f < 0.8)
    return copyRow && x > 60 && x < 480 && x % 9 < 4 ? [255, 255, 255] : [0, 0, 0]
  })

  it('runs a spot the analysis cut in the gradient on to where the flat panel begins, and reads its fade', () => {
    const reading = readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.585 })
    expect(reading.panel).toBe('flat')
    expect(reading.fade).toBe('bottom')
    expect(reading.box.y).toBe(0)
    expect(reading.box.height).toBeGreaterThan(0.66)
    expect(reading.box.height).toBeLessThanOrEqual(0.69)
    expect(reading.runOn).toBeGreaterThan(0.07)
    // A spot already on the panel's top keeps its box; the fade is still read.
    const onPanel = readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.69 })
    expect(onPanel).toMatchObject({ box: { x: 0, y: 0, width: 1, height: 0.69 }, runOn: 0, fade: 'bottom', panel: 'flat' })
  })

  it('a photo that ends on a hard edge over a flat panel is neither run on nor faded', () => {
    const hard = reference((x, y) => (y < 0.6 * RH ? texture(x, y) : [18, 18, 22]))
    expect(readReferencePhotoSpot(hard, { x: 0, y: 0, width: 1, height: 0.6 })).toEqual({ box: { x: 0, y: 0, width: 1, height: 0.6 }, runOn: 0, panel: 'flat' })
  })

  it('a full-bleed photo under a tint (Design 3\'s closing card) has no panel: the spot is left as the analysis gave it', () => {
    const tinted = reference((x, y) => texture(x, y).map((v) => Math.round(v * 0.45)) as RGB)
    expect(readReferencePhotoSpot(tinted, { x: 0, y: 0, width: 1, height: 0.478 })).toEqual({ box: { x: 0, y: 0, width: 1, height: 0.478 }, runOn: 0, panel: 'none' })
  })

  it('review round 2 — a dark foreground ending on a hard edge is no fade, run on or not: only a real gradient into the panel is', () => {
    // A night photo: bright sky, a dark textured foreground (luminance ~40) to 0.6, then a hard edge onto black.
    const night = reference((x, y) => {
      const f = y / RH
      if (f >= 0.6) return [0, 0, 0]
      if (f < 0.35) return texture(x, y)
      const dark = 25 + ((x * 5 + y * 3) % 30)
      return [dark, dark, dark + 5]
    })
    expect(readReferencePhotoSpot(night, { x: 0, y: 0, width: 1, height: 0.6 })).toEqual({ box: { x: 0, y: 0, width: 1, height: 0.6 }, runOn: 0, panel: 'flat' })
    // The same photo darkening steadily into the panel IS a fade.
    const graded = reference((x, y) => {
      const f = y / RH
      if (f >= 0.6) return [0, 0, 0]
      const t = f < 0.4 ? 0 : (f - 0.4) / 0.2
      return texture(x, y).map((v) => Math.round(v * (1 - t))) as RGB
    })
    expect(readReferencePhotoSpot(graded, { x: 0, y: 0, width: 1, height: 0.6 })).toMatchObject({ fade: 'bottom', runOn: 0 })
  })

  it('review round 2 — one edge threshold: a spot ending at 0.988 touches the slide\'s foot (no inner edge to read, asked for to the canvas edge)', () => {
    expect(readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.988 })).toMatchObject({ panel: 'not_measured', runOn: 0 })
    expect(providerWindowBox({ x: 0, y: 0, width: 1, height: 0.988 }, { width: 1080, height: 1350 }, 45).y1).toBe(1440)
    expect(readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.98 }).panel).not.toBe('not_measured')
  })

  it('review round 1 — never runs on past the layout\'s copy: the limit bounds the run-on, and a spot already past it never shrinks', () => {
    const limited = readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.585 }, { limits: { bottom: 0.62 } })
    expect(limited.box.height).toBeCloseTo(0.62, 2)
    expect(limited.box.height).toBeLessThanOrEqual(0.62)
    expect(limited).toMatchObject({ stoppedAt: 'copy', panel: 'flat' })
    // A limit past the flat panel's top leaves the pixels' stop.
    expect(readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.585 }, { limits: { bottom: 0.9 } })).toMatchObject({ stoppedAt: 'flat_panel' })
    // A spot whose edge is already at (or past) the limit is not run on, and not cut.
    expect(readReferencePhotoSpot(design3, { x: 0, y: 0, width: 1, height: 0.585 }, { limits: { bottom: 0.5 } })).toMatchObject({ box: { x: 0, y: 0, width: 1, height: 0.585 }, runOn: 0 })
  })

  it('a photo at the foot fading up into a panel above is read the same way; an inset spot is not measured', () => {
    const flipped = { ...design3, data: Buffer.alloc(design3.data.length) }
    for (let y = 0; y < RH; y++) design3.data.copy(flipped.data, (RH - 1 - y) * RW * 3, y * RW * 3, (y + 1) * RW * 3)
    const reading = readReferencePhotoSpot(flipped, { x: 0, y: 0.415, width: 1, height: 0.585 })
    expect(reading).toMatchObject({ fade: 'top', panel: 'flat' })
    expect(reading.box.y).toBeLessThan(0.34)
    expect(reading.box.y + reading.box.height).toBeCloseTo(1, 5)
    expect(readReferencePhotoSpot(design3, { x: 0.1, y: 0.1, width: 0.8, height: 0.4 })).toMatchObject({ runOn: 0, panel: 'not_measured' })
  })
})

describe('staging 29 Sep — a window the painter shrank runs on over the plain panel it left', () => {
  /** The requested window is the top 400 px; the painter keyed only the top 266 (two thirds). */
  function shrunk(): Buffer {
    const buf = canvas(PANEL)
    const noise = noisyKey(PAINTED_MAGENTA)
    paintRect(buf, { x0: 0, y0: 0, x1: W, y1: 266 }, () => noise())
    paintRect(buf, { x0: 40, y0: 470, x1: 500, y1: 520 }, [245, 245, 245])
    return buf
  }

  it('the photo reaches the requested edge, and the code fade is drawn there', async () => {
    const buf = shrunk()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    const [window] = det.windows
    expect(window.runOnPx).toBe(W * (400 - 266))
    expect(window.matteBox).toEqual({ x0: 0, y0: 0, x1: W, y1: 400 })
    expect(window.matteIou).toBeGreaterThan(0.99)
    expect(photoWindowGate(det, { prekeyed: true })).toEqual({ usable: true, reasons: [] })
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()], fades: ['bottom'] })
    expect(composite.placedBoxes).toEqual([{ x0: 0, y0: 0, x1: W, y1: 400 }])
    expect(composite.codeFade).toEqual([true])
    expect(composite.residualKeyPx).toBe(0)
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => { const p = (y * W + x) * 3; return [data[p], data[p + 1], data[p + 2]] }
    // Photo, not panel, where the painter left plain panel (above the fade band).
    expect(at(270, 280)).not.toEqual(PANEL)
    // The copy below the requested box is untouched paint.
    expect(at(270, 490)).toEqual([245, 245, 245])
    expect(at(270, 440)).toEqual(PANEL)
  })

  for (const soft of [5, 8, 10]) {
    it(`review round 1 — a ${soft} px soft edge left at the old window edge is photo end to end after the run-on: no seam row`, async () => {
      const buf = shrunk()
      // The painter's anti-aliased edge: key blending into the panel over `soft` rows below the window.
      paintRect(buf, { x0: 0, y0: 266, x1: W, y1: 266 + soft }, (_x, y) => {
        const t = (y - 266 + 1) / (soft + 1)
        return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + PANEL[i] * t)) as RGB
      })
      const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
      expect(det.windows[0].runOnPx).toBeGreaterThan(0)
      expect(det.windows[0].matteBox).toEqual({ x0: 0, y0: 0, x1: W, y1: 400 })
      // One flat colour photo: every window pixel away from the new edge must be exactly it.
      const PHOTO: RGB = [200, 120, 60]
      const flat = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
      const composite = await compositePhotoWindows({ painted: buf, det, photos: [flat] })
      const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
      const row = (y: number) => {
        const values = new Set<string>()
        for (let x = 2; x < W - 2; x += 3) { const p = (y * W + x) * 3; values.add(`${data[p]},${data[p + 1]},${data[p + 2]}`) }
        return [...values]
      }
      for (let y = 250; y < 290; y++) expect(row(y)).toEqual([PHOTO.join(',')])
    })
  }

  it('review round 2 — runs on only over the panel sampled AROUND the window: a white rule painted under it on a black panel survives', async () => {
    const buf = shrunk()
    // A 10 px white rule right under the window, the panel dark below it.
    paintRect(buf, { x0: 0, y0: 266, x1: W, y1: 276 }, [245, 245, 245])
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].runOnPx).toBe(0)
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await photo()] })
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    for (const y of [266, 268, 271, 273, 275]) {
      const p = (y * W + 270) * 3
      expect([data[p], data[p + 1], data[p + 2]]).toEqual([245, 245, 245])
    }
  })

  it('review round 2 — on an inset window the reopened band is the bottom edge only: side edges keep their feather, a panel-coloured glyph over the edge keeps its matte', async () => {
    const INSET: PixelBox = { x0: 100, y0: 60, x1: 440, y1: 400 }
    const buf = canvas(PANEL)
    // Keyed 60..266 with soft (anti-aliased) edges on all three open sides, 6 px each.
    paintRect(buf, { x0: 100, y0: 60, x1: 440, y1: 272 }, (x, y) => {
      const toSide = Math.min(x - 100, 439 - x)
      const toBottom = 271 - y
      const t = Math.max(0, 1 - Math.min(toSide, toBottom) / 6)
      return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + PANEL[i] * t)) as RGB
    })
    // A panel-coloured headline glyph painted over the window near its bottom edge, anti-aliased
    // into the key over 2 px (its border pixels are partly keyed and mixed with the panel colour).
    const GLYPH = { x0: 200, y0: 238, x1: 262, y1: 254 }
    paintRect(buf, GLYPH, (x, y) => {
      const inside = Math.min(x - GLYPH.x0, GLYPH.x1 - 1 - x, y - GLYPH.y0, GLYPH.y1 - 1 - y)
      const t = inside >= 2 ? 1 : (inside + 1) / 3
      return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + PANEL[i] * t)) as RGB
    })
    const det = detectPhotoWindows(buf, W, H, 'magenta', [INSET])
    const [window] = det.windows
    expect(window.runOnPx).toBeGreaterThan(0)
    const PHOTO: RGB = [200, 120, 60]
    const flat = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [flat] })
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => { const p = (y * W + x) * 3; return [data[p], data[p + 1], data[p + 2]] }
    // The side edges' soft columns (3 px in: not the 1 px feather) are still a mix of photo and
    // panel, far above the bottom band too: the reopen never walks up the side edges.
    for (const y of [120, 200, 262]) {
      expect(at(103, y)).not.toEqual(PHOTO)
      expect(at(436, y)).not.toEqual(PHOTO)
    }
    // The glyph over the window keeps its anti-aliased border: it is not thinned into the photo.
    expect(at(230, 246)).toEqual(PANEL)
    expect(at(GLYPH.x0, 246)).not.toEqual(PHOTO)
    expect(at(230, GLYPH.y1 - 1)).not.toEqual(PHOTO)
    // The bottom edge's own soft band, between the glyph and the sides, is photo: no seam.
    for (let y = 262; y < 280; y++) expect(at(330, y)).toEqual(PHOTO)
  })

  it('review round 2 — draws a scrim over the photo toward the slide\'s edge, and the photo stays byte-true outside it', async () => {
    // A window on the slide's foot, headline set on the photo over a dark gradient.
    const FOOT: PixelBox = { x0: 0, y0: 200, x1: W, y1: H }
    const buf = canvas(PANEL)
    paintRect(buf, FOOT, () => PAINTED_MAGENTA)
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FOOT])
    const PHOTO: RGB = [200, 160, 120]
    const flat = await sharp({ create: { width: 800, height: 900, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [flat], scrims: [{ side: 'bottom', extent: 0.5, opacity: 0.9 }] })
    expect(composite.codeScrim).toEqual([true])
    expect(composite.codeFade).toEqual([false])
    expect(composite.photoPixelsUntouched).toBe(true)
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (y: number) => { const p = (y * W + 270) * 3; return [data[p], data[p + 1], data[p + 2]] }
    // Untouched above the scrim; darker and darker toward the foot, 90% black at the edge.
    expect(at(260)).toEqual(PHOTO)
    expect(at(500)[0]).toBeLessThan(at(460)[0])
    expect(at(H - 1)[0]).toBeLessThanOrEqual(Math.round(PHOTO[0] * 0.1) + 3)
  })

  it('stops at anything the painter drew in the gap (a logo), and never runs on over a fade it painted', () => {
    const withLogo = shrunk()
    paintRect(withLogo, { x0: 220, y0: 300, x1: 320, y1: 390 }, [220, 20, 30])
    // Stopped 12 rows short of it (review, round 3), so its anti-aliasing is never covered and the
    // code fade meets the panel before it.
    expect(detectPhotoWindows(withLogo, W, H, 'magenta', [WINDOW]).windows[0].matteBox).toEqual({ x0: 0, y0: 0, x1: W, y1: 288 })
    const faded = shrunk()
    paintRect(faded, { x0: 0, y0: 266, x1: W, y1: 330 }, (_x, y) => {
      const t = (y - 266) / 64
      return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + PANEL[i] * t)) as RGB
    })
    expect(detectPhotoWindows(faded, W, H, 'magenta', [WINDOW]).windows[0].runOnPx).toBe(0)
  })

  it('review round 3 — thin painted content in the gap survives: a 2 px rule and an ascender\'s tip stop the run-on, and a lone dot in a row it takes stays paint', async () => {
    const WHITE: RGB = [245, 245, 245]
    const PHOTO: RGB = [200, 120, 60]
    const flat = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composited = async (buf: Buffer) => {
      const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
      const { data } = await sharp((await compositePhotoWindows({ painted: buf, det, photos: [flat] })).png).raw().toBuffer({ resolveWithObject: true })
      return { det, at: (x: number, y: number) => { const q = (y * W + x) * 3; return [data[q], data[q + 1], data[q + 2]] } }
    }
    // A 2 px rule across the gap at 340: the run-on stops 12 rows short, the rule is untouched.
    const ruled = shrunk()
    paintRect(ruled, { x0: 0, y0: 340, x1: W, y1: 342 }, WHITE)
    const rule = await composited(ruled)
    expect(rule.det.windows[0].matteBox).toEqual({ x0: 0, y0: 0, x1: W, y1: 328 })
    for (const x of [10, 270, 530]) { expect(rule.at(x, 340)).toEqual(WHITE); expect(rule.at(x, 341)).toEqual(WHITE) }
    // One ascender's tip, 4 px wide (0.7% of the row: the old 99% rule called the row plain and
    // turned the tip into photo). It stops the run-on too, and survives.
    const tipped = shrunk()
    paintRect(tipped, { x0: 300, y0: 336, x1: 304, y1: 346 }, WHITE)
    const tip = await composited(tipped)
    expect(tip.det.windows[0].matteBox!.y1).toBe(324)
    for (let y = 336; y < 346; y++) expect(tip.at(301, y)).toEqual(WHITE)
    // A lone 1 px dot inside a row the run-on takes: the row is plain, but only its panel becomes photo.
    const dotted = shrunk()
    paintRect(dotted, { x0: 150, y0: 300, x1: 151, y1: 301 }, WHITE)
    const dot = await composited(dotted)
    expect(dot.det.windows[0].matteBox).toEqual({ x0: 0, y0: 0, x1: W, y1: 400 })
    expect(dot.at(150, 300)).toEqual(WHITE)
    expect(dot.at(160, 300)).toEqual(PHOTO)
  })

  it('review round 3 — a white headline just below the run-on: the code fade ends on the panel around the window, never on the headline', async () => {
    const buf = shrunk()
    // The headline's cap line 12 px under the run-on's stop, the rows the old fade sampled.
    paintRect(buf, { x0: 0, y0: 300, x1: W, y1: 336 }, [250, 250, 250])
    const det = detectPhotoWindows(buf, W, H, 'magenta', [WINDOW])
    expect(det.windows[0].matteBox!.y1).toBe(288)
    expect(det.windows[0].panel).toEqual(PANEL)
    const PHOTO: RGB = [200, 120, 60]
    const flat = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [flat], fades: ['bottom'] })
    expect(composite.codeFade).toEqual([true])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => { const q = (y * W + x) * 3; return [data[q], data[q + 1], data[q + 2]] }
    // The window's last row IS the panel colour (the fade's end), the headline far off it.
    expect(at(270, 287)).toEqual(PANEL)
    for (const y of [270, 280, 286]) expect(at(270, y)[0]).toBeLessThan(PHOTO[0])
    for (const y of [270, 280, 286]) expect(at(270, y)[1]).toBeLessThanOrEqual(PHOTO[1])
    // The rows between the window and the headline are paint, untouched.
    expect(at(270, 294)).toEqual(PANEL)
  })

  it('review round 3 — a window can fade at its top AND its foot, both drawn', async () => {
    const MID: PixelBox = { x0: 0, y0: 150, x1: W, y1: 450 }
    const buf = canvas(PANEL)
    paintRect(buf, MID, () => PAINTED_MAGENTA)
    const det = detectPhotoWindows(buf, W, H, 'magenta', [MID])
    const PHOTO: RGB = [200, 120, 60]
    const flat = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [flat], fades: [['top', 'bottom']] })
    expect(composite.codeFade).toEqual([true])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (y: number) => { const q = (y * W + 270) * 3; return [data[q], data[q + 1], data[q + 2]] }
    expect(at(150)).toEqual(PANEL)
    expect(at(449)).toEqual(PANEL)
    expect(at(300)).toEqual(PHOTO)
  })

  it('review round 3 — a scrim per edge (a masthead\'s and a headline\'s), each over its analysed height in pixels, not a share of a taller window', async () => {
    const FULL: PixelBox = { x0: 0, y0: 0, x1: W, y1: H }
    const buf = canvas(PANEL)
    paintRect(buf, FULL, () => PAINTED_MAGENTA)
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FULL])
    const PHOTO: RGB = [200, 160, 120]
    const flat = await sharp({ create: { width: 800, height: 1000, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
    const composite = await compositePhotoWindows({
      painted: buf, det, photos: [flat],
      scrims: [[{ side: 'top', extent: 0.5, opacity: 0.8, bandPx: 60 }, { side: 'bottom', extent: 0.5, opacity: 0.9, bandPx: 120 }]],
    })
    expect(composite.codeScrim).toEqual([true])
    expect(composite.photoPixelsUntouched).toBe(true)
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (y: number) => { const q = (y * W + 270) * 3; return [data[q], data[q + 1], data[q + 2]] }
    // Both edges darkened…
    expect(at(0)[0]).toBeLessThanOrEqual(Math.round(PHOTO[0] * 0.2) + 3)
    expect(at(H - 1)[0]).toBeLessThanOrEqual(Math.round(PHOTO[0] * 0.1) + 3)
    // …each over its own pixel height: untouched past 60 px from the top and 120 px from the foot,
    // where half the window (337 px) would still be scrimmed.
    expect(at(61)).toEqual(PHOTO)
    expect(at(H - 1 - 121)).toEqual(PHOTO)
    expect(at(H - 1 - 100)[0]).toBeLessThan(PHOTO[0])
  })
})

/** A pixel this tinted toward magenta reads as purple on the slide (the detector's own TINT). */
const TINT_SEEN = 16

describe('ENG-1358 — a full-bleed window whose painter faded the key into its own backdrop', () => {
  // Production 18 Oct (A47 News, "Expo City turns into mini Iraq", slides 1 and 5): the whole slide was
  // asked for as the window, the photo runs under a dark tint to the edge, and the painter faded the
  // key into a near-black backdrop behind the copy. Un-mixed, that fade showed around the caption as a
  // jagged mosaic, and the key-tinted counters of the headline's letters stayed purple.
  const FULL: PixelBox = { x0: 0, y0: 0, x1: W, y1: H }
  const BACKDROP: RGB = [14, 11, 17]
  const WHITE: RGB = [243, 243, 242]
  const PHOTO: RGB = [200, 160, 120]
  const SCRIM = { side: 'bottom' as const, extent: 0.5, opacity: 0.85, bandPx: 300 }
  const tintOf = (c: ArrayLike<number>, o: number) => Math.min(c[o], c[o + 2]) - c[o + 1]

  function fadedSlide(): Buffer {
    const buf = canvas(BACKDROP)
    const noise = noisyKey(PAINTED_MAGENTA)
    paintRect(buf, { x0: 0, y0: 0, x1: W, y1: 420 }, () => noise())
    paintRect(buf, { x0: 0, y0: 420, x1: W, y1: 640 }, (_x, y) => {
      const t = (y - 420) / 220
      return PAINTED_MAGENTA.map((k, i) => Math.round(k * (1 - t) + BACKDROP[i] * t)) as RGB
    })
    // The headline's "o": a white ring whose counter keeps the fade's colour (key-tinted, enclosed),
    // its inner edge anti-aliased half and half with that fade (the ring production showed).
    paintRect(buf, { x0: 90, y0: 440, x1: 150, y1: 500 }, (x, y) => {
      const p = (y * W + x) * 3
      const r = Math.hypot(x - 120, y - 470)
      const under: RGB = [buf[p], buf[p + 1], buf[p + 2]]
      if (r <= 18 && r >= 9) return WHITE
      return r >= 8 && r < 9 ? under.map((v, i) => Math.round((v + WHITE[i]) / 2)) as RGB : under
    })
    // Two lines of body copy set on the fade, and a source line on the backdrop past it.
    paintRect(buf, { x0: 60, y0: 520, x1: 480, y1: 536 }, WHITE)
    paintRect(buf, { x0: 60, y0: 556, x1: 400, y1: 570 }, WHITE)
    paintRect(buf, { x0: 60, y0: 650, x1: 300, y1: 660 }, WHITE)
    return buf
  }

  async function flatPhoto() {
    return sharp({ create: { width: 800, height: 1000, channels: 3, background: { r: PHOTO[0], g: PHOTO[1], b: PHOTO[2] } } }).png().toBuffer()
  }

  it('lays the photo over the painter\'s fade and its enclosed counters, keeps the copy, and lets the code scrim draw the tint', async () => {
    const buf = fadedSlide()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FULL])
    expect(det.windows[0].fadePx / W).toBeGreaterThan(12)
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await flatPhoto()], scrims: [[SCRIM]], underTint: [true] })
    expect(composite.painterFadeReplaced).toEqual([true])
    expect(composite.codeScrim).toEqual([true])
    // The photo runs on over the backdrop past the fade, to the requested edge.
    expect(composite.placedBoxes).toEqual([FULL])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => { const o = (y * W + x) * 3; return [data[o], data[o + 1], data[o + 2]] }
    // No key tint left anywhere: not in the fade, not in the letter's counter.
    let tinted = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tintOf(data, (y * W + x) * 3) >= TINT_SEEN) tinted++
    expect(tinted).toBe(0)
    // Away from the copy the fade and the backdrop are the photo under the scrim: its own hue, only darker.
    for (const [x, y] of [[300, 470], [500, 545], [30, 590], [450, 600], [120, 470], [400, 655], [270, 668]]) {
      const c = at(x, y)
      const share = c[0] / PHOTO[0]
      expect(share).toBeLessThanOrEqual(1)
      for (let ch = 0; ch < 3; ch++) expect(Math.abs(c[ch] - PHOTO[ch] * share)).toBeLessThanOrEqual(4)
    }
    // The copy stays on top, on the fade and on the backdrop.
    expect(at(270, 528)).toEqual(WHITE)
    expect(at(120, 452)).toEqual(WHITE)
    expect(at(180, 655)).toEqual(WHITE)
  })

  it('without the flag (any window not under a tint) the fade is un-mixed as before and the counter keeps the key tint', async () => {
    const buf = fadedSlide()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FULL])
    const composite = await compositePhotoWindows({ painted: buf, det, photos: [await flatPhoto()], scrims: [[SCRIM]] })
    expect(composite.painterFadeReplaced).toEqual([false])
    const { data } = await sharp(composite.png).raw().toBuffer({ resolveWithObject: true })
    expect(tintOf(data, (470 * W + 120) * 3)).toBeGreaterThanOrEqual(TINT_SEEN)
  })

  it('leaves the painter\'s fade alone when no code scrim stands in for it, or when the painter drew no fade', async () => {
    const buf = fadedSlide()
    const det = detectPhotoWindows(buf, W, H, 'magenta', [FULL])
    const photoPng = await flatPhoto()
    const plain = await compositePhotoWindows({ painted: buf, det, photos: [photoPng] })
    const noScrim = await compositePhotoWindows({ painted: buf, det, photos: [photoPng], underTint: [true] })
    expect(noScrim.painterFadeReplaced).toEqual([false])
    expect(noScrim.png.equals(plain.png)).toBe(true)
    // A hard-keyed full-bleed window (slide 2 of the same deck): nothing to replace.
    const hard = canvas(BACKDROP)
    paintRect(hard, FULL, () => PAINTED_MAGENTA)
    paintRect(hard, { x0: 60, y0: 520, x1: 480, y1: 536 }, WHITE)
    const hardDet = detectPhotoWindows(hard, W, H, 'magenta', [FULL])
    const hardComposite = await compositePhotoWindows({ painted: hard, det: hardDet, photos: [photoPng], scrims: [[SCRIM]], underTint: [true] })
    expect(hardComposite.painterFadeReplaced).toEqual([false])
  })
})

describe('ENG-1889 — a photo window keeps the person, not the busiest corner', () => {
  // Staging 8bb28edd, 4 Nov: a 16:9 podcast still, Dennis Tan on the left (face at x ~0.25–0.35), a
  // patterned cushion on the right. Saliency cropped it to the cushion and the empty armchair.
  const FACE = { x: 0.25, y: 0.2, width: 0.1, height: 0.18 }
  const still = async () => {
    const W = 1600, H = 900
    const stripes = Buffer.from(`<svg width="${W * 0.3}" height="${H * 0.5}" xmlns="http://www.w3.org/2000/svg">${Array.from({ length: 24 }, (_, i) => `<rect x="${i * 20}" y="0" width="10" height="${H}" fill="${['#e11d48', '#facc15', '#2563eb'][i % 3]}"/>`).join('')}</svg>`)
    return sharp({ create: { width: W, height: H, channels: 3, background: { r: 70, g: 70, b: 90 } } })
      .composite([
        // The face: a flat skin tone, the only one in the frame.
        { input: await sharp({ create: { width: FACE.width * W, height: FACE.height * H, channels: 3, background: { r: 224, g: 172, b: 140 } } }).png().toBuffer(), left: FACE.x * W, top: FACE.y * H },
        // The cushion: loud stripes, the most salient thing in the frame.
        { input: await sharp(stripes).png().toBuffer(), left: Math.round(W * 0.62), top: Math.round(H * 0.4) },
      ])
      .png().toBuffer()
  }
  const showsFace = async (raw: Buffer, width: number, height: number) => {
    const px = await sharp(raw, { raw: { width, height, channels: 3 } }).raw().toBuffer()
    let skin = 0
    for (let i = 0; i < px.length; i += 3) if (Math.abs(px[i] - 224) < 8 && Math.abs(px[i + 1] - 172) < 8 && Math.abs(px[i + 2] - 140) < 8) skin++
    return skin
  }

  it('head and shoulders around each face, inside the photo', () => {
    const [box] = personKeepBoxes([FACE])
    expect(box.x).toBeCloseTo(0.2)
    expect(box.x + box.width).toBeCloseTo(0.4)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(1)
    expect(personKeepBoxes([{ x: 0.95, y: 0.9, width: 0.1, height: 0.2 }])[0]).toMatchObject({ width: expect.any(Number) })
    expect(personKeepBoxes([{ x: 0.95, y: 0.9, width: 0.1, height: 0.2 }])[0].x + personKeepBoxes([{ x: 0.95, y: 0.9, width: 0.1, height: 0.2 }])[0].width).toBeLessThanOrEqual(1)
    expect(personKeepBoxes([{ x: 0.5, y: 0.5, width: 0, height: 0.1 }])).toEqual([])
  })

  it('a tall window over a wide still keeps the whole face, centred on the person', async () => {
    const photo = await still()
    const kept = await fitPhotoToWindow(photo, 450, 600, { protect: personKeepBoxes([FACE]) })
    expect(kept.edits).toContain('text_safe_crop')
    // The face is 160 x 162 px at 1600 x 900; at the window's scale (600/900) that is ~11.5k pixels, all kept.
    expect(await showsFace(kept.raw, 450, 600)).toBeGreaterThan(11_000)
    // ENG-2318 — where that crop put the face: the skin, and only it, is there.
    const [{ face }] = personKeepBoxes([FACE])
    const at = { left: kept.photoRect!.left + face!.x * kept.photoRect!.width, top: kept.photoRect!.top + face!.y * kept.photoRect!.height, width: face!.width * kept.photoRect!.width, height: face!.height * kept.photoRect!.height }
    const skinAt = async (left: number) => {
      const crop = await sharp(kept.raw, { raw: { width: 450, height: 600, channels: 3 } }).extract({ left: Math.round(left), top: Math.round(at.top + 4), width: Math.round(at.width - 8), height: Math.round(at.height - 8) }).raw().toBuffer()
      return showsFace(crop, Math.round(at.width - 8), Math.round(at.height - 8))
    }
    expect(await skinAt(at.left + 4)).toBeGreaterThan(0.97 * Math.round(at.width - 8) * Math.round(at.height - 8))
    expect(await skinAt(at.left + at.width + 4)).toBe(0)
  })
})

describe('ENG-2062 — the operator\'s own photo is framed as the Fix slides preview shows it', () => {
  // Prod 12 Nov (Amna): a 1536 x 864 premiere photo on a 1080 x 1440 full-bleed cover. The preview
  // (`object-fit: cover`, centred) showed both people; saliency kept the left part instead.
  const photo = async () => {
    const W = 1536, H = 864
    const third = (r: number, g: number, b: number) => sharp({ create: { width: W / 3, height: H, channels: 3, background: { r, g, b } } }).png().toBuffer()
    // Left third loud (what saliency picks), middle a flat grey (the two people), right dark.
    const stripes = Buffer.from(`<svg width="${W / 3}" height="${H}" xmlns="http://www.w3.org/2000/svg">${Array.from({ length: 26 }, (_, i) => `<rect x="${i * 20}" y="0" width="10" height="${H}" fill="${['#e11d48', '#facc15', '#2563eb'][i % 3]}"/>`).join('')}</svg>`)
    return sharp({ create: { width: W, height: H, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .composite([
        { input: await sharp(stripes).png().toBuffer(), left: 0, top: 0 },
        { input: await third(128, 128, 128), left: W / 3, top: 0 },
        { input: await third(20, 20, 30), left: (2 * W) / 3, top: 0 },
      ])
      .png().toBuffer()
  }

  it('crops on the centre, the same columns the preview shows', async () => {
    const fitted = await fitPhotoToWindow(await photo(), 1080, 1440, { protect: [OPERATOR_PHOTO_CENTRE] })
    // Cover scale 1440/864 = 1.667: the photo is 2560 wide, the window keeps x 740..1820 of it — the
    // whole middle third (853..1707) with a strip either side.
    const px = (x: number) => fitted.raw.subarray((720 * 1080 + x) * 3, (720 * 1080 + x) * 3 + 3)
    expect([...px(540)]).toEqual([128, 128, 128])
    expect(px(0)[0]).toBeGreaterThan(150)
    expect(Math.max(...px(1079))).toBeLessThan(40)
    expect(fitted.edits).toContain('text_safe_crop')
  })

  it('without it, saliency crops to the loud edge (the bug)', async () => {
    const fitted = await fitPhotoToWindow(await photo(), 1080, 1440)
    const mid = fitted.raw.subarray((720 * 1080 + 540) * 3, (720 * 1080 + 540) * 3 + 3)
    expect([...mid]).not.toEqual([128, 128, 128])
  })
})
