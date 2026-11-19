import sharp from 'sharp'
import {
  fitPhotoToWindow,
  hexToRgb,
  isKeyColoured,
  keyPixelsOutside,
  medianColour,
  PHOTO_PASTE_MAX_UPSCALE,
  PHOTO_WINDOW_MAX_STRAY_PX,
  type NormalizedBox,
  type PhotoWindowKey,
  type PhotoWindowScrim,
  type PixelBox,
} from '@/lib/content/carousel-photo-window'

/**
 * ENG-984 — the FULL-BLEED photo spot: a style whose photo fills (nearly) the whole slide, with the
 * copy and the logo set ON the photo (Design 12 Photo Editorial, Design 3 Full-Bleed Hero). Asked for
 * a key window that size, the painter keeps the copy off it — it shrinks the window to the top half
 * and sets the copy on a panel below, or paints no window at all — so the window gate fails (6 of 6
 * Design 12 photos on staging, 2 Oct) and the hard composite is refused because the box covers the
 * copy. Since ENG-986 a passed photo is never redrawn, so every such photo went to the plain template.
 *
 * Here the photo goes UNDER the paint's copy instead: the whole spot becomes the untouched photo,
 * and only the painted words (OCR's boxes) and the painted logo are lifted back on top, each matted
 * against the painted background around it — whatever the painter put behind them (key, a panel, a
 * picture) goes. Where the copy would not read on the photo, a gradient in the style's manner (dark
 * under light type, light under dark type) is laid from the copy's edge of the spot, just strong
 * enough to reach {@link FULL_BLEED_COPY_CONTRAST}. The caller re-reads the words of the result.
 *
 * Pure pixel code over raw RGB (sharp only fits the photo and encodes), testable on synthetic images.
 */

/** A spot at least this wide and this tall (shares of the slide) is full-bleed. */
export const FULL_BLEED_MIN_WIDTH_SHARE = 0.9
export const FULL_BLEED_MIN_HEIGHT_SHARE = 0.7
/**
 * WCAG AAA: the lifted copy against the brightest and the darkest twentieth of the photo under it. AA
 * (4.5 against the tenth) left white type on a red shirt hard to read in the offline replay.
 */
export const FULL_BLEED_COPY_CONTRAST = 7
/** The copy gradient never darkens (or lightens) the photo past this. */
export const FULL_BLEED_MAX_SCRIM_OPACITY = 0.9
/** The copy gradient ramps in over this share of the spot's height before the copy starts. */
const SCRIM_RAMP_SHARE = 0.2
/** A spot edge inside the slide fades into the paint beyond it over this share of the spot's height. */
const EDGE_FADE_SHARE = 0.12
/** Padding around one OCR word box, as a share of its height (ascenders, descenders, anti-aliasing). */
const WORD_PAD_SHARE = 0.3
const WORD_PAD_MIN_PX = 4
/**
 * A copy region whose strongest pixels stand less than this far (RGB distance) above the noise of the
 * painted background around it cannot be told from that background: lifting it would lift the
 * background too, so the slide is refused (the old chain, then the template, takes it).
 */
const MIN_COPY_SEPARATION = 40

export function isFullBleedSpot(box: NormalizedBox): boolean {
  return box.width >= FULL_BLEED_MIN_WIDTH_SHARE && box.height >= FULL_BLEED_MIN_HEIGHT_SHARE
}

const LINEAR = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
/** WCAG relative luminance of an sRGB colour. */
export function relativeLuminance(r: number, g: number, b: number): number {
  return 0.2126 * LINEAR[Math.round(r)] + 0.7152 * LINEAR[Math.round(g)] + 0.0722 * LINEAR[Math.round(b)]
}
export function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)))
const percentile = (values: number[], share: number) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]
}
const intersects = (a: PixelBox, b: PixelBox) => Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0)

