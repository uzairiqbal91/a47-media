import { describe, expect, it } from 'vitest'
import sharp from 'sharp'

import {
  boxIou,
  buildPhotoWindowBlock,
  choosePhotoWindowKey,
  compositePhotoWindows,
  detectPhotoWindows,
  fitPhotoToWindow,
  hardCompositePhoto,
  photoWindowGate,
  prekeyReference,
  providerWindowBox,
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