/**
 * The copy's regions on the slide: each OCR word box padded, kept when it reaches into the spot, and
 * merged with every region it touches — a line, a paragraph — so a region's surround is background,
 * never the next word.
 */
export function fullBleedCopyRegions(textBoxes: NormalizedBox[], slide: { width: number; height: number }, box: PixelBox): PixelBox[] {
  let regions: PixelBox[] = textBoxes.map((t) => {
    const x0 = t.x * slide.width, y0 = t.y * slide.height
    const x1 = (t.x + t.width) * slide.width, y1 = (t.y + t.height) * slide.height
    const pad = Math.max(WORD_PAD_MIN_PX, (y1 - y0) * WORD_PAD_SHARE)
    return {
      x0: Math.max(0, Math.floor(x0 - pad)),
      y0: Math.max(0, Math.floor(y0 - pad)),
      x1: Math.min(slide.width, Math.ceil(x1 + pad)),
      y1: Math.min(slide.height, Math.ceil(y1 + pad)),
    }
  }).filter((r) => r.x1 > r.x0 && r.y1 > r.y0 && intersects(r, box))
  for (let merged = true; merged;) {
    merged = false
    outer: for (let i = 0; i < regions.length; i++) {
      for (let j = i + 1; j < regions.length; j++) {
        if (!intersects(regions[i], regions[j])) continue
        const a = regions[i], b = regions[j]
        regions[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }
        regions.splice(j, 1)
        merged = true
        break outer
      }
    }
  }
  regions = regions.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
  return regions
}

export interface RegionMatte {
  region: PixelBox
  /** Per region pixel: how much of it is the lifted mark (0 = background, 1 = the mark itself). */
  alpha: Float32Array
  /** Per region pixel: the mark's own colour, un-mixed from the painted background. */
  fg: Uint8ClampedArray
  /** The painted background around the region. */
  background: [number, number, number]
  /** The mark's luminance (median over its solid pixels). */
  markLuminance: number
  /** How far the mark stands out of the background's own noise (RGB distance). */
  separation: number
}

/**
 * A difference matte of one region against the painted background around it: the median of a ring
 * 2–6 px outside the region is the background, the ring's own spread its noise, and each pixel is as
 * much mark as it stands out past that noise. A pixel part-mark is un-mixed (C = a·F + (1−a)·B), so
 * anti-aliased type keeps its edge and loses the background colour, key included.
 */
export function matteRegion(
  painted: Buffer,
  W: number,
  H: number,
  region: PixelBox,
  options: { fillHoles?: boolean; key?: PhotoWindowKey } = {},
): RegionMatte {
  const keyed = (o: number) => options.key !== undefined && isKeyColoured(options.key, painted[o], painted[o + 1], painted[o + 2])
  const ring: number[] = []
  const take = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    if (x >= region.x0 && x < region.x1 && y >= region.y0 && y < region.y1) return
    ring.push((y * W + x) * 3)
  }
  for (let k = 2; k <= 6; k += 2) {
    for (let x = region.x0 - k; x < region.x1 + k; x += 2) { take(x, region.y0 - k); take(x, region.y1 - 1 + k) }
    for (let y = region.y0 - k; y < region.y1 + k; y += 2) { take(region.x0 - k, y); take(region.x1 - 1 + k, y) }
  }
  // A region filling the slide has no ring: its own border stands in.
  if (ring.length < 8) {
    for (let x = region.x0; x < region.x1; x += 2) { ring.push((region.y0 * W + x) * 3, ((region.y1 - 1) * W + x) * 3) }
  }
  const background = medianColour(painted, ring) ?? [0, 0, 0]
  const dist = (o: number) => Math.hypot(painted[o] - background[0], painted[o + 1] - background[1], painted[o + 2] - background[2])
  const noise = percentile(ring.map(dist), 0.85)
  const rw = region.x1 - region.x0, rh = region.y1 - region.y0
  const distances = new Float32Array(rw * rh)
  const sample: number[] = []
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const o = ((region.y0 + y) * W + region.x0 + x) * 3
      // Review, round 1 — key beside the copy (the window's edge inside a word's padding) is never the
      // mark: it is background, whatever the ring says, and never ships.
      const d = keyed(o) ? 0 : dist(o)
      distances[y * rw + x] = d
      if (((x + y) & 1) === 0) sample.push(d)
    }
  }
  const strong = percentile(sample, 0.97)
  const span = Math.max(1, (strong - noise) * 0.8)
  const alpha = new Float32Array(rw * rh)
  const fg = new Uint8ClampedArray(rw * rh * 3)
  const solid: number[] = []
  for (let i = 0; i < rw * rh; i++) {
    const a = Math.max(0, Math.min(1, (distances[i] - noise) / span))
    alpha[i] = a
    const o = ((region.y0 + Math.floor(i / rw)) * W + region.x0 + (i % rw)) * 3
    for (let ch = 0; ch < 3; ch++) {
      fg[i * 3 + ch] = a >= 1 ? painted[o + ch] : a > 0 ? clamp255(background[ch] + (painted[o + ch] - background[ch]) / a) : background[ch]
    }
    // Review, round 2 — a pixel part key, part panel (the window's edge) un-mixes to the key: never lifted.
    if (a > 0 && a < 1 && options.key !== undefined && isKeyColoured(options.key, fg[i * 3], fg[i * 3 + 1], fg[i * 3 + 2])) {
      alpha[i] = 0
      continue
    }
    if (a >= 0.9) solid.push(relativeLuminance(fg[i * 3], fg[i * 3 + 1], fg[i * 3 + 2]))
  }
  if (options.fillHoles) {
    // A logo is a shape: what its outline encloses is the logo, even where it matches the background
    // (a white eagle in a red disc, on a white sky). Type never gets this: its counters would keep the key.
    const outside = new Uint8Array(rw * rh)
    const stack: number[] = []
    const seed = (i: number) => { if (!outside[i] && alpha[i] < 0.5) { outside[i] = 1; stack.push(i) } }
    for (let x = 0; x < rw; x++) { seed(x); seed((rh - 1) * rw + x) }
    for (let y = 0; y < rh; y++) { seed(y * rw); seed(y * rw + rw - 1) }
    while (stack.length) {
      const i = stack.pop()!
      const x = i % rw, y = Math.floor(i / rw)
      if (x > 0) seed(i - 1)
      if (x < rw - 1) seed(i + 1)
      if (y > 0) seed(i - rw)
      if (y < rh - 1) seed(i + rw)
    }
    for (let i = 0; i < rw * rh; i++) {
      if (outside[i] || alpha[i] >= 0.5) continue
      const o = ((region.y0 + Math.floor(i / rw)) * W + region.x0 + (i % rw)) * 3
      if (keyed(o)) continue
      alpha[i] = 1
      fg[i * 3] = painted[o]; fg[i * 3 + 1] = painted[o + 1]; fg[i * 3 + 2] = painted[o + 2]
    }
  }
  return { region, alpha, fg, background, markLuminance: percentile(solid, 0.5), separation: strong - noise }
}

export interface FullBleedCopyScrim {
  side: 'top' | 'bottom'
  /** Where the gradient is solid (slide px, end-exclusive) and where its ramp starts. */
  solidFrom: number
  solidTo: number
  rampFrom: number
  opacity: number
  color: 'black' | 'white'
}

export interface FullBleedComposite {
  png: Buffer
  edits: string[]
  placedBox: PixelBox
  /** Share of the spot's pixels that are the fitted photo's own bytes (no gradient, fade or lifted mark). */
  untouchedPct: number
  copyRegions: number
  keptMarks: number
  copyScrims: FullBleedCopyScrim[]
  /** The weakest lifted copy region's contrast against the photo under it, as shipped. */
  minContrast: number | null
  /** ENG-2208 — the photo's enlargement (1 = none; at most `PHOTO_PASTE_MAX_UPSCALE.fullBleed`). */
  photoScale: number
}

export type FullBleedRefusal = 'empty_box' | 'key_outside_box' | 'key_left' | 'copy_not_separable' | 'copy_unreadable' | 'photo_too_small'

/**
 * ENG-2208 — a region of copy the copy gradient must make readable: its box (slide px), its type's
 * luminance, and, for a lifted mark, which of its pixels are the type (`alpha` ≥ 0.5; absent: none,
 * as on a template slide, whose words are drawn after its background).
 */
export interface CopyGradientRegion {
  region: PixelBox
  markLuminance: number
  alpha?: Float32Array
}

/**
 * ENG-2208 — a photo spot's own scrims in slide px (`bandPx`: `extent` of the ANALYSED spot's height, as
 * the window's), as the full-bleed paste and the template's under-tint slide both draw them. PURE.
 */
export function spotScrimsPx(
  spot: { box: NormalizedBox; scrims?: ReadonlyArray<Omit<PhotoWindowScrim, 'bandPx'>>; pixelReading?: { analysedBox: NormalizedBox } },
  slideHeight: number,
): PhotoWindowScrim[] {
  return (spot.scrims ?? []).map((scrim) => ({
    ...scrim,
    bandPx: Math.round(scrim.extent * (spot.pixelReading?.analysedBox ?? spot.box).height * slideHeight),
  }))
}

/** Blends `colour` at `a` into row `y` of a `bw`-wide RGB layer, marking the pixels changed. */
function blendLayerRow(layer: Float32Array, bw: number, y: number, colour: readonly number[], a: number, modified?: Uint8Array) {
  if (!(a > 0)) return
  for (let x = 0; x < bw; x++) {
    const o = (y * bw + x) * 3
    for (let ch = 0; ch < 3; ch++) layer[o + ch] = layer[o + ch] * (1 - a) + colour[ch] * a
    if (modified) modified[y * bw + x] = 1
  }
}

/**
 * ENG-2208 — a reference scrim, and (`insetPx`) how far inside the layer's edge the spot's own edge lies: the
 * band reaches full strength there and holds to the layer's edge (a photo running on under a tint).
 */
export type ReferenceScrim = PhotoWindowScrim & { insetPx?: number }

/**
 * ENG-2208 — the reference's own gradients over its photo (`spot.scrims`, `bandPx` measured on the
 * analysed spot), blended into a `bw` x `bh` RGB photo layer: the full-bleed paste's, and the template's
 * under-tint slide's, drawn the same way.
 */
export function blendReferenceScrims(layer: Float32Array, bw: number, bh: number, scrims: readonly ReferenceScrim[], modified?: Uint8Array): void {
  for (const scrim of scrims) {
    if (!(scrim.opacity > 0)) continue
    const band = Math.max(1, Math.min(bh, Math.round(scrim.bandPx ?? bh * Math.min(1, scrim.extent))))
    const colour = (scrim.color ? hexToRgb(scrim.color) : null) ?? [0, 0, 0]
    const inset = Math.max(0, Math.round(scrim.insetPx ?? 0))
    for (let y = 0; y < bh; y++) {
      const dist = Math.max(0, (scrim.side === 'bottom' ? bh - 1 - y : y) - inset)
      if (dist < band) blendLayerRow(layer, bw, y, colour, Math.min(1, scrim.opacity) * (1 - dist / band), modified)
    }
  }
}

/** The photo layer's pixels showing through a region (its background, alpha < 0.5), sampled. */
function showingThrough(layer: Float32Array, box: PixelBox, matte: CopyGradientRegion): number[] {
  const out: number[] = []
  const bw = box.x1 - box.x0
  const r = matte.region
  const rw = r.x1 - r.x0
  for (let y = Math.max(r.y0, box.y0); y < Math.min(r.y1, box.y1); y += 2) {
    for (let x = Math.max(r.x0, box.x0); x < Math.min(r.x1, box.x1); x += 2) {
      if (matte.alpha && matte.alpha[(y - r.y0) * rw + (x - r.x0)] >= 0.5) continue
      const o = ((y - box.y0) * bw + (x - box.x0)) * 3
      out.push(layer[o], layer[o + 1], layer[o + 2])
    }
  }
  return out
}

/** Type of `markLuminance` against the brightest and the darkest twentieth of `rgb` under `colour` at `a`: the weaker. */
function contrastOver(markLuminance: number, rgb: number[], colour: readonly number[], a: number): number {
  if (rgb.length === 0) return Number.POSITIVE_INFINITY
  const values: number[] = []
  for (let i = 0; i < rgb.length; i += 3) {
    values.push(relativeLuminance(rgb[i] * (1 - a) + colour[0] * a, rgb[i + 1] * (1 - a) + colour[1] * a, rgb[i + 2] * (1 - a) + colour[2] * a))
  }
  return Math.min(contrastRatio(markLuminance, percentile(values, 0.95)), contrastRatio(markLuminance, percentile(values, 0.05)))
}

/**
 * ENG-984 / ENG-2208 — the copy gradient, blended into the photo layer of `box` (`layer`, box-sized RGB):
 * per side of the box, over the copy regions centred in that half, black or white — whichever needs
 * less — at the least opacity that lets every region read. A region reads when its type stands at
 * `FULL_BLEED_COPY_CONTRAST` against both the brightest and the darkest twentieth of the photo showing
 * through it (review, round 1: no light/dark guess for mid-tone type). Solid from the copy to the box's
 * edge, ramping in over a fifth of the box's height before it (curve 1.4). The ONE gradient the
 * full-bleed paste and the template's under-tint slide both draw; refused when no gradient up to
 * {@link FULL_BLEED_MAX_SCRIM_OPACITY} reads.
 */
export function blendCopyGradient(params: {
  layer: Float32Array
  box: PixelBox
  regions: readonly CopyGradientRegion[]
  modified?: Uint8Array
}): { scrims: FullBleedCopyScrim[] } | { refused: 'copy_unreadable'; detail: Record<string, unknown> } {
  const { layer, box, modified } = params
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0
  const copyScrims: FullBleedCopyScrim[] = []
  const middle = (box.y0 + box.y1) / 2
  const rampPx = Math.round(bh * SCRIM_RAMP_SHARE)
  const STEPS = Math.round(FULL_BLEED_MAX_SCRIM_OPACITY / 0.05)
  for (const side of ['top', 'bottom'] as const) {
    const group = params.regions.filter((matte) => ((matte.region.y0 + matte.region.y1) / 2 < middle) === (side === 'top'))
    if (group.length === 0) continue
    const samples = group.map((matte) => ({ matte, rgb: showingThrough(layer, box, matte) }))
    const reads = (colour: readonly number[], a: number) => samples.every(({ matte, rgb }) => contrastOver(matte.markLuminance, rgb, colour, a) >= FULL_BLEED_COPY_CONTRAST)
    // The least opacity (in 0.05 steps) that reads, by bisection: more gradient never reads worse.
    const least = (colour: readonly number[]): number | null => {
      if (!reads(colour, FULL_BLEED_MAX_SCRIM_OPACITY)) return null
      let lo = -1, hi = STEPS
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2)
        if (reads(colour, Math.min(FULL_BLEED_MAX_SCRIM_OPACITY, mid * 0.05))) hi = mid
        else lo = mid
      }
      return Math.round(Math.min(FULL_BLEED_MAX_SCRIM_OPACITY, hi * 0.05) * 100) / 100
    }
    const black = least([0, 0, 0])
    const white = least([255, 255, 255])
    if (black === null && white === null) {
      return { refused: 'copy_unreadable', detail: { side, contrast: Math.round(Math.min(...samples.map(({ matte, rgb }) => contrastOver(matte.markLuminance, rgb, [0, 0, 0], FULL_BLEED_MAX_SCRIM_OPACITY))) * 100) / 100 } }
    }
    const useWhite = black === null || (white !== null && white < black)
    const opacity = (useWhite ? white : black)!
    const colour = useWhite ? [255, 255, 255] : [0, 0, 0]
    const solidFrom = side === 'bottom' ? Math.max(box.y0, Math.min(...group.map((m) => m.region.y0))) : box.y0
    const solidTo = side === 'bottom' ? box.y1 : Math.min(box.y1, Math.max(...group.map((m) => m.region.y1)))
    const rampFrom = side === 'bottom' ? Math.max(box.y0, solidFrom - rampPx) : Math.min(box.y1, solidTo + rampPx)
    if (opacity > 0) {
      for (let y = box.y0; y < box.y1; y++) {
        let a = 0
        if (y >= solidFrom && y < solidTo) a = opacity
        else if (side === 'bottom' && y >= rampFrom && y < solidFrom) a = opacity * ((y - rampFrom) / Math.max(1, solidFrom - rampFrom)) ** 1.4
        else if (side === 'top' && y >= solidTo && y < rampFrom) a = opacity * (1 - (y - solidTo) / Math.max(1, rampFrom - solidTo)) ** 1.4
        blendLayerRow(layer, bw, y - box.y0, colour, a, modified)
      }
    }
    copyScrims.push({ side, solidFrom, solidTo, rampFrom, opacity, color: useWhite ? 'white' : 'black' })
  }
  return { scrims: copyScrims }
}

/**
 * ENG-2208 — the weakest contrast any region's type stands at over the layer as it is now (the gradients
 * drawn): what the paste re-reads before it ships, and what a template slide records. Null with no region.
 */
export function weakestCopyContrast(layer: Float32Array, box: PixelBox, regions: readonly CopyGradientRegion[]): number | null {
  const shipped = regions.map((matte) => contrastOver(matte.markLuminance, showingThrough(layer, box, matte), [0, 0, 0], 0))
  return shipped.length ? Math.min(...shipped) : null
}

/**
 * ENG-984 — the photo under a full-bleed spot's copy (see the module comment). `textBoxes` are OCR's
 * word boxes (normalised), `markBoxes` the painted logo's area (slide
 * px), lifted the same way but never darkened for. `scrims` are the reference's own gradients over its
 * photo (`spot.scrims`, `bandPx` measured on the analysed spot), drawn before any copy gradient.
 */
export async function fullBleedCompositePhoto(params: {
  painted: Buffer
  width: number
  height: number
  box: PixelBox
  photo: Buffer
  key: PhotoWindowKey
  textBoxes: NormalizedBox[]
  markBoxes?: PixelBox[]
  scrims?: PhotoWindowScrim[]
  /** The paint was never asked for a key: no key can be left outside the spot. */
  unkeyed?: boolean
}): Promise<{ result: FullBleedComposite } | { refused: FullBleedRefusal; detail?: Record<string, unknown> }> {
  const { box, width: W, height: H, painted: C } = params
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0
  if (bw < 8 || bh < 8) return { refused: 'empty_box' }
  if (!params.unkeyed) {
    const stray = keyPixelsOutside(C, W, H, box, params.key)
    if (stray > PHOTO_WINDOW_MAX_STRAY_PX) return { refused: 'key_outside_box', detail: { key_px: stray } }
  }
  const slide = { width: W, height: H }
  const key = params.unkeyed ? undefined : params.key
  const copy = fullBleedCopyRegions(params.textBoxes, slide, box).map((region) => matteRegion(C, W, H, region, { key }))
  const weak = copy.filter((matte) => matte.separation < MIN_COPY_SEPARATION)
  if (weak.length > 0) return { refused: 'copy_not_separable', detail: { separation: Math.round(Math.min(...weak.map((m) => m.separation))) } }
  const marks = (params.markBoxes ?? [])
    .map((mark) => ({ x0: Math.max(0, mark.x0), y0: Math.max(0, mark.y0), x1: Math.min(W, mark.x1), y1: Math.min(H, mark.y1) }))
    .filter((mark) => mark.x1 > mark.x0 && mark.y1 > mark.y0 && intersects(mark, box))
    .map((mark) => matteRegion(C, W, H, mark, { fillHoles: true, key }))
    // A mark that does not stand out of its surround is not there to keep.
    .filter((matte) => matte.separation >= MIN_COPY_SEPARATION)

  // The photo layer: the fitted photo, the reference's own gradients, the fades into the paint beyond
  // an inner edge, then the copy gradient. `modified` marks every photo pixel any of them changed.
  const fitted = await fitPhotoToWindow(params.photo, bw, bh, { background: [0, 0, 0], maxUpscale: PHOTO_PASTE_MAX_UPSCALE.fullBleed })
  // Review, round 1 — a photo too small to cover the spot at the cap would ship inside bars across the slide.
  if (fitted.letterbox) return { refused: 'photo_too_small', detail: { needed_scale: Math.round(fitted.neededScale * 100) / 100, max_scale: PHOTO_PASTE_MAX_UPSCALE.fullBleed } }
  const layer = new Float32Array(bw * bh * 3)
  for (let i = 0; i < bw * bh * 3; i++) layer[i] = fitted.raw[i]
  const modified = new Uint8Array(bw * bh)
  const blendAt = (x: number, y: number, colour: readonly number[], a: number) => {
    const o = (y * bw + x) * 3
    for (let ch = 0; ch < 3; ch++) layer[o + ch] = layer[o + ch] * (1 - a) + colour[ch] * a
    modified[y * bw + x] = 1
  }
  const blendRow = (y: number, colour: readonly number[], a: number) => blendLayerRow(layer, bw, y, colour, a, modified)
  const blendColumn = (x: number, colour: readonly number[], a: number) => {
    if (a > 0) for (let y = 0; y < bh; y++) blendAt(x, y, colour, a)
  }
  blendReferenceScrims(layer, bw, bh, params.scrims ?? [], modified)
  const regionsInBox = copy.filter((matte) => intersects(matte.region, box))
  const gradient = blendCopyGradient({ layer, box, regions: regionsInBox, modified })
  if ('refused' in gradient) return gradient
  const copyScrims = gradient.scrims
  // An inner edge (the spot stops short of the slide's edge) fades into the paint's own colour there,
  // drawn LAST (staging deck dc76affc: drawn before the copy gradient, the gradient darkened the faded
  // edge past the panel and left a hard seam where the photo met the paint).
  const edgeColour = (offsets: number[]) => medianColour(C, offsets) ?? [0, 0, 0]
  const rowOffsets = (y: number) => { const out: number[] = []; for (let x = box.x0; x < box.x1; x += 3) out.push((y * W + x) * 3); return out }
  const columnOffsets = (x: number) => { const out: number[] = []; for (let y = box.y0; y < box.y1; y += 3) out.push((y * W + x) * 3); return out }
  const fadeRows = Math.max(1, Math.round(bh * EDGE_FADE_SHARE))
  const fadeColumns = Math.max(1, Math.round(bw * EDGE_FADE_SHARE))
  if (box.y1 < H) {
    const colour = edgeColour(rowOffsets(Math.min(H - 1, box.y1 + 2)))
    for (let y = bh - fadeRows; y < bh; y++) blendRow(y, colour, ((y - (bh - fadeRows) + 1) / fadeRows) ** 1.6)
  }
  if (box.y0 > 0) {
    const colour = edgeColour(rowOffsets(Math.max(0, box.y0 - 3)))
    for (let y = 0; y < fadeRows; y++) blendRow(y, colour, (1 - y / fadeRows) ** 1.6)
  }
  if (box.x1 < W) {
    const colour = edgeColour(columnOffsets(Math.min(W - 1, box.x1 + 2)))
    for (let x = bw - fadeColumns; x < bw; x++) blendColumn(x, colour, ((x - (bw - fadeColumns) + 1) / fadeColumns) ** 1.6)
  }
  if (box.x0 > 0) {
    const colour = edgeColour(columnOffsets(Math.max(0, box.x0 - 3)))
    for (let x = 0; x < fadeColumns; x++) blendColumn(x, colour, (1 - x / fadeColumns) ** 1.6)
  }

  // Review, round 1 — read every region again on the finished layer: one side's ramp can reach the
  // other side's copy.
  const minContrast = weakestCopyContrast(layer, box, regionsInBox)
  if (minContrast !== null && minContrast < FULL_BLEED_COPY_CONTRAST) {
    return { refused: 'copy_unreadable', detail: { contrast: Math.round(minContrast * 100) / 100 } }
  }

  // Compose: the paint outside the spot; the photo layer inside it; the lifted marks on top.
  const out = Buffer.from(C)
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const o = (y * bw + x) * 3
      const p = ((box.y0 + y) * W + box.x0 + x) * 3
      out[p] = clamp255(layer[o]); out[p + 1] = clamp255(layer[o + 1]); out[p + 2] = clamp255(layer[o + 2])
    }
  }
  for (const matte of [...copy, ...marks]) {
    const r = matte.region
    const rw = r.x1 - r.x0
    for (let y = Math.max(r.y0, box.y0); y < Math.min(r.y1, box.y1); y++) {
      for (let x = Math.max(r.x0, box.x0); x < Math.min(r.x1, box.x1); x++) {
        const i = (y - r.y0) * rw + (x - r.x0)
        const a = matte.alpha[i]
        if (a <= 0) continue
        const p = (y * W + x) * 3
        for (let ch = 0; ch < 3; ch++) out[p + ch] = clamp255(a * matte.fg[i * 3 + ch] + (1 - a) * out[p + ch])
        modified[(y - box.y0) * bw + (x - box.x0)] = 1
      }
    }
  }
  // Review, rounds 1–2 — no key-coloured pixel of the paint ships: none outside the spot, none lifted.
  // The photo's own colours are not the painter's key and are not counted.
  if (key) {
    let left = keyPixelsOutside(out, W, H, box, key)
    for (const matte of [...copy, ...marks]) {
      const r = matte.region
      const rw = r.x1 - r.x0
      for (let y = Math.max(r.y0, box.y0); y < Math.min(r.y1, box.y1); y++) {
        for (let x = Math.max(r.x0, box.x0); x < Math.min(r.x1, box.x1); x++) {
          if (matte.alpha[(y - r.y0) * rw + (x - r.x0)] <= 0) continue
          const p = (y * W + x) * 3
          if (isKeyColoured(key, out[p], out[p + 1], out[p + 2])) left++
        }
      }
    }
    if (left > PHOTO_WINDOW_MAX_STRAY_PX) return { refused: 'key_left', detail: { key_px: left } }
  }
  let untouched = 0
  for (let i = 0; i < bw * bh; i++) if (!modified[i]) untouched++
  const png = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
  return {
    result: {
      png,
      edits: [...fitted.edits, ...copyScrims.filter((s) => s.opacity > 0).map((s) => `copy_scrim_${s.side}_${s.color}_${s.opacity}`)],
      placedBox: box,
      untouchedPct: Math.round((untouched / (bw * bh)) * 1000) / 10,
      copyRegions: copy.length,
      keptMarks: marks.length,
      copyScrims,
      minContrast: minContrast === null ? null : Math.round(minContrast * 100) / 100,
      photoScale: Math.round(fitted.scale * 100) / 100,
    },
  }
}
