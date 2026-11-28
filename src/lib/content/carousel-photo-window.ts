import { NO_MADE_UP_ARTWORK, NO_MADE_UP_ARTWORK_SHORT, NO_PHOTO_NO_INVENTED_WRITING, NO_PHOTO_NO_PEOPLE, NO_PHOTO_STORY_SUBJECT } from '@/lib/content/no-photo-picture-subject'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { MAX_REFERENCE_BYTES } from '@/lib/ai/graphic-ladder-limits'
import { photoSpotShapeFill, photoSpotShapeSvg, photoSpotShapeWords, type PhotoSpotShape } from '@/lib/content/carousel-photo-spot-shape'
import {
  EDGE,
  providerWindowBox,
  slideWindowBox,
  type NormalizedBox,
  type PixelBox,
} from '@/lib/content/carousel-photo-window-geometry'

export { providerWindowBox, slideWindowBox }
export type { NormalizedBox, PixelBox }

/**
 * ENG-891 — the PHOTO WINDOW: the painter paints the whole designed slide with a flat key-colour
 * window where the style set's photo sits, and this module puts the untouched real photo into it.
 *
 * Ported from the feasibility experiment (`scripts/eng891-photo-window-experiment.ts`, commit
 * 6e37aaed3; 54 of 54 paints detected, photo byte-identical, no key left) with its recommendations:
 *  - the window is found by colour (CIE76 ΔE < 25 from the key AS PAINTED, which is ~ΔE 8–12 off the
 *    pure key), key fragments within 30 px are folded into it, and the DETECTED box is filled;
 *  - the gate (`photoWindowGate`) is the experiment's "usable" gate — the §4.2 IoU ≥ 0.85 gate
 *    passed 1 of 14 because the painter re-proportions the photo to the copy;
 *  - the un-mix matte: a partly keyed pixel is C = a·F + (1−a)·K, solved per pixel against its
 *    nearest clean colour or the boundary's dominant colour, and written a·F + (1−a)·photo;
 *  - fades are drawn in code (`fade`), never asked of the painter.
 *
 * Pure pixel code over raw RGB buffers (sharp only encodes and resizes), so it is testable on
 * synthetic PNGs with no model call.
 */

export type PhotoWindowKey = 'magenta' | 'green'

export const PHOTO_WINDOW_KEYS: Record<PhotoWindowKey, { hex: string; rgb: readonly [number, number, number]; name: string }> = {
  magenta: { hex: '#FF00FF', rgb: [255, 0, 255], name: 'pure magenta' },
  green: { hex: '#00FF66', rgb: [0, 255, 102], name: 'pure chroma-key green' },
}

/** The edge of the window where the reference fades its photo into the panel. */
export type PhotoWindowFade = 'top' | 'bottom' | 'left' | 'right'
/**
 * Review, round 2 — a SCRIM: a dark gradient the reference lays over its photo toward the slide's
 * own edge, where copy sits on the photo (the headline over a full-bleed photo's foot). Not a fade
 * into a panel: it darkens the photo toward `color` over `extent` of the window's height, reaching
 * `opacity` at that edge. Drawn in code; the painter was told to paint no gradient over the window.
 */
export interface PhotoWindowScrim {
  side: 'top' | 'bottom'
  /** Share of the window's height, from that edge. */
  extent: number
  opacity: number
  /** Hex; black when absent or unreadable. */
  color?: string
  /**
   * Review, round 3 — the scrim's height in the composite's own pixels, from the ANALYSED spot
   * (`extent` is a share of that spot, not of a window the painter or the run-on made taller). When
   * given it wins over `extent` of the window's height.
   */
  bandPx?: number
}

/** Detection tolerance: CIE76 ΔE from the painted key. ΔE 25 detected every one of 54 paints. */
const TOL = 25
/** Key fragments this close to the window are part of it (a brushed or ragged edge, d6-03). */
const ABSORB = 30
/** A pixel "leans toward" the key when its tint (see `keyTint`) is at least this. */
const TINT = 16
/** How far the matte may grow out of the flat region through key-tinted pixels. */
const MAX_GROW = 260
/** Stray key regions smaller than this are anti-aliasing specks, not paint. */
const STRAY_SPECK_PX = 20

// ───────────────────────────── colour ─────────────────────────────

const srgbToLinear = Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})

function labOf(r: number, g: number, b: number): [number, number, number] {
  const R = srgbToLinear[r], G = srgbToLinear[g], B = srgbToLinear[b]
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047
  const Y = 0.2126 * R + 0.7152 * G + 0.0722 * B
  const Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(X), fy = f(Y), fz = f(Z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

function deltaE(a: readonly [number, number, number], b: readonly [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)]
}

/**
 * How much of the key a pixel carries, as a colour-space direction test that holds for mixes with
 * dark AND light colours (a Lab distance does not: half magenta + half black is far from magenta).
 */
function keyTint(key: PhotoWindowKey, r: number, g: number, b: number): number {
  return key === 'magenta' ? Math.min(r, b) - g : g - Math.max(r, b)
}

/**
 * The per-channel median colour of the pixels at these byte offsets (RGB order at each offset), or
 * undefined when there are none. The one sampler behind every "what colour is this region" read here:
 * the key as painted, a matte's dominant boundary colour, the panel around a window or beyond a spot.
 */
export function medianColour(data: ArrayLike<number>, offsets: readonly number[]): [number, number, number] | undefined {
  if (offsets.length === 0) return undefined
  // A 256-bin histogram per channel: linear in the sample, never a sort (review, round 2).
  const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  for (const o of offsets) { bins[0][data[o]]++; bins[1][data[o + 1]]++; bins[2][data[o + 2]]++ }
  const middle = Math.floor(offsets.length / 2)
  const channel = (hist: Uint32Array) => {
    let seen = 0
    for (let value = 0; value < 256; value++) {
      seen += hist[value]
      if (seen > middle) return value
    }
    return 255
  }
  return [channel(bins[0]), channel(bins[1]), channel(bins[2])]
}

/** Remove a colour's own faint key tint (a clean pixel next to a fade can still lean toward the key). */
function despill(key: PhotoWindowKey, c: number[]): number[] {
  const t = keyTint(key, c[0], c[1], c[2])
  if (t <= 0) return c
  return key === 'magenta' ? [c[0] - t, c[1], c[2] - t] : [c[0], c[1] - t, c[2]]
}

/**
 * The key furthest (smallest ΔE to any palette colour, maximised) from the STYLE DESCRIPTION's
 * palette — which names the reference photo's own colours too. On d3-00 the pixel palette outside
 * the photo chose magenta and the painter drew a purple panel with a magenta gradient behind the
 * headline; the description's palette (purple photo) chose green.
 */
export function choosePhotoWindowKey(palette: string[]): { key: PhotoWindowKey; distances: Record<PhotoWindowKey, number | null> } {
  const colours = palette.map(hexToRgb).filter((rgb): rgb is [number, number, number] => rgb !== null)
  const distances = Object.fromEntries((Object.keys(PHOTO_WINDOW_KEYS) as PhotoWindowKey[]).map((name) => {
    if (colours.length === 0) return [name, null]
    const keyLab = labOf(...PHOTO_WINDOW_KEYS[name].rgb)
    return [name, Math.round(Math.min(...colours.map((c) => deltaE(labOf(c[0], c[1], c[2]), keyLab))))]
  })) as Record<PhotoWindowKey, number | null>
  const key: PhotoWindowKey = (distances.green ?? 0) > (distances.magenta ?? 0) ? 'green' : 'magenta'
  return { key, distances }
}

export function otherPhotoWindowKey(key: PhotoWindowKey): PhotoWindowKey {
  return key === 'magenta' ? 'green' : 'magenta'
}

// ───────────────────────────── the reference's spot, read from its pixels ─────────────────────────────

/** A row is the reference's flat panel when at least this share of it is the panel colour (copy sits on the rest). */
const PANEL_ROW_SHARE = 0.55
/** Max channel difference from the panel colour that still counts as the panel (JPEG noise). */
const PANEL_TOLERANCE = 14
/** The spot runs on through at most this share of the slide's height before a flat panel must begin. */
const SPOT_MAX_RUN_ON = 0.15
/** There is a panel only when at least this share of the rows from the spot's new edge to the slide's edge are flat. */
const PANEL_PRESENCE = 0.6
/** A fade: the rows at the spot's edge are at most this share as far from the panel colour as rows well inside it. */
const FADE_NEAR_FAR_RATIO = 0.55
/** …and the rows well inside are a picture, not the panel already. */
const FADE_MIN_FAR_DISTANCE = 30
/** …and the band between approaches the panel steadily: no step may rise past the one before by more than this (or 10%). */
const FADE_MONOTONIC_SLACK = 6
/** …and it ENDS at the panel colour: the spot's last rows are within this of it (a hard edge is not). */
const FADE_END_DISTANCE = 2 * PANEL_TOLERANCE
/** The band read for a fade, from this share of the spot inside its edge, in this many steps. */
const FADE_BAND_SHARE = 0.35
const FADE_STEPS = 6

export interface ReferenceSpotReading {
  /** The spot as the reference's pixels show it: run on through its fade to where the flat panel begins. */
  box: NormalizedBox
  /** The edge the reference's photo fades into its panel on, read from its pixels. */
  fade?: 'top' | 'bottom'
  /** How far the spot was run on, as a share of the slide's height (0 = not at all). */
  runOn: number
  /** Whether a flat panel was found beyond the spot's inner edge. */
  panel: 'flat' | 'none' | 'not_measured'
  /** What ended the run-on: the flat panel's top, or the layout's copy (`limits`) before it. */
  stoppedAt?: 'flat_panel' | 'copy'
}

/**
 * ENG-891 (staging, 29 Sep, Design 3) — where a reference's photo really ends, and whether it fades.
 *
 * Design 3's photo fades into a pure-black panel: rows from about 0.69 of the height down are black
 * (#000) under the copy, and the photo darkens into them from about 0.5. The analysis measured the
 * panel from where the photo turned DARK (0.58 on three of its slides), so the spot stopped inside
 * the gradient, and on the slides whose analysis recorded no gradient the photo ended on a hard edge.
 * This reads the reference itself: from the spot's inner edge, rows that are not yet the flat panel
 * colour (the photo's dark tail) belong to the photo; the first flat row is the panel's top. The spot
 * is run on to it (at most 15% of the height, and only where a flat panel really follows), and it
 * fades when the photo's rows at that edge are much closer to the panel colour than rows well inside.
 * A region beyond the spot that is not flat (a full-bleed photo under a tint, a textured paper) is no
 * panel: the spot is left as it is. Full-width spots only, the shape the panel cut makes.
 *
 * `limits` (review, round 1) is how far the layout lets the photo go on each side, normalised
 * (`photoSpotCopyLimits`): the top of the body copy (less its panel padding) or of the reconciled body
 * panel below a photo at the top, the bottom of the copy above a photo at the foot. The pixels never
 * run the spot past it: a photo never lands under the body copy, whatever the gradient behind it.
 */
export function readReferencePhotoSpot(
  image: { data: Buffer; width: number; height: number; channels: number },
  spot: NormalizedBox,
  options: { limits?: { bottom?: number; top?: number } } = {},
): ReferenceSpotReading {
  const { data, width: W, height: H, channels: C } = image
  const unchanged = (panel: ReferenceSpotReading['panel']): ReferenceSpotReading => ({ box: spot, runOn: 0, panel })
  if (spot.x > EDGE || spot.x + spot.width < 1 - EDGE) return unchanged('not_measured')
  const top = Math.round(spot.y * H)
  const bottom = Math.round((spot.y + spot.height) * H)
  // The one inner edge: the side of the spot that meets the rest of the slide. A spot within EDGE of
  // the slide's edge touches it (the one threshold the geometry and the fade read use, review round 2).
  const side: 'bottom' | 'top' | null = spot.y + spot.height < 1 - EDGE ? 'bottom' : spot.y > EDGE ? 'top' : null
  if (!side) return unchanged('not_measured')
  // Rows from the edge outward (away from the photo), and the region beyond it.
  const outward = side === 'bottom' ? 1 : -1
  const edgeRow = side === 'bottom' ? bottom : top - 1
  const beyond = side === 'bottom' ? [bottom, H] as const : [0, top] as const
  const px = (x: number, y: number) => (y * W + x) * C
  const offsets: number[] = []
  for (let y = beyond[0]; y < beyond[1]; y += 2) for (let x = 0; x < W; x += 2) offsets.push(px(x, y))
  const panel = medianColour(data, offsets) ?? [0, 0, 0]
  const distance = (o: number) => Math.max(Math.abs(data[o] - panel[0]), Math.abs(data[o + 1] - panel[1]), Math.abs(data[o + 2] - panel[2]))
  const flatShare = (y: number) => {
    let flat = 0, n = 0
    for (let x = 0; x < W; x += 2) { n++; if (distance(px(x, y)) <= PANEL_TOLERANCE) flat++ }
    return flat / Math.max(1, n)
  }
  // A row's typical distance from the panel colour: its median, so a line of copy set on it does not count.
  const rowDistance = (y: number) => {
    const hist = new Uint32Array(256 * 3)
    let n = 0
    for (let x = 0; x < W; x += 2) { hist[distance(px(x, y))]++; n++ }
    let seen = 0
    for (let d = 0; d < hist.length; d++) { seen += hist[d]; if (seen > n / 2) return d }
    return 0
  }
  const isFlat = (y: number) => flatShare(y) >= PANEL_ROW_SHARE
  // Walk outward from the edge through the photo's tail to the first flat row.
  const reach = Math.round(SPOT_MAX_RUN_ON * H)
  let y = edgeRow
  let steps = 0
  while (y >= 0 && y < H && steps <= reach && !isFlat(y)) { y += outward; steps++ }
  if (y < 0 || y >= H || steps > reach) return unchanged('none')
  // A panel follows: most rows from there to the slide's edge are flat.
  let flatRows = 0, rows = 0
  for (let r = y; r >= 0 && r < H; r += outward) { rows++; if (isFlat(r)) flatRows++ }
  if (flatRows / Math.max(1, rows) < PANEL_PRESENCE) return unchanged('none')
  // The layout's copy bounds the run-on: rows under the body copy are never the photo's.
  let stoppedAt: ReferenceSpotReading['stoppedAt'] = 'flat_panel'
  const limit = side === 'bottom' ? options.limits?.bottom : options.limits?.top
  if (limit !== undefined) {
    const limitRow = side === 'bottom' ? Math.floor(limit * H) : Math.ceil(limit * H) - 1
    const past = side === 'bottom' ? y > limitRow : y < limitRow
    if (past) {
      y = side === 'bottom' ? Math.max(bottom, limitRow) : Math.min(top - 1, limitRow)
      steps = Math.abs(y - edgeRow)
      stoppedAt = 'copy'
    }
  }
  const newTop = side === 'top' ? y + 1 : top
  const newBottom = side === 'bottom' ? y : bottom
  // Not run on: the analysis's own box, exactly (no rounding to the reference's rows).
  const box: NormalizedBox = steps === 0 ? spot : { x: spot.x, width: spot.width, y: newTop / H, height: (newBottom - newTop) / H }
  // The fade (review, round 2): only a real gradient INTO the panel colour, never the photo's own dark
  // content. Across the band from 35% inside the spot to its edge (six steps, each the rows' median
  // distance from the panel colour) the photo must approach the panel steadily, from a picture well
  // inside to the panel colour itself at the edge: a night photo's dark foreground that stops on a
  // hard edge is no fade. Not confident → no pixel fade, and the analysis's stands.
  const spotRows = newBottom - newTop
  const rowAt = (k: number) => (side === 'bottom' ? newBottom - 1 - k : newTop + k)
  const meanDistance = (fromRow: number, toRow: number) => {
    let sum = 0, n = 0
    for (let k = fromRow; k < toRow; k++) {
      const row = rowAt(k)
      if (row < 0 || row >= H) continue
      sum += rowDistance(row); n++
    }
    return n ? sum / n : Number.POSITIVE_INFINITY
  }
  const bandRows = Math.round(FADE_BAND_SHARE * spotRows)
  // Steps from the far end of the band (well inside) to the edge.
  const stepsDistance = Array.from({ length: FADE_STEPS }, (_, i) => {
    const from = Math.round(bandRows * (FADE_STEPS - 1 - i) / FADE_STEPS)
    const to = Math.round(bandRows * (FADE_STEPS - i) / FADE_STEPS)
    return meanDistance(from, Math.max(from + 1, to))
  })
  const far = stepsDistance[0]
  const near = stepsDistance[FADE_STEPS - 1]
  const steady = stepsDistance.every((value, i) => i === 0 || value <= stepsDistance[i - 1] + Math.max(FADE_MONOTONIC_SLACK, 0.1 * stepsDistance[i - 1]))
  const endsAtPanel = meanDistance(0, Math.max(3, Math.round(0.01 * H))) <= FADE_END_DISTANCE
  const fade = far >= FADE_MIN_FAR_DISTANCE && near <= FADE_NEAR_FAR_RATIO * far && steady && endsAtPanel ? side : undefined
  return { box, ...(fade ? { fade } : {}), runOn: steps / H, panel: 'flat', ...(steps > 0 ? { stoppedAt } : {}) }
}

/** ENG-1358 — the far band (share of the slide at its edge) darker than the spot by at least this share. */
const UNDER_TINT_MIN_DARKENING = 0.5
const UNDER_TINT_FAR_BAND = 0.1
const UNDER_TINT_MAX_OPACITY = 0.9

/**
 * ENG-1358 (A47 News, 14–15 Oct) — does the reference's photo run on UNDER the copy to the slide's edge,
 * darkened by a tint, rather than end at a panel? The analysis put A47 News's photo at the top 64–69%
 * of the slide (where it is still bright); below it the same photo goes on under a dark gradient with
 * the headline and body set on it, and no flat panel follows (`readReferencePhotoSpot`: `panel: 'none'`).
 * Read as a window there, the painter filled the caption area with a scene of its own ("disjointed
 * backdrop", 3 rejections). Yes when: the spot spans the width and touches one slide edge, nothing
 * beyond it is a flat panel, and the far band at the other edge is at most half as bright as the spot.
 * The answer is the whole-slide spot and the tint as a scrim over the photo toward that edge (its
 * opacity from how much darker the far band is), so the full-bleed composite (ENG-984) puts the photo
 * under the copy as the reference does. Null otherwise. PURE.
 */
export function photoUnderTint(
  image: { data: Buffer; width: number; height: number; channels: number },
  spot: NormalizedBox,
  reading: Pick<ReferenceSpotReading, 'panel'>,
): { box: NormalizedBox; scrim: { side: 'top' | 'bottom'; extent: number; opacity: number } } | null {
  if (reading.panel !== 'none' || spot.x > EDGE || spot.x + spot.width < 1 - EDGE) return null
  const touchesTop = spot.y <= EDGE
  const touchesBottom = spot.y + spot.height >= 1 - EDGE
  if (touchesTop === touchesBottom) return null
  const { data, width: W, height: H, channels: C } = image
  const luminance = (fromShare: number, toShare: number) => {
    let sum = 0, n = 0
    for (let y = Math.max(0, Math.round(fromShare * H)); y < Math.min(H, Math.round(toShare * H)); y += 2) {
      for (let x = 0; x < W; x += 2) {
        const o = (y * W + x) * C
        sum += 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]; n++
      }
    }
    return n ? sum / n : 0
  }
  const inside = luminance(spot.y, spot.y + spot.height)
  const far = touchesTop ? luminance(1 - UNDER_TINT_FAR_BAND, 1) : luminance(0, UNDER_TINT_FAR_BAND)
  if (!(inside > 0) || far > (1 - UNDER_TINT_MIN_DARKENING) * inside) return null
  const side = touchesTop ? 'bottom' : 'top'
  // The tint covers what lay beyond the analysed spot, as a share of the analysed spot's height (how
  // the composites read a scrim's extent: `bandPx` = extent × that height). Not capped at 1 (review): a
  // short bright spot over a long tint needs a band longer than itself. The pixel reading is never
  // stored, and every drawer clamps the band to the photo.
  const beyond = touchesTop ? 1 - (spot.y + spot.height) : spot.y
  return {
    box: { x: 0, y: 0, width: 1, height: 1 },
    scrim: { side, extent: Math.round((beyond / spot.height) * 1000) / 1000, opacity: Math.min(UNDER_TINT_MAX_OPACITY, Math.round((1 - far / inside) * 100) / 100) },
  }
}

export function boxIou(a: PixelBox, b: PixelBox): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))
  const inter = ix * iy
  const union = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter
  return union > 0 ? inter / union : 0
}

function describeBox(b: PixelBox, canvas: { width: number; height: number }): string {
  const w = canvas.width, h = canvas.height
  const pct = (v: number, of: number) => Math.round((v / of) * 100)
  const horiz = b.x0 === 0 && b.x1 === w
    ? 'the full width, touching the left and right edges'
    : b.x0 === 0 ? `from the left edge to ${pct(b.x1, w)}% of the width`
      : b.x1 === w ? `from ${pct(b.x0, w)}% of the width to the right edge`
        : `from ${pct(b.x0, w)}% to ${pct(b.x1, w)}% of the width`
  const vert = b.y0 === 0 && b.y1 === h
    ? 'the full height'
    : b.y0 === 0 ? `from the top edge down to ${pct(b.y1, h)}% of the height`
      : b.y1 === h ? `from ${pct(b.y0, h)}% of the height down to the bottom edge`
        : `from ${pct(b.y0, h)}% to ${pct(b.y1, h)}% of the height`
  return `${horiz}, ${vert}`
}

// ───────────────────────────── the painter's words ─────────────────────────────

/**
 * ENG-891 — the PHOTO WINDOW block of the raw painter prompt, in the wording the experiment and
 * the pre-keyed confirmation run settled on (REPORT §"Key colour and wording"): the standard block,
 * the pre-keyed line, a hard edge with no fade, the image treatment belongs to the photo, and the key
 * nowhere else. Self-contained: it REPLACES the no-content picture rule on a window slide.
 */
export function buildPhotoWindowBlock(params: {
  /** The windows on the painter's own canvas (`providerWindowBox`). */
  boxes: PixelBox[]
  /** ENG-1822 — each window's shape, as the reference cuts its photo (absent: a rectangle). */
  shapes?: Array<PhotoSpotShape | undefined>
  canvas: { width: number; height: number }
  key: PhotoWindowKey
  /** The STYLE reference was sent with its photo spot already filled in the key. */
  prekeyed: boolean
  /** What STYLE sets over its photo (headline, pill, logo …), from the reference analysis. */
  overlayRoles: string[]
  /** STYLE shows further photographs this slide has no photo for: they become plain panels. */
  extraSpots?: boolean
}): string {
  const { hex, name } = PHOTO_WINDOW_KEYS[params.key]
  const plural = params.boxes.length > 1
  const shapes = params.boxes.map((_, index) => params.shapes?.[index] ?? 'rect')
  const allRect = shapes.every((shape) => shape === 'rect')
  const where = params.boxes.map((b, i) =>
    `${plural ? `Window ${i + 1}: ` : ''}x ${b.x0} to ${b.x1} px and y ${b.y0} to ${b.y1} px of your ${params.canvas.width} x ${params.canvas.height} canvas — ${describeBox(b, params.canvas)}`).join('\n  ')
  const overlays = params.overlayRoles.length
    ? `the ${params.overlayRoles.join(', ')} STYLE sets over its photograph`
    : 'any frame, line, label or text STYLE sets over its photograph'
  return [
    'PHOTO WINDOW — HARD CONSTRAINT:',
    plural
      // ENG-1893 — every window is a real photograph: none is the painter's to fill with a figure or scene.
      ? `- This slide's real news photographs are added by the renderer AFTER you paint, one into EACH of the ${params.boxes.length} windows you leave for them. Every window is for a real photograph: do not paint a photograph, person, face, figure, scene or any picture in or behind any of them.`
      : `- This slide's real news photograph is added by the renderer AFTER you paint, into a window you leave for it. Do not paint the photograph or any picture yourself.`,
    `- Where the STYLE reference shows its ${plural ? 'photographs' : 'main photograph'}, paint the PHOTO WINDOW${plural ? 'S' : ''} instead: ${allRect ? (plural ? 'rectangles' : 'a rectangle') : (plural ? 'shapes' : 'a shape')} filled edge to edge with one flat solid colour, ${hex} (${name}).`,
    `- ${where}.`,
    ...(params.prekeyed ? [`- The STYLE reference already shows the window as a flat ${hex} ${allRect ? 'block' : 'shape'} where its photograph was. Keep it exactly there, at that size${allRect ? '' : ' and in that shape'}.`] : []),
    `- ${allRect
      ? `${plural ? 'Each window is a plain axis-aligned rectangle' : 'It is a plain axis-aligned rectangle'} with hard straight edges and square corners.`
      : shapes.map((shape, index) => `${plural ? `Window ${index + 1} is` : 'It is'} ${photoSpotShapeWords(shape)} inside the box given above.`).join(' ')} Inside it use only ${hex}: no gradient, fade into the background, vignette, lighting, grain, noise, texture, shadow, glow, border, photograph, illustration or text of your own. Where STYLE fades its photograph into the background, end the window on a hard edge instead: the fade is added later in software.`,
    `- Anything STYLE draws around or on top of its photograph — ${overlays} — is painted as usual and may overlap the window.`,
    '- The STYLE description\'s image treatment (photographic, black-and-white, grain, duotone, cut-out) describes the photograph that goes INTO the window later. Do not apply it to the window.',
    `- Do not use ${hex}, or any colour close to it, anywhere outside the window — not in text, accents, pills, icons, shapes or shadows.`,
    ...(params.extraSpots ? ['- Any other photograph STYLE shows on this slide becomes a plain flat panel in STYLE\'s palette: no photograph, scene or picture there.'] : []),
  ].join('\n')
}

/** ENG-891 — the output rule on a window slide, in place of the no-content one. */
export const PHOTO_WINDOW_OUTPUT_RULE = '- The PHOTO WINDOW is the only picture on this slide. Paint no photograph, illustration, figure or scene anywhere else.'

/** ENG-1893 — the output rule on a slide with several windows: each is a real photograph, none painted. */
export const PHOTO_WINDOWS_OUTPUT_RULE = '- The PHOTO WINDOWS are the only pictures on this slide, and each one takes a real photograph later: leave every one of them flat key colour. Paint no photograph, illustration, figure or scene in any window or anywhere else.'

/**
 * ENG-916 — the PHOTO SPOT block: the slide's STYLE reference could not be pre-keyed (it was not ready
 * in time, even after one retry), so no key window is asked for. The painter paints the set's look with
 * the photo's area left as one plain panel, and the real photo is pasted over it untouched afterwards.
 */
export function buildPhotoSpotBlock(params: {
  /** The spot(s) on the painter's own canvas (`providerWindowBox`). */
  boxes: PixelBox[]
  canvas: { width: number; height: number }
}): string {
  const plural = params.boxes.length > 1
  const where = params.boxes.map((b, i) =>
    `${plural ? `Spot ${i + 1}: ` : ''}x ${b.x0} to ${b.x1} px and y ${b.y0} to ${b.y1} px of your ${params.canvas.width} x ${params.canvas.height} canvas — ${describeBox(b, params.canvas)}`).join('\n  ')
  return [
    'PHOTO SPOT — HARD CONSTRAINT:',
    plural
      // ENG-1893 — every spot takes a real photograph.
      ? `- This slide's real news photographs are placed by the renderer AFTER you paint, one over EACH of the ${params.boxes.length} areas below. Do not paint a photograph, person, face, figure or any picture in any of them.`
      : `- This slide's real news photograph is placed by the renderer AFTER you paint, over the area below. Do not paint the photograph or any picture yourself.`,
    `- Where the STYLE reference shows its ${plural ? 'photographs' : 'main photograph'}, paint ${plural ? 'each area' : 'that area'} as ONE plain flat panel in a colour from STYLE's palette.`,
    `- ${where}.`,
    `- Keep ${plural ? 'each area' : 'that area'} empty and simple: no text, headline, pill, logo, figure, scene, pattern, texture or gradient inside it. Set all of the copy OUTSIDE it, in the space STYLE gives the copy; set the type smaller if it does not fit there.`,
    '- The STYLE description\'s image treatment (photographic, black-and-white, grain, duotone, cut-out) describes the photograph placed there later. Do not apply it to the panel.',
  ].join('\n')
}

/** ENG-916 — the output rule on a photo-spot slide, in place of the no-content one. */
export const PHOTO_SPOT_OUTPUT_RULE = '- The PHOTO SPOT is the only picture on this slide, and you leave it as a plain panel. Paint no photograph, illustration, figure or scene anywhere.'

/**
 * ENG-916 — the spot rule again after the STYLE description, whose photographic treatment line would
 * otherwise have the last word and invite a painted photograph in the spot.
 */
export const PHOTO_SPOT_CLOSING_NOTE = 'THE PHOTO SPOT STAYS A PLAIN FLAT PANEL WITH NO TEXT IN IT: whatever treatment the STYLE description above names, paint no photograph or picture there — the real photograph is placed over it afterwards. Keep everything else from STYLE: palette, typography, light and composition.'

/**
 * ENG-891 — no real photo passed the photo desk for this slide: the painter keeps STYLE's picture as
 * ARTWORK (Andre, 29 Sep: "never a blank or text-only slide where the reference has a picture … no
 * real faces, never a fake photo"). Added after the no-content picture rule, which it narrows.
 */
export const PHOTO_DESK_ARTWORK_RULE = '- PAINTED ARTWORK, NOT A PHOTOGRAPH: no real photograph passed the photo checks for this slide. Where STYLE carries a picture, paint it as clearly painted or illustrated artwork in STYLE\'s palette and composition — visible brushwork, drawn line or flat colour, so a reader sees at a glance that it is a picture someone made. Never a photorealistic or archival-looking image that could pass for a real or historical news photograph, and no real person\'s face. STYLE\'s photograph, and any photographic treatment its description names (camera, lens, film, depth of field, realistic light), belong to the reference\'s own photo, which this slide does not have: take only its palette, light and composition. The same goes for any photograph on another reference.'

/**
 * Staging, 29 Sep — the artwork rule again, AFTER the STYLE description (`closingNote`). Review, round
 * 3: worded for "any picture", never asserting one (a slide whose STYLE shows none gets
 * `NO_PICTURE_CLOSING_NOTE` instead). The
 * description is appended to the prompt and ends "take only the palette, typography, composition and
 * treatment above", with a photographic treatment on a photo set, and slide 3 of run 3b546bef came out
 * a photoreal train interior with the rule above in its prompt. The last word on the picture is this.
 */
export const PHOTO_DESK_ARTWORK_CLOSING_NOTE = 'ANY PICTURE ON THIS SLIDE IS ARTWORK, NOT A PHOTOGRAPH: whatever treatment the STYLE description above names, paint it as illustration or painting — visible brushwork, drawn line or flat colour — that no reader could take for a photograph. Keep everything else from STYLE — palette, typography, light and composition — only the treatment is not photographic.'

/**
 * ENG-1358 (Andre, 20 Oct) — the photo desk's no-photo slide in the PHOTOGRAPHIC register (every deck
 * but an "illustrations only" or "no illustrations" one, `noPhotoPictureRegister`): STYLE's picture is
 * kept as a photo-style AI image of a thing, never a news photo of anything real. Added after the
 * no-content picture rule's photographic branch, which it narrows to the desk's case.
 */
export const PHOTO_DESK_PHOTOGRAPHIC_RULE = `- PHOTOGRAPHIC STYLE, AI-MADE: no real photograph passed the photo checks for this slide. Where STYLE carries a picture, paint it as a realistic photographic-style image in STYLE's light, colour and composition, of ${NO_PHOTO_STORY_SUBJECT}. ${NO_PHOTO_NO_PEOPLE} ${NO_PHOTO_NO_INVENTED_WRITING} ${NO_MADE_UP_ARTWORK} The same goes for any photograph on another reference.`

/** ENG-1358 — the photographic desk rule again, AFTER the STYLE description (as the artwork closing note). */
export const PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE = `ANY PICTURE ON THIS SLIDE IS A PHOTOGRAPHIC-STYLE AI PICTURE OF THE REAL THING ITS WORDS NAME: paint it in STYLE's light and colour as the named product, vehicle, object, building, place or scene, as it really looks. No people, faces, hands or figures; no invented words, signs or screens (only the subject's own real logo or name); ${NO_MADE_UP_ARTWORK_SHORT} (a plain thing of its kind instead). Keep everything else from STYLE — palette, typography, light and composition.`

/**
 * ENG-1358 / ENG-2233 — the FIRST repaint of a photographic slide whose paint showed people or invented writing:
 * the same named subject again with nobody and no invented writing, or a close-up of one part of it when it cannot
 * be shown without them. It must be READ clean to ship; otherwise the ENG-1132 flat icon is next, then text-only.
 */
export const PHOTOGRAPHIC_REPAINT_RULE = `- REPAINT WITHOUT PEOPLE OR WRITING — HARD CONSTRAINT: the first paint of this slide showed people or invented writing. Paint the same subject again, ${NO_PHOTO_STORY_SUBJECT}, in STYLE's light and colour. If it cannot be shown without people or writing (a stadium, a storefront, a busy street), paint a close-up of one part of it, or one object from it, on a plain or softly blurred background. ${NO_PHOTO_NO_PEOPLE} ${NO_PHOTO_NO_INVENTED_WRITING} ${NO_MADE_UP_ARTWORK}`

/** ENG-1358 — the photographic repaint's last word, after the STYLE descriptions. */
export const PHOTOGRAPHIC_REPAINT_CLOSING_NOTE = `THE PICTURE ON THIS SLIDE IS THE REAL THING ITS WORDS NAME, WITH NOBODY IN IT: the named product, vehicle, object, building, place or scene, in STYLE's light and colour. No people, faces or hands; no invented words, signs or screens (only the subject's own real logo or name); ${NO_MADE_UP_ARTWORK_SHORT} (a plain thing of its kind instead). The slide's headline and body are still painted exactly as given. Keep everything else from STYLE: palette, typography and composition.`

/**
 * ENG-985 — the ONE repaint of a slide whose first paint, with no real photo behind it, came out a
 * photo-like picture of people, of real-world signs or (follow-up) of buildings and landmarks (Aurum's
 * photoreal founders; an invented logo on the Bursa Malaysia building). Added after the artwork rules,
 * which it narrows: illustrated, no photoreal people, no real-world signage, no photographed places.
 */
export const PHOTOREAL_REPAINT_RULE = '- REPAINT AS AN ILLUSTRATION — HARD CONSTRAINT: the first paint of this slide looked like a real photograph. Paint its picture as clearly illustrated artwork: flat colour, drawn line or visible brushwork, never photographic light, lens blur, film grain or skin texture. No photoreal people: any person is a simple stylised figure with no realistic face. No real-world signage: no sign, company or brand logo, storefront or building name, billboard, lettered flag, or phone, laptop or other screen showing words or numbers. Any building, skyline, landmark or street is drawn the same way, never photographed.'

/** ENG-985 — the same rule as the last word, after the STYLE descriptions (as the artwork closing note). */
export const PHOTOREAL_REPAINT_CLOSING_NOTE = 'THE PICTURE ON THIS SLIDE IS AN ILLUSTRATION, NOT A PHOTOGRAPH: whatever treatment the STYLE description above names, paint it as illustration — flat colour, drawn line or visible brushwork — that no reader could take for a photograph. People, if any, are simple stylised figures with no realistic face; no signs, logos, building names or screens with words or numbers; buildings, skylines and streets are drawn, never photographed. Keep everything else from STYLE: palette, typography and composition.'

/**
 * ENG-1132 — the SECOND illustrated repaint, after the first still read as a photograph (7 Oct: a
 * taxi slide painted a street with signs, twice). The scene is what keeps coming out photographic,
 * so this one drops it: one simple drawn object, nothing around it. Also after the first dropped words
 * (8 Oct): a simpler picture leaves the copy its room.
 */
export const SIMPLIFIED_REPAINT_RULE = '- REPAINT AS ONE SIMPLE DRAWN OBJECT — HARD CONSTRAINT: the earlier paints of this slide did not work: they looked like real photographs, or lost the slide\'s words. Do not paint a scene, a street, a room, a crowd or a landscape. Paint ONE simple object that stands for the subject (for a taxi, one flat drawn car; for money, one coin) as a flat graphic icon: solid shapes, a few colours from the STYLE palette, bold outline, no shading that suggests a lens, no background beyond the slide\'s own colour. No people, no faces, no signs, no logos, no screens, and no writing INSIDE the picture — the slide\'s own words are still painted exactly as given.'

/** ENG-1132 — the second illustrated repaint's last word. */
export const SIMPLIFIED_REPAINT_CLOSING_NOTE = 'THE PICTURE ON THIS SLIDE IS ONE SIMPLE FLAT ICON, NOT A SCENE AND NOT A PHOTOGRAPH: a single drawn object in flat colour with a bold outline, on the slide\'s own background. No people, no street, no buildings, no signs or logos, and no writing inside the picture. The slide\'s headline and body are still painted exactly as given. Keep everything else from STYLE: palette, typography and composition.'

// ───────────────────────────── detection ─────────────────────────────

export interface PhotoWindowMetrics {
  requested: PixelBox
  detected: boolean
  /** Bounding box of the flat key region. */
  bbox: PixelBox | null
  iou: number
  area: number
  fillRatio: number
  /** Fill with elements painted over the window (enclosed holes) counted as window. */
  solidFill: number
  /** The key as the model actually painted it (median of the flat region). */
  keyMeasured: [number, number, number] | null
  /** Partly keyed pixels within 3 px of the flat region: anti-aliased edges. */
  spillPx: number
  /** Partly keyed pixels further out: a fade the painter drew from the key into the panel. */
  fadePx: number
  /** Flat + partly keyed pixels: what the photo is placed under, and its IoU with the request. */
  matteBox: PixelBox | null
  matteIou: number
  /** Key fragments next to the window folded into it. */
  absorbedPx: number
  /** Plain-panel pixels inside the requested box the photo runs on over (the painter shrank the window). */
  runOnPx: number
  /**
   * Review, round 3 — the slide's panel colour around the window: the dominant colour of every painted
   * pixel outside it. What the run-on runs over, and what the code fade fades into (never the rows
   * below the window's edge, which after a run-on are the copy's).
   */
  panel?: [number, number, number]
}

export interface PhotoWindowDetection {
  width: number
  height: number
  key: PhotoWindowKey
  windows: PhotoWindowMetrics[]
  /** Key pixels left on the slide after edge fragments were folded in (regions ≥ 20 px). */
  farStrayPx: number
  strayRegions: number
  /** Painted pixels outside the windows leaning toward the key (tint ≥ 24), % of the canvas. */
  keyTintedOutsidePct: number
  /** Per pixel: the connected flat-key region it belongs to (0 = none). */
  labels: Int32Array
  /** The region label of each detected window, in `windows` order (detected ones only). */
  mainLabels: number[]
  /** Painted-layer opacity near each window: 0 = pure key (photo shows), 1 = painted. NaN = untouched. */
  alpha: Float32Array
  /** The clean colour each partly keyed pixel was mixed from. */
  fg: Uint8ClampedArray
}

/** Square dilation of a 0/1 mask by r pixels (two sliding-window passes). */
function dilate(mask: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const tmp = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    let count = 0
    for (let x = -r; x < W; x++) {
      const add = x + r
      if (add < W && mask[y * W + add]) count++
      const drop = x - r - 1
      if (drop >= 0 && mask[y * W + drop]) count--
      if (x >= 0 && count > 0) tmp[y * W + x] = 1
    }
  }
  const out = new Uint8Array(W * H)
  for (let x = 0; x < W; x++) {
    let count = 0
    for (let y = -r; y < H; y++) {
      const add = y + r
      if (add < H && tmp[add * W + x]) count++
      const drop = y - r - 1
      if (drop >= 0 && tmp[drop * W + x]) count--
      if (y >= 0 && count > 0) out[y * W + x] = 1
    }
  }
  return out
}

/** A window whose matte carries more partly keyed pixels than this per column had its fade painted. */
const PAINTER_FADE_PX_PER_COLUMN = 12
/**
 * ENG-1358 — a pixel within this RGB distance of the line from the key to the panel is the painter's
 * fade (noise and encoding included); further off, it carries some of the copy (a tenth of white type).
 */
const PAINTER_FADE_LINE_TOLERANCE = 30
/** Plain panel: every channel within this of the panel colour (a painter's flat fill is clean). */
const PLAIN_PANEL_TOLERANCE = 12
/**
 * The run-on stops this many rows short of anything painted after the plain panel: its anti-aliasing,
 * and room for the code fade, which ends on the panel colour, to meet the panel before the copy
 * (review, round 3: 4 rows left the photo's fade ending on a headline).
 */
const RUN_ON_GAP_PX = 12
/** The old edge's soft band reaches at most this far in (a softer edge is a painted fade: no run-on at all). */
const RUN_ON_SOFT_BAND_MAX = 16
/** A soft-band row is one whose panel-mixed pixels fill at least this share of the window's inner width. */
const RUN_ON_SOFT_BAND_ROW_SHARE = 0.5
/**
 * Review, round 3 — a plain-panel row has no run of other pixels longer than this (a 2 px rule, an
 * ascender's tip is content)…
 */
const PLAIN_PANEL_MAX_RUN_PX = 2
/** …and fewer than this share of them (a speck or two of noise; 99% let a thin line of copy through). */
const PLAIN_PANEL_MAX_OTHER_SHARE = 0.002
/** The window must span the requested box's width within this many px to run on across it. */
const RUN_ON_SIDE_TOLERANCE = 16
/** The window must already cover at least this share of the requested height: a sliver is no window to run on. */
const RUN_ON_MIN_HEIGHT_SHARE = 0.5

/**
 * The slide's panel colour around a window: the dominant colour of every painted pixel outside it
 * (never the first row under it: a rule or a band painted there is content). Undefined when too few
 * pixels are painted, or the dominant colour leans toward the key.
 */
function surroundingPanelColour(params: {
  rgb: Buffer
  W: number
  H: number
  key: PhotoWindowKey
  box: PixelBox
  labels: Int32Array
  alpha: Float32Array
}): [number, number, number] | undefined {
  const { rgb, W, H, key, box, labels, alpha } = params
  const outside: number[] = []
  for (let y = 0; y < H; y += 3) {
    for (let x = 0; x < W; x += 3) {
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue
      const p = y * W + x
      if (labels[p] || !Number.isNaN(alpha[p]) || keyTint(key, rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]) >= TINT) continue
      outside.push(p * 3)
    }
  }
  const surround = outside.length >= 8 ? medianColour(rgb, outside) : undefined
  return surround && keyTint(key, surround[0], surround[1], surround[2]) < TINT ? surround : undefined
}

/**
 * The photo runs on from a window's inner edge over rows of plain panel colour to the requested box's
 * edge (see the call in `detectPhotoWindows`). Only a window that sits where it was asked for and
 * stops short: it spans the requested width, its OTHER edge is on the requested one, and it already
 * covers half the requested height — a window painted somewhere else is misplaced, never stretched
 * back. The rows it takes become window (labelled, fully keyed), and so does the old edge's soft
 * band (review, round 1: reopening only its three outer rows left a seam across the photo).
 *
 * Review, round 2 — only over the PANEL: rows matching the panel colour sampled around the window
 * (not whatever row lies under it: a painted white rule on a black panel is content), stopping a few
 * rows short of the first row that differs. The soft band reopened is the old edge's own: rows the
 * panel-mixed partial pixels fill across the window's inner width (never its side edges, never a
 * panel-coloured glyph painted over it), at most 16 rows in.
 */
function runOnOverPlainPanel(params: {
  rgb: Buffer
  W: number
  H: number
  key: PhotoWindowKey
  req: PixelBox
  box: PixelBox
  label: number
  labels: Int32Array
  alpha: Float32Array
  fg: Uint8ClampedArray
  panel: [number, number, number] | undefined
}): { px: number; y0: number; y1: number } {
  const { rgb, W, H, req, box, label, labels, alpha, fg } = params
  let { y0, y1 } = box
  let px = 0
  if (box.x0 > req.x0 + RUN_ON_SIDE_TOLERANCE || box.x1 < req.x1 - RUN_ON_SIDE_TOLERANCE) return { px, y0, y1 }
  if ((Math.min(y1, req.y1) - Math.max(y0, req.y0)) < RUN_ON_MIN_HEIGHT_SHARE * (req.y1 - req.y0)) return { px, y0, y1 }
  const x0 = box.x0, x1 = box.x1
  const onEdge = (a: number, b: number) => Math.abs(a - b) <= RUN_ON_SIDE_TOLERANCE
  // The panel colour: what the slide is painted in around the window (`surroundingPanelColour`).
  const panel = params.panel ?? null
  const panelAt = (row: number): number[] | null => (row < 0 || row >= H ? null : panel)
  // The window's inner columns: its side edges' own anti-aliasing is left alone (a side on the canvas
  // edge has none to keep).
  const innerX0 = x0 === 0 ? 0 : x0 + RUN_ON_SIDE_TOLERANCE
  const innerX1 = x1 === W ? W : x1 - RUN_ON_SIDE_TOLERANCE
  const near = (p: number, colour: number[]) => Math.max(Math.abs(rgb[p * 3] - colour[0]), Math.abs(rgb[p * 3 + 1] - colour[1]), Math.abs(rgb[p * 3 + 2] - colour[2])) <= PLAIN_PANEL_TOLERANCE
  // A painted pixel: outside the matte, or grown into it but painted through (a ≥ 0.95).
  const painted = (p: number) => !labels[p] && (Number.isNaN(alpha[p]) || alpha[p] >= 0.95)
  const isPanel = (p: number, colour: number[]) => painted(p) && near(p, colour)
  // Review, round 3 — plain means NO run of other pixels over 2 px and almost none at all: a 2 px
  // rule or an ascender's tip in the row is content, and the run-on stops short of it.
  const plain = (row: number, colour: number[]) => {
    let other = 0, run = 0
    for (let x = x0; x < x1; x++) {
      if (isPanel(row * W + x, colour)) { run = 0; continue }
      other++
      if (++run > PLAIN_PANEL_MAX_RUN_PX) return false
    }
    return other / Math.max(1, x1 - x0) < PLAIN_PANEL_MAX_OTHER_SHARE
  }
  // Only the panel's own pixels become photo: a speck of paint in a plain row stays painted.
  const take = (row: number, colour: number[]) => {
    for (let x = x0; x < x1; x++) {
      const p = row * W + x
      if (!isPanel(p, colour)) continue
      labels[p] = label
      alpha[p] = 0
      px++
    }
  }
  // The old edge's soft band, walked inward from `from`: a row counts only while its panel-mixed
  // partial pixels fill most of the inner width (an edge, not a glyph), at most RUN_ON_SOFT_BAND_MAX in.
  const reopenSoftBand = (from: number, inward: 1 | -1, colour: number[]) => {
    const innerWidth = Math.max(1, innerX1 - innerX0)
    for (let row = from, n = 0; row >= 0 && row < H && n < RUN_ON_SOFT_BAND_MAX; row += inward, n++) {
      const mixedPx: number[] = []
      for (let x = innerX0; x < innerX1; x++) {
        const p = row * W + x
        const a = alpha[p]
        if (Number.isNaN(a) || a === 0) continue
        if (Math.max(Math.abs(fg[p * 3] - colour[0]), Math.abs(fg[p * 3 + 1] - colour[1]), Math.abs(fg[p * 3 + 2] - colour[2])) > PLAIN_PANEL_TOLERANCE) continue
        mixedPx.push(p)
      }
      if (mixedPx.length < RUN_ON_SOFT_BAND_ROW_SHARE * innerWidth) return
      for (const p of mixedPx) { alpha[p] = 0; labels[p] = label }
    }
  }
  // Bottom edge: rows below the window, down to the requested bottom.
  const below = y1 < req.y1 && onEdge(y0, req.y0) ? panelAt(y1) : null
  if (below) {
    let row = y1
    while (row < req.y1 && plain(row, below)) row++
    // Short of painted content by a few rows; to the requested edge when nothing is painted before it.
    const end = row < req.y1 ? Math.max(y1, row - RUN_ON_GAP_PX) : row
    for (let r = y1; r < end; r++) take(r, below)
    if (end > y1) {
      reopenSoftBand(y1 - 1, -1, below)
      y1 = end
    }
  }
  // Top edge: rows above the window, up to the requested top.
  const above = y0 > req.y0 && onEdge(y1, req.y1) ? panelAt(y0 - 1) : null
  if (above) {
    let row = y0 - 1
    while (row >= req.y0 && plain(row, above)) row--
    const start = row >= req.y0 ? Math.min(y0, row + 1 + RUN_ON_GAP_PX) : row + 1
    for (let r = y0 - 1; r >= start; r--) take(r, above)
    if (start < y0) {
      reopenSoftBand(y0, 1, above)
      y0 = start
    }
  }
  return { px, y0, y1 }
}

/**
 * Find each requested window in a painted slide (raw RGB, 3 channels) and build its matte.
 * Windows are matched to requests by overlap; the DETECTED box is what gets filled.
 */
export function detectPhotoWindows(rgb: Buffer, width: number, height: number, key: PhotoWindowKey, requested: PixelBox[], shapes: Array<PhotoSpotShape | undefined> = []): PhotoWindowDetection {
  const W = width, H = height, N = W * H
  if (rgb.length < N * 3) throw new Error(`photo window: expected ${N * 3} RGB bytes, got ${rgb.length}`)
  const keyLab = labOf(...PHOTO_WINDOW_KEYS[key].rgb)
  const mask = new Uint8Array(N)
  for (let i = 0; i < N; i++) {
    // Cheap pre-filter: a pixel far from the key's hue direction cannot be within ΔE 25 of it.
    if (keyTint(key, rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]) < 60) continue
    if (deltaE(labOf(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]), keyLab) < TOL) mask[i] = 1
  }
  // 4-connected components of the flat key.
  const labels = new Int32Array(N)
  const comps: Array<{ area: number; x0: number; y0: number; x1: number; y1: number }> = [{ area: 0, x0: 0, y0: 0, x1: 0, y1: 0 }]
  const stack = new Int32Array(N)
  for (let i = 0; i < N; i++) {
    if (!mask[i] || labels[i]) continue
    const label = comps.length
    const c = { area: 0, x0: W, y0: H, x1: 0, y1: 0 }
    let sp = 0
    stack[sp++] = i
    labels[i] = label
    while (sp > 0) {
      const p = stack[--sp]
      const x = p % W, y = (p - x) / W
      c.area++
      if (x < c.x0) c.x0 = x
      if (y < c.y0) c.y0 = y
      if (x + 1 > c.x1) c.x1 = x + 1
      if (y + 1 > c.y1) c.y1 = y + 1
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = label; stack[sp++] = p - 1 }
      if (x < W - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = label; stack[sp++] = p + 1 }
      if (y > 0 && mask[p - W] && !labels[p - W]) { labels[p - W] = label; stack[sp++] = p - W }
      if (y < H - 1 && mask[p + W] && !labels[p + W]) { labels[p + W] = label; stack[sp++] = p + W }
    }
    comps.push(c)
  }
  const alpha = new Float32Array(N).fill(Number.NaN)
  const fg = new Uint8ClampedArray(N * 3)
  const used = new Set<number>()
  const windows: PhotoWindowMetrics[] = []
  const mainLabels: number[] = []
  const empty = (req: PixelBox): PhotoWindowMetrics => ({ requested: req, detected: false, bbox: null, iou: 0, area: 0, fillRatio: 0, solidFill: 0, keyMeasured: null, spillPx: 0, fadePx: 0, matteBox: null, matteIou: 0, absorbedPx: 0, runOnPx: 0 })
  const src = new Int32Array(N)
  const grown = new Uint8Array(N)
  for (const [reqIndex, req] of requested.entries()) {
    // ENG-1822 (review) — an oval or arch window never runs on over panel rows: a full-width band would hang off it.
    const shapedWindow = Boolean(shapes[reqIndex] && shapes[reqIndex] !== 'rect')
    const overlap = new Map<number, number>()
    for (let y = Math.max(0, req.y0); y < Math.min(H, req.y1); y++) {
      for (let x = Math.max(0, req.x0); x < Math.min(W, req.x1); x++) {
        const l = labels[y * W + x]
        if (l && !used.has(l)) overlap.set(l, (overlap.get(l) ?? 0) + 1)
      }
    }
    const best = [...overlap.entries()].sort((a, b) => b[1] - a[1])[0]
    const reqArea = Math.max(1, (req.x1 - req.x0) * (req.y1 - req.y0))
    if (!best || comps[best[0]].area < 0.25 * reqArea) { windows.push(empty(req)); continue }
    const label = best[0]
    used.add(label)
    mainLabels.push(label)
    const c = comps[label]
    const bbox = { x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 }
    const bw = bbox.x1 - bbox.x0, bh = bbox.y1 - bbox.y0
    // Enclosed holes: non-region pixels in the bbox not reachable from its border (elements painted over the window).
    const reach = new Uint8Array(bw * bh)
    let sp = 0
    const pushIf = (x: number, y: number) => {
      const li = (y - bbox.y0) * bw + (x - bbox.x0)
      if (reach[li] || labels[y * W + x] === label) return
      reach[li] = 1
      stack[sp++] = y * W + x
    }
    for (let x = bbox.x0; x < bbox.x1; x++) { pushIf(x, bbox.y0); pushIf(x, bbox.y1 - 1) }
    for (let y = bbox.y0; y < bbox.y1; y++) { pushIf(bbox.x0, y); pushIf(bbox.x1 - 1, y) }
    while (sp > 0) {
      const p = stack[--sp]
      const x = p % W, y = (p - x) / W
      if (x > bbox.x0) pushIf(x - 1, y)
      if (x < bbox.x1 - 1) pushIf(x + 1, y)
      if (y > bbox.y0) pushIf(x, y - 1)
      if (y < bbox.y1 - 1) pushIf(x, y + 1)
    }
    let holes = 0
    const keyOffsets: number[] = []
    for (let y = bbox.y0; y < bbox.y1; y++) {
      for (let x = bbox.x0; x < bbox.x1; x++) {
        const p = y * W + x
        if (labels[p] === label) {
          if ((x + y) % 3 === 0) keyOffsets.push(p * 3)
        } else if (!reach[(y - bbox.y0) * bw + (x - bbox.x0)]) holes++
      }
    }
    const K: [number, number, number] = medianColour(rgb, keyOffsets) ?? [0, 0, 0]

    // Key fragments within ABSORB px of the window (a ragged or brushed edge painted in the key)
    // join it: the photo shows through them instead of leaving key strokes on the slide.
    let absorbedPx = 0
    const absorbed: number[] = []
    for (let l = 1; l < comps.length; l++) {
      if (l === label || used.has(l)) continue
      const o = comps[l]
      if (o.x1 < bbox.x0 - ABSORB || o.x0 > bbox.x1 + ABSORB || o.y1 < bbox.y0 - ABSORB || o.y0 > bbox.y1 + ABSORB) continue
      if (requested.some((r) => r !== req && boxIou({ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1 }, r) > 0)) continue
      absorbed.push(l)
      absorbedPx += o.area
      used.add(l)
    }
    let ax0 = bbox.x0, ay0 = bbox.y0, ax1 = bbox.x1, ay1 = bbox.y1
    if (absorbed.length) {
      const set = new Set(absorbed)
      for (let p = 0; p < N; p++) if (set.has(labels[p])) labels[p] = label
      for (const l of absorbed) {
        ax0 = Math.min(ax0, comps[l].x0); ay0 = Math.min(ay0, comps[l].y0); ax1 = Math.max(ax1, comps[l].x1); ay1 = Math.max(ay1, comps[l].y1)
      }
    }

    // Mix-model matte. Partly keyed pixels are grown out from the flat region through key-tinted
    // pixels; each takes the colour of its nearest clean (untinted) pixel as the colour it was mixed
    // from, and its opacity is its position on the line between the key and that colour.
    const partial: number[] = []
    let q = 0
    for (let y = ay0; y < ay1; y++) for (let x = ax0; x < ax1; x++) {
      const p = y * W + x
      if (labels[p] === label) { alpha[p] = 0; grown[p] = 1; stack[q++] = p }
    }
    const gx0 = Math.max(0, Math.min(bbox.x0, req.x0) - MAX_GROW), gx1 = Math.min(W, Math.max(bbox.x1, req.x1) + MAX_GROW)
    const gy0 = Math.max(0, Math.min(bbox.y0, req.y0) - MAX_GROW), gy1 = Math.min(H, Math.max(bbox.y1, req.y1) + MAX_GROW)
    let head = 0
    while (head < q) {
      const p = stack[head++]
      const x = p % W, y = (p - x) / W
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const xx = x + dx, yy = y + dy
        if (xx < gx0 || yy < gy0 || xx >= gx1 || yy >= gy1) continue
        const r = yy * W + xx
        if (grown[r] || labels[r]) continue
        if (keyTint(key, rgb[r * 3], rgb[r * 3 + 1], rgb[r * 3 + 2]) < TINT) continue
        grown[r] = 1
        partial.push(r)
        stack[q++] = r
      }
    }
    // Nearest clean colour for each partial pixel: multi-source BFS from clean neighbours.
    src.fill(-1)
    const bq: number[] = []
    for (const p of partial) {
      const x = p % W, y = (p - x) / W
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
        const r = yy * W + xx
        if (grown[r] || labels[r] || src[r] >= 0) continue
        src[r] = r
        bq.push(r)
      }
    }
    for (let h = 0; h < bq.length; h++) {
      const p = bq[h]
      const x = p % W, y = (p - x) / W
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
        const r = yy * W + xx
        if (!grown[r] || labels[r] === label || src[r] >= 0) continue
        src[r] = src[p]
        bq.push(r)
      }
    }
    let spill = 0, fade = 0
    let mx0 = ax0, my0 = ay0, mx1 = ax1, my1 = ay1
    const nearCore = (p: number) => {
      const x = p % W, y = (p - x) / W
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx, yy = y + dy
        if (xx >= 0 && yy >= 0 && xx < W && yy < H && labels[yy * W + xx] === label) return true
      }
      return false
    }
    // Two candidates for the colour a partly keyed pixel was mixed from: its nearest clean pixel (a
    // text or frame edge) and the dominant colour along the boundary (a fade into the panel). Each
    // pixel takes the one its colour lies closest to the line of.
    const seedColours = bq.slice(0, 20000).filter((s) => src[s] === s)
    const seedMedian = medianColour(rgb, seedColours.map((s) => s * 3))
    const dominant = seedMedian ? despill(key, seedMedian) : [0, 0, 0]
    const unmix = (p: number, F: number[]) => {
      const d = [F[0] - K[0], F[1] - K[1], F[2] - K[2]]
      const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]
      if (len2 < 400) return { a: 0, residual: Number.POSITIVE_INFINITY }
      const a = Math.max(0, Math.min(1, ((rgb[p * 3] - K[0]) * d[0] + (rgb[p * 3 + 1] - K[1]) * d[1] + (rgb[p * 3 + 2] - K[2]) * d[2]) / len2))
      const residual = Math.hypot(rgb[p * 3] - K[0] - a * d[0], rgb[p * 3 + 1] - K[1] - a * d[1], rgb[p * 3 + 2] - K[2] - a * d[2])
      return { a, residual }
    }
    for (const p of partial) {
      const s = src[p]
      const nearest = s >= 0 ? despill(key, [rgb[s * 3], rgb[s * 3 + 1], rgb[s * 3 + 2]]) : dominant
      const byNearest = unmix(p, nearest)
      const byDominant = unmix(p, dominant)
      const useDominant = byDominant.residual < byNearest.residual
      const F = useDominant ? dominant : nearest
      const a = useDominant ? byDominant.a : byNearest.a
      alpha[p] = a
      fg[p * 3] = F[0]; fg[p * 3 + 1] = F[1]; fg[p * 3 + 2] = F[2]
      const x = p % W, y = (p - x) / W
      if (nearCore(p)) spill++
      else if (a < 0.95) fade++
      if (a < 0.95) {
        if (x < mx0) mx0 = x
        if (y < my0) my0 = y
        if (x + 1 > mx1) mx1 = x + 1
        if (y + 1 > my1) my1 = y + 1
      }
    }
    // ENG-891 (staging, 29 Sep) — the painter shrank the window and left the rest of the requested
    // box as plain panel (Design 3: 620 of 907 px on the cover, each slide's window about two thirds
    // of the height asked for). The photo runs on over that plain panel to the requested edge, so it
    // reaches as far as the set's photo does: only over rows that are the panel colour end to end,
    // only on a hard edge (a fade the painter drew stands), never past the requested box.
    const painterFaded = fade / Math.max(1, bbox.x1 - bbox.x0) > PAINTER_FADE_PX_PER_COLUMN
    const panel = surroundingPanelColour({ rgb, W, H, key, box: { x0: mx0, y0: my0, x1: mx1, y1: my1 }, labels, alpha })
    const runOn = painterFaded || shapedWindow
      ? { px: 0, y0: my0, y1: my1 }
      : runOnOverPlainPanel({ rgb, W, H, key, req, box: { x0: mx0, y0: my0, x1: mx1, y1: my1 }, label, labels, alpha, fg, panel })
    my0 = runOn.y0
    my1 = runOn.y1
    const matteBox = { x0: mx0, y0: my0, x1: mx1, y1: my1 }
    windows.push({
      requested: req,
      detected: true,
      bbox,
      iou: boxIou(bbox, req),
      area: c.area,
      fillRatio: c.area / Math.max(1, bw * bh),
      solidFill: (c.area + holes) / Math.max(1, bw * bh),
      keyMeasured: K,
      spillPx: spill,
      fadePx: fade,
      matteBox,
      matteIou: boxIou(matteBox, req),
      absorbedPx,
      runOnPx: runOn.px,
      ...(panel ? { panel } : {}),
    })
  }
  // Stray key regions left on the slide (≥ 20 px; smaller specks are anti-aliasing noise).
  let farStrayPx = 0, strayRegions = 0
  const strayByLabel = new Map<number, number>()
  for (let p = 0; p < N; p++) {
    const l = labels[p]
    if (l && !used.has(l)) strayByLabel.set(l, (strayByLabel.get(l) ?? 0) + 1)
  }
  for (const n of strayByLabel.values()) if (n >= STRAY_SPECK_PX) { farStrayPx += n; strayRegions++ }
  // Key leaking into the design: painted pixels outside every window that still lean toward the
  // key (a panel painted purple next to a magenta window). Tint ≥ 24 on ≥ 2% is a visible cast.
  let tinted = 0
  for (let p = 0; p < N; p++) {
    if (!Number.isNaN(alpha[p]) || labels[p]) continue
    if (keyTint(key, rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]) >= 24) tinted++
  }
  return {
    width: W,
    height: H,
    key,
    windows,
    farStrayPx,
    strayRegions,
    keyTintedOutsidePct: (tinted / N) * 100,
    labels,
    mainLabels,
    alpha,
    fg,
  }
}

// ───────────────────────────── gate ─────────────────────────────

export type PhotoWindowGateReason =
  | 'window_not_found'
  | 'window_misplaced'
  | 'window_not_solid'
  | 'stray_key'
  | 'key_leak'

/** The metrics the gate reads — a detection, or a stored record of one. */
export interface PhotoWindowGateInput {
  windows: Array<Pick<PhotoWindowMetrics, 'detected' | 'matteIou' | 'solidFill'> & { bbox?: PixelBox | null }>
  farStrayPx: number
  keyTintedOutsidePct: number
}

/**
 * REPORT §"Gate to use": IoU ≥ 0.5 as a sanity check, solid ≥ 0.9, ≤ 50 px stray, < 2% tint. The
 * report asked ≥ 0.7 on a pre-keyed paint; the pre-keyed confirmation run (29 Sep, 16 slides, all
 * clean by eye) measured 0.78–0.98 everywhere but d9-04's second window, 0.665, which the painter
 * widened to fit the copy and which composited cleanly. 0.6 keeps the check without repainting it.
 */
export const PHOTO_WINDOW_MIN_IOU = 0.5
export const PHOTO_WINDOW_MIN_IOU_PREKEYED = 0.6
export const PHOTO_WINDOW_MIN_SOLID_FILL = 0.9
export const PHOTO_WINDOW_MAX_STRAY_PX = 50
export const PHOTO_WINDOW_MAX_KEY_TINT_PCT = 2

/**
 * Is the paint usable for a photo window? The experiment's "usable" gate, which agreed with human
 * review on 52 of 54 paints: a flat window was found roughly where the set puts its photo (the
 * painter re-proportions it to the copy, and the detected box is what gets filled), it is solid, no
 * key is left on the slide after edge fragments are folded in, and the key did not leak.
 */
export function photoWindowGate(
  det: PhotoWindowGateInput,
  options: { prekeyed: boolean; shapes?: Array<PhotoSpotShape | undefined> },
): { usable: boolean; reasons: PhotoWindowGateReason[] } {
  const reasons: PhotoWindowGateReason[] = []
  const minIou = options.prekeyed ? PHOTO_WINDOW_MIN_IOU_PREKEYED : PHOTO_WINDOW_MIN_IOU
  if (det.windows.length === 0 || det.windows.some((w) => !w.detected)) reasons.push('window_not_found')
  const found = det.windows.filter((w) => w.detected)
  if (found.some((w) => w.matteIou < minIou)) reasons.push('window_misplaced')
  // ENG-1822 — the floor is the window's own shape's: an oval fills π/4 of its box when solid.
  // An arch's fill depends on its proportions: read on the box it was found in.
  const floorFor = (index: number, bbox?: PixelBox | null) => PHOTO_WINDOW_MIN_SOLID_FILL
    * photoSpotShapeFill(options.shapes?.[index], bbox ? bbox.x1 - bbox.x0 : 1, bbox ? bbox.y1 - bbox.y0 : 1)
  if (det.windows.some((w, index) => w.detected && w.solidFill < floorFor(index, w.bbox))) reasons.push('window_not_solid')
  if (det.farStrayPx > PHOTO_WINDOW_MAX_STRAY_PX) reasons.push('stray_key')
  if (det.keyTintedOutsidePct >= PHOTO_WINDOW_MAX_KEY_TINT_PCT) reasons.push('key_leak')
  return { usable: reasons.length === 0, reasons }
}

// ───────────────────────────── photo fitting ─────────────────────────────

/** Light edits only: a photo is upscaled at most this much (non-generative lanczos3). */
export const PHOTO_MAX_UPSCALE = 2
/**
 * ENG-2208 — the enlargement cap of each paste. The full-bleed paste (the photo under the whole
 * slide's copy) may go to 4x: refused, the slide goes to the template, which cover-fits the same photo
 * at any scale, so the paste never ships a softer photo than today's fallback does. Every other paste
 * keeps {@link PHOTO_MAX_UPSCALE}, as the photo desk's own check does.
 */
export const PHOTO_PASTE_MAX_UPSCALE = { window: PHOTO_MAX_UPSCALE, fullBleed: 4 } as const
/** The share of one OCR word the hard composite may cover (anti-aliasing at the box's edge). */
const HARD_COMPOSITE_MAX_WORD_COVER = 0.02
/** De-spill's edge band: [distance from the matte in px, share of the tint removed]. */
const DESPILL_RINGS: Array<[number, number]> = [[2, 1], [4, 0.75], [6, 0.5], [8, 0.25]]

export interface FittedPhoto {
  /** Raw RGB, exactly `width` x `height`. */
  raw: Buffer
  width: number
  height: number
  /** The upscale actually applied (>1 = enlarged), never past the cap ({@link PHOTO_MAX_UPSCALE} by default). */
  scale: number
  /** The cover scale the window needed. Past the cap (`maxUpscale`, 2x by default) the photo is letterboxed at the cap, never stretched. */
  neededScale: number
  /** Where the photo sits inside the window when it is letterboxed (window pixels). */
  letterbox?: { left: number; top: number; width: number; height: number }
  /** ENG-2318 — where the whole photo lies (window pixels) when a keep-box crop moved it; its crop may run past the window. */
  photoRect?: { left: number; top: number; width: number; height: number }
  edits: string[]
}

/** The photo's own mean colour: the letterbox panel when the slide gives none. */
async function meanColour(photo: Buffer): Promise<[number, number, number]> {
  const px = await sharp(photo).rotate().resize(1, 1).removeAlpha().raw().toBuffer()
  return [px[0], px[1], px[2]]
}

/**
 * The photo cover-fitted to a window: resized (lanczos3) and cropped on its salient area. When it
 * had to be enlarged, a mild unsharp mask counters the softening. The enlargement is capped at 2x
 * (light edits only; nothing is generated): a window that needs more gets the photo at 2x,
 * letterboxed inside the window on `background` (the set's panel colour), and the edits record the
 * true scale the window needed (review, 1 Oct: a 3x enlargement was logged as 2x).
 */
export async function fitPhotoToWindow(
  photo: Buffer,
  width: number,
  height: number,
  options: {
    background?: [number, number, number]
    /**
     * ENG-1822 (Aurum "47 IPOs", 2 Nov: a 1.70:1 photo of a listing banner in a 1.16:1 window lost the
     * banner's ends) — the photo's own prominent text, normalised to the photo (`readPhotoText`). The
     * crop keeps all of it; text wider than the window shows the whole photo over a blur of itself.
     */
    protect?: NormalizedBox[]
    /** ENG-2208 — the enlargement cap, {@link PHOTO_MAX_UPSCALE} unless the paste has its own ({@link PHOTO_PASTE_MAX_UPSCALE}). */
    maxUpscale?: number
    /**
     * ENG-2404 — the rows (window px) the slide's words are drawn in. A photo shown whole over a blur of itself
     * (`text_safe_contain_on_blur`) stands where it lies under the fewest of them, not always in the middle.
     */
    wordRows?: ReadonlyArray<ContainedPhotoWordRow>
    /** ENG-2445 review — false: a trial fit whose place may still move; never a paid extension (the blur stands). */
    extend?: false
  } = {},
): Promise<FittedPhoto> {
  const meta = await sharp(photo).rotate().metadata()
  const pw = (meta.autoOrient?.width ?? meta.width) || width
  const ph = (meta.autoOrient?.height ?? meta.height) || height
  const needed = Math.max(width / pw, height / ph)
  const maxUpscale = options.maxUpscale ?? PHOTO_PASTE_MAX_UPSCALE.window
  const edits: string[] = []
  if (needed <= maxUpscale && options.protect?.length) {
    const safe = await textSafeFit(photo, { pw, ph, width, height, needed, protect: options.protect, wordRows: options.wordRows ?? [], extend: options.extend !== false })
    if (safe) return safe
  }
  if (needed <= maxUpscale) {
    let pipeline = sharp(photo).rotate().resize(width, height, { fit: 'cover', position: sharp.strategy.attention, kernel: 'lanczos3' })
    if (needed > 1.05) {
      pipeline = pipeline.sharpen({ sigma: 0.6, m1: 0.5, m2: 1.5 })
      edits.push(`upscale_${needed.toFixed(2)}x_lanczos3_sharpen`)
    }
    const raw = await pipeline.removeAlpha().raw().toBuffer()
    return { raw, width, height, scale: needed, neededScale: needed, edits }
  }
  const inner = {
    width: Math.min(width, Math.round(pw * maxUpscale)),
    height: Math.min(height, Math.round(ph * maxUpscale)),
  }
  const applied = Math.max(inner.width / pw, inner.height / ph)
  const left = Math.floor((width - inner.width) / 2)
  const top = Math.floor((height - inner.height) / 2)
  const [r, g, b] = options.background ?? await meanColour(photo)
  const innerRaw = await sharp(photo).rotate()
    .resize(inner.width, inner.height, { fit: 'cover', position: sharp.strategy.attention, kernel: 'lanczos3' })
    .sharpen({ sigma: 0.6, m1: 0.5, m2: 1.5 })
    .removeAlpha().raw().toBuffer()
  const raw = await sharp({ create: { width, height, channels: 3, background: { r, g, b } } })
    .composite([{ input: innerRaw, raw: { width: inner.width, height: inner.height, channels: 3 }, left, top }])
    .removeAlpha().raw().toBuffer()
  edits.push(`upscale_${applied.toFixed(2)}x_lanczos3_sharpen`, `letterboxed_window_needed_${needed.toFixed(2)}x`)
  return { raw, width, height, scale: applied, neededScale: needed, letterbox: { left, top, ...inner }, edits }
}

/** ENG-2318 — a head-and-shoulders keep box and the face it was drawn around. */
export type PersonKeepBox = NormalizedBox & { face?: NormalizedBox }

/**
 * ENG-1889 (staging 8bb28edd, 4 Nov: a podcast still of Dennis Tan, sat on the left, was cropped by
 * saliency to the patterned cushion and empty armchair on the right) — each face found in a photo, as
 * the head and shoulders around it: the crop keeps them whole, like the photo's own lettering. ENG-2318 — each
 * carries the `face` itself, which a raised cover headline never covers. PURE.
 */
export function personKeepBoxes(faces: readonly NormalizedBox[]): PersonKeepBox[] {
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return faces
    .filter((face) => face.width > 0 && face.height > 0)
    .map((face) => {
      const x0 = clamp(face.x - face.width * 0.5)
      const x1 = clamp(face.x + face.width * 1.5)
      const y0 = clamp(face.y - face.height * 0.15)
      const y1 = clamp(face.y + face.height * 2.2)
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, face: { x: face.x, y: face.y, width: face.width, height: face.height } }
    })
}

/**
 * ENG-2062 (Amna, 12 Nov: her own wide photo of Peter Safran and James Gunn showed both in the Fix
 * slides preview, but the full-bleed cover kept the left part and cut James Gunn off) — the keep box
 * for a photo the operator uploaded: a point at the photo's middle, so the crop is centred exactly as
 * the preview shows it (`object-fit: cover`, centred). Their photo is framed as they saw it, never by
 * saliency, its lettering or its faces.
 */
export const OPERATOR_PHOTO_CENTRE: NormalizedBox = { x: 0.5, y: 0.5, width: 0, height: 0 }

/** ENG-2404 — the clear space kept between a whole photo over its blur and the words it moved off (window px). */
export const CONTAINED_PHOTO_WORD_GAP_PX = 24

/** ENG-2404 — word rows that overlap or touch, as one (a headline and its body over the same rows count once). PURE. */
function mergedRows(rows: ReadonlyArray<{ y0: number; y1: number }>): Array<{ y0: number; y1: number }> {
  const merged: Array<{ y0: number; y1: number }> = []
  for (const row of [...rows].filter((r) => r.y1 > r.y0).sort((a, b) => a.y0 - b.y0)) {
    const last = merged.at(-1)
    if (last && row.y0 <= last.y1) last.y1 = Math.max(last.y1, row.y1)
    else merged.push({ ...row })
  }
  return merged
}

/** ENG-2404 — a row of the slide's words (window px). `title`: a headline, eyebrow or second block, kept off the photo first. */
export interface ContainedPhotoWordRow {
  y0: number
  y1: number
  title?: boolean
}

/**
 * ENG-2404 (staging ec2c2fdf, slide 2: a four-line headline ran from the blur onto the photo set in the middle, white
 * over a light wall) — where a photo shown whole over a blur of itself stands in its window (its top, window px). In the
 * middle, as before, when no words lie on it there. Else, in order: where it covers the fewest rows of title letters
 * (staging 372b389d, slide 4: dodging a five-line body, it had moved onto the headline and the second block, dark letters
 * on a busy photo); then the fewest rows of any letters; then where it comes least within
 * {@link CONTAINED_PHOTO_WORD_GAP_PX} of them; then the nearest to the middle. Words it still covers are read on the part
 * of the photo they lie on, and get the slide's legibility panel where they do not read there. PURE.
 */
export function containedPhotoTop(photoHeight: number, windowHeight: number, wordRows: ReadonlyArray<ContainedPhotoWordRow>): number {
  const centred = Math.floor((windowHeight - photoHeight) / 2)
  const room = Math.max(0, windowHeight - photoHeight)
  const rows = mergedRows(wordRows)
  const titles = mergedRows(wordRows.filter((row) => row.title))
  const gap = CONTAINED_PHOTO_WORD_GAP_PX
  const padded = mergedRows(rows.map((row) => ({ y0: row.y0 - gap, y1: row.y1 + gap })))
  const covered = (list: ReadonlyArray<{ y0: number; y1: number }>, top: number) => list.reduce(
    (sum, row) => sum + Math.max(0, Math.min(row.y1, top + photoHeight) - Math.max(row.y0, top)),
    0,
  )
  if (room === 0 || covered(rows, centred) === 0) return centred
  // Each free band between the words, and between the titles alone (and the window's ends): its edges and its middle;
  // and each block's gap-clear edges.
  const bandsBetween = (list: ReadonlyArray<{ y0: number; y1: number }>) => {
    const edges = [0, ...list.flatMap((row) => [row.y0, row.y1]), windowHeight]
    return Array.from({ length: edges.length / 2 }, (_, i) => ({ y0: edges[i * 2], y1: edges[i * 2 + 1] }))
  }
  const candidates = [
    centred, 0, room,
    ...[...bandsBetween(rows), ...bandsBetween(titles)].flatMap((band) => [band.y0, band.y1 - photoHeight, (band.y0 + band.y1 - photoHeight) / 2]),
    ...[...rows, ...titles].flatMap((row) => [row.y1 + gap, row.y0 - gap - photoHeight]),
  ].map((top) => Math.max(0, Math.min(room, Math.round(top))))
  const score = (top: number) => [covered(titles, top), covered(rows, top), covered(padded, top), Math.abs(top - centred)]
  return candidates.reduce((best, top) => {
    const [a, b] = [score(top), score(best)]
    const diff = a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]
    return diff < 0 ? top : best
  }, centred)
}

/** ENG-2459 — how far a reused extension's photo may lie further under the words than its own best place (share of its height). */
const EXTENSION_REUSE_SLACK = 0.1

/**
 * ENG-2459 — what of a photo shown whole at `top` the slide's words lie over (window px, by rows): its lettering and
 * people (`protect`, normalised to the photo), the photo under a headline, eyebrow or second block (`titles`), and the
 * photo as a whole. PURE.
 */
function containedPhotoCover(photoHeight: number, top: number, wordRows: ReadonlyArray<ContainedPhotoWordRow>, protect: readonly NormalizedBox[]): { kept: number; titles: number; photo: number } {
  const overlap = (rows: ReadonlyArray<{ y0: number; y1: number }>, spans: ReadonlyArray<{ y0: number; y1: number }>) => mergedRows(rows).reduce(
    (sum, row) => sum + spans.reduce((inner, span) => inner + Math.max(0, Math.min(row.y1, span.y1) - Math.max(row.y0, span.y0)), 0),
    0,
  )
  const photo = [{ y0: top, y1: top + photoHeight }]
  const kept = mergedRows(protect.map((box) => ({ y0: top + box.y * photoHeight, y1: top + (box.y + box.height) * photoHeight })))
  return { kept: overlap(wordRows, kept), titles: overlap(wordRows.filter((row) => row.title), photo), photo: overlap(wordRows, photo) }
}

/**
 * ENG-2459 — an extension made with the photo at `earlierTop` may stand for this layout's place (`top`): the words
 * cover no more of the photo's lettering and people there, a headline no more of the photo (review: the place
 * `containedPhotoTop` picks keeps titles off first), and the words no more of the photo than a tenth of its height
 * beyond what they cover at its own place. PURE.
 */
export function extensionFitsLayout(photoHeight: number, earlierTop: number, top: number, wordRows: ReadonlyArray<ContainedPhotoWordRow>, protect: readonly NormalizedBox[]): boolean {
  if (earlierTop === top) return true
  const then = containedPhotoCover(photoHeight, earlierTop, wordRows, protect)
  const now = containedPhotoCover(photoHeight, top, wordRows, protect)
  return then.kept <= now.kept && then.titles <= now.titles
    && then.photo <= now.photo + Math.max(CONTAINED_PHOTO_WORD_GAP_PX, Math.round(EXTENSION_REUSE_SLACK * photoHeight))
}

/**
 * ENG-2445 (carousel pictures, phase 3: "extend") — paints past a photo's own edges to fill a window it is shown whole
 * in: `canvas` is the window, the photo at `rect` over flat grey. Returns the window-sized picture with the photo's own
 * pixels laid back at `rect` (only a thin band at its edge blended), or null (the blurred backdrop stands). Set for one render with {@link withPhotoExtender}.
 */
export type PhotoExtender = (params: {
  canvas: Buffer
  photo: Buffer
  width: number
  height: number
  rect: { left: number; top: number; width: number; height: number }
}) => Promise<Buffer | null>

/** ENG-2459 — one try at extending a photo in a window: where the photo lay (window px) and the picture, or null (refused, failed). */
type ExtensionTry = { left: number; top: number; picture: Promise<Buffer | null> }

const photoExtenderScope = new AsyncLocalStorage<{ extend: PhotoExtender; allowed: Set<string>; placed: Map<string, ExtensionTry[]> }>()

const photoKey = (photo: Buffer) => createHash('sha1').update(photo).digest('hex')

/**
 * ENG-2445 — `work` with `extender` filling the windows a photo is shown whole in (instead of a blur of itself), for
 * the photos `allowPhotoExtension` names in it only.
 */
export function withPhotoExtender<T>(extender: PhotoExtender, work: () => Promise<T>): Promise<T> {
  return photoExtenderScope.run({ extend: extender, allowed: new Set(), placed: new Map() }, work)
}

/**
 * ENG-2445 review — names a placed photo (its exact bytes, as the slide carries them) as one this render may extend:
 * a found or cited source photo. Never the operator's own, the brand's product photo or a still of the deck's video,
 * and nothing else is extended (a photo re-read from its address on a replay keeps the blur). No render scope: no-op.
 */
export function allowPhotoExtension(photo: Buffer): void {
  photoExtenderScope.getStore()?.allowed.add(photoKey(photo))
}

/** ENG-2445 — the fit showed the photo whole in its window: over a blur of itself, or extended past its edges. PURE. */
export function isContainedPhotoFit(edits: readonly string[]): boolean {
  return edits.includes('text_safe_contain_on_blur') || edits.includes('text_safe_contain_extended')
}

/**
 * ENG-1822 — the cover crop that keeps the photo's prominent text whole, or (text wider than the
 * window) the whole photo contained over a blurred, darkened cover of itself. Null when the text sits
 * on no cropped axis (nothing is cut either way): the salient crop then stands.
 */
async function textSafeFit(
  photo: Buffer,
  p: { pw: number; ph: number; width: number; height: number; needed: number; protect: NormalizedBox[]; wordRows: ReadonlyArray<ContainedPhotoWordRow>; extend?: boolean },
): Promise<FittedPhoto | null> {
  const sw = Math.max(p.width, Math.round(p.pw * p.needed))
  const sh = Math.max(p.height, Math.round(p.ph * p.needed))
  const horizontal = sw > p.width
  const span = horizontal ? sw : sh
  const room = horizontal ? p.width : p.height
  if (span <= room) return null
  const from = Math.min(...p.protect.map((box) => (horizontal ? box.x : box.y))) * span
  const to = Math.max(...p.protect.map((box) => (horizontal ? box.x + box.width : box.y + box.height))) * span
  const edits: string[] = p.needed > 1.05 ? [`upscale_${p.needed.toFixed(2)}x_lanczos3_sharpen`] : []
  const sharpen = (pipeline: sharp.Sharp) => (p.needed > 1.05 ? pipeline.sharpen({ sigma: 0.6, m1: 0.5, m2: 1.5 }) : pipeline)
  if (to - from <= room) {
    const offset = Math.round(Math.min(span - room, Math.max(0, (from + to) / 2 - room / 2)))
    const raw = await sharpen(sharp(photo).rotate().resize(sw, sh, { fit: 'fill', kernel: 'lanczos3' })
      .extract(horizontal ? { left: offset, top: 0, width: p.width, height: p.height } : { left: 0, top: offset, width: p.width, height: p.height }))
      .removeAlpha().raw().toBuffer()
    return { raw, width: p.width, height: p.height, scale: p.needed, neededScale: p.needed, edits: [...edits, 'text_safe_crop'], photoRect: { left: horizontal ? -offset : 0, top: horizontal ? 0 : -offset, width: sw, height: sh } }
  }
  const scale = Math.min(p.width / p.pw, p.height / p.ph)
  const inner = { width: Math.min(p.width, Math.round(p.pw * scale)), height: Math.min(p.height, Math.round(p.ph * scale)) }
  const left = Math.floor((p.width - inner.width) / 2)
  const top = containedPhotoTop(inner.height, p.height, p.wordRows)
  const front = await sharp(photo).rotate().resize(inner.width, inner.height, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().png().toBuffer()
  const placed = { raw: undefined as Buffer | undefined, width: p.width, height: p.height, scale, neededScale: p.needed, letterbox: { left, top, ...inner }, photoRect: { left, top, ...inner } }
  // ENG-2445 — with an extender set for this render, the photo's surroundings are painted on past its edges; the
  // photo's own pixels are laid back on top. Any failure keeps the blurred backdrop.
  const scope = photoExtenderScope.getStore()
  const key = scope && p.extend !== false ? photoKey(photo) : undefined
  if (scope && key && scope.allowed.has(key)) {
    // ENG-2459 (production 98f1c8c1: a template slide's photo was extended for one layout, asked again for the next
    // layout's words at another height, refused there, and the slide shipped on the blur) — a photo already extended
    // in this window size is reused, the photo where that extension put it, when this layout's words stay as clear of
    // it there (`extensionFitsLayout`). Only otherwise is it extended at this layout's own place: the extender's own
    // limits hold (3 a render, one answer per place).
    const slot = `${key}:${p.width}x${p.height}:${inner.width}x${inner.height}`
    const suited = (scope.placed.get(slot) ?? []).filter((earlier) => extensionFitsLayout(inner.height, earlier.top, top, p.wordRows, p.protect))
    let extension: { picture: Buffer; left: number; top: number } | null = null
    for (const earlier of suited) {
      const picture = await earlier.picture
      if (picture) { extension = { picture, left: earlier.left, top: earlier.top }; break }
    }
    if (!extension) {
      const picture = (async () => {
        const canvas = await sharp({ create: { width: p.width, height: p.height, channels: 3, background: { r: 128, g: 128, b: 128 } } })
          .composite([{ input: front, left, top }]).jpeg({ quality: 95 }).toBuffer()
        return scope.extend({ canvas, photo: front, width: p.width, height: p.height, rect: { left, top, ...inner } })
      })().catch(() => null)
      scope.placed.set(slot, [...(scope.placed.get(slot) ?? []), { left, top, picture }])
      const made = await picture
      if (made) extension = { picture: made, left, top }
    }
    if (extension) {
      // The extender lays the photo back itself (its edge blended into the extension, never a hard line).
      const raw = await sharp(extension.picture).resize(p.width, p.height, { fit: 'fill' }).removeAlpha().raw().toBuffer()
      const at = { left: extension.left, top: extension.top, ...inner }
      return { ...placed, letterbox: at, photoRect: at, raw, edits: ['text_safe_contain_extended'] }
    }
  }
  const backdrop = await sharp(photo).rotate().resize(p.width, p.height, { fit: 'cover' }).blur(28).modulate({ brightness: 0.7 }).removeAlpha().png().toBuffer()
  const raw = await sharp(backdrop).composite([{ input: front, left, top }]).removeAlpha().raw().toBuffer()
  return { ...placed, raw, edits: ['text_safe_contain_on_blur'] }
}

/**
 * The panel colour around a box on the painted slide: the median of the pixels in a ring 4–14 px
 * outside it that are neither matte (`alpha`) nor tinted toward the key. Undefined when too few.
 */
function panelColourAround(C: Buffer, W: number, H: number, b: PixelBox, key: PhotoWindowKey, alpha?: Float32Array): [number, number, number] | undefined {
  const sample: number[] = []
  const take = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const p = y * W + x
    if (alpha && !Number.isNaN(alpha[p])) return
    if (keyTint(key, C[p * 3], C[p * 3 + 1], C[p * 3 + 2]) >= TINT) return
    sample.push(p * 3)
  }
  for (let k = 4; k < 14; k += 3) {
    for (let x = b.x0 - k; x < b.x1 + k; x += 5) { take(x, b.y0 - k); take(x, b.y1 + k - 1) }
    for (let y = b.y0 - k; y < b.y1 + k; y += 5) { take(b.x0 - k, y); take(b.x1 + k - 1, y) }
  }
  return sample.length < 8 ? undefined : medianColour(C, sample)
}

// ───────────────────────────── composite ─────────────────────────────

export interface PhotoWindowComposite {
  /** The finished slide, PNG. */
  png: Buffer
  /** Every window pixel written as photo (outside the code fade and the 1 px feather) is the fitted photo's own bytes. */
  photoPixelsUntouched: boolean
  /** Share of window pixels that are the photo, untouched. */
  untouchedPct: number
  /** Pure key still visible anywhere after compositing. */
  residualKeyPx: number
  /** Key tint left around the windows that the photo itself does not carry. */
  residualTintPx: number
  /** Per window: whether a code fade was drawn (the reference fades, the painter drew a hard edge). */
  codeFade: boolean[]
  /** Per window: whether a code scrim was drawn over the photo toward the slide's edge. */
  codeScrim: boolean[]
  /** ENG-1358 — per window: whether the painter's own fade was replaced by the photo (see `underTint`). */
  painterFadeReplaced: boolean[]
  /** Per window: the light edits applied to its photo. */
  edits: string[][]
  /** Per window: where the photo went on the slide. */
  placedBoxes: Array<PixelBox | null>
}

/**
 * ENG-1358 — the painter's fade on a full-bleed window under a code scrim, made photo in `alpha` (0):
 * inside the matte, every key-tinted pixel (partly keyed, or a pocket the matte never reached) that
 * the line from the key to the panel explains; a pocket's rim, mixed from a letter and the fade, is
 * un-mixed onto the letter's colour (`alpha`/`fg`); then, from the photo outward, the backdrop on
 * that line it runs on into, as far as the requested box. Returns the box the photo now covers.
 */
function replacePainterFade(params: {
  rgb: Buffer
  W: number
  H: number
  key: PhotoWindowKey
  alpha: Float32Array
  fg: Uint8ClampedArray
  matteBox: PixelBox
  requested: PixelBox
  keyColour: readonly [number, number, number]
  panel: readonly number[]
}): PixelBox {
  const { rgb, W, H, key, alpha, fg, matteBox: m, keyColour: K, panel: B } = params
  const d = [B[0] - K[0], B[1] - K[1], B[2] - K[2]]
  const len2 = Math.max(1, d[0] * d[0] + d[1] * d[1] + d[2] * d[2])
  const onLine = (p: number) => {
    const v = [rgb[p * 3] - K[0], rgb[p * 3 + 1] - K[1], rgb[p * 3 + 2] - K[2]]
    const t = Math.max(0, Math.min(1, (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / len2))
    return Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]) <= PAINTER_FADE_LINE_TOLERANCE
  }
  const tintedAt = (p: number) => keyTint(key, rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]) >= TINT
  const rim: number[] = []
  for (let y = m.y0; y < m.y1; y++) {
    for (let x = m.x0; x < m.x1; x++) {
      const p = y * W + x
      const a = alpha[p]
      const pocket = Number.isNaN(a) && tintedAt(p)
      if (!(a > 0) && !pocket) continue
      if (onLine(p)) alpha[p] = 0
      else if (pocket) rim.push(p)
    }
  }
  // A pocket's rim: C = w·T + (1−w)·Q, T the clean letter beside it, Q the fade it met (the colour of a
  // neighbour that just became photo). Kept painted, it was a key-coloured ring inside the letter.
  for (const p of rim) {
    const x = p % W, y = (p - x) / W
    let q = -1, t = -1
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
      const r = yy * W + xx
      const near = Math.abs(dx) <= 1 && Math.abs(dy) <= 1
      if (near && q < 0 && alpha[r] === 0) q = r
      if (t < 0 && Number.isNaN(alpha[r]) && !tintedAt(r)) t = r
    }
    if (q < 0 || t < 0) continue
    const T = [rgb[t * 3], rgb[t * 3 + 1], rgb[t * 3 + 2]], Q = [rgb[q * 3], rgb[q * 3 + 1], rgb[q * 3 + 2]]
    const e = [T[0] - Q[0], T[1] - Q[1], T[2] - Q[2]]
    const w = Math.max(0, Math.min(1, ((rgb[p * 3] - Q[0]) * e[0] + (rgb[p * 3 + 1] - Q[1]) * e[1] + (rgb[p * 3 + 2] - Q[2]) * e[2]) / Math.max(1, e[0] * e[0] + e[1] * e[1] + e[2] * e[2])))
    alpha[p] = w
    fg[p * 3] = T[0]; fg[p * 3 + 1] = T[1]; fg[p * 3 + 2] = T[2]
  }
  const queue: number[] = []
  for (let y = m.y0; y < m.y1; y++) for (let x = m.x0; x < m.x1; x++) if (alpha[y * W + x] === 0) queue.push(y * W + x)
  // The run-on: untinted backdrop (the fade's dark end, the panel past it) joined to the photo. Copy
  // set on the backdrop is off the line and stops it, so does anything it encloses.
  const r = { x0: Math.max(0, Math.min(m.x0, params.requested.x0)), y0: Math.max(0, Math.min(m.y0, params.requested.y0)), x1: Math.min(W, Math.max(m.x1, params.requested.x1)), y1: Math.min(H, Math.max(m.y1, params.requested.y1)) }
  const box = { ...m }
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head]
    const x = p % W, y = (p - x) / W
    for (const [xx, yy] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (xx < r.x0 || yy < r.y0 || xx >= r.x1 || yy >= r.y1) continue
      const q = yy * W + xx
      if (!Number.isNaN(alpha[q]) || !onLine(q)) continue
      alpha[q] = 0
      queue.push(q)
      if (xx < box.x0) box.x0 = xx
      if (yy < box.y0) box.y0 = yy
      if (xx + 1 > box.x1) box.x1 = xx + 1
      if (yy + 1 > box.y1) box.y1 = yy + 1
    }
  }
  return box
}

/**
 * Put each window's photo under the painted layer: pure key pixels become the photo, partly keyed
 * pixels are un-mixed (painted share kept, key share replaced by the photo), and elements the
 * painter drew over the window stay on top. `photos[i]` goes into window i (the last photo repeats
 * if fewer are given). `fades[i]` draws the reference's fade into the panel in code, `scrims[i]` the
 * dark gradient it lays over its photo toward the slide's edge.
 */
export async function compositePhotoWindows(params: {
  painted: Buffer
  det: PhotoWindowDetection
  photos: Buffer[]
  /** Per window: its fade side(s) — review, round 3: a spot can fade on both its sides. */
  fades?: Array<PhotoWindowFade | readonly PhotoWindowFade[] | undefined>
  /** Per window: its scrim(s), one per slide edge the photo touches (review, round 3). */
  scrims?: Array<PhotoWindowScrim | readonly PhotoWindowScrim[] | undefined>
  /**
   * ENG-1358 — per window: a full-bleed spot, the photo running under the style's tint to the slide's
   * edges. A fade the painter drew there is its own backdrop: with a code scrim drawn, it is replaced.
   */
  underTint?: boolean[]
  /** ENG-1822 — per photo: its prominent text, normalised to the photo, kept whole by the crop. */
  photoText?: Array<NormalizedBox[] | undefined>
}): Promise<PhotoWindowComposite> {
  const { det } = params
  const W = det.width, H = det.height
  const key = det.key
  const C = params.painted
  const out = Buffer.from(C)
  let untouched = 0, windowPx = 0, residualTint = 0
  let hashesMatch = true
  const codeFade: boolean[] = []
  const codeScrim: boolean[] = []
  const edits: string[][] = []
  const placedBoxes: Array<PixelBox | null> = []
  const painterFadeReplaced: boolean[] = []
  /** The matte; copied before a replaced painter fade changes it (the detection stays as it was read). */
  let alpha = det.alpha
  let fg = det.fg
  let detectedIndex = 0
  for (const [wi, win] of det.windows.entries()) {
    if (!win.detected || !win.bbox || !win.matteBox || !win.keyMeasured) {
      codeFade.push(false); codeScrim.push(false); painterFadeReplaced.push(false); edits.push([]); placedBoxes.push(null)
      continue
    }
    const label = det.mainLabels[detectedIndex++]
    let b = win.matteBox
    const source = params.photos[wi] ?? params.photos[params.photos.length - 1]
    if (!source) throw new Error('photo window: no photo to composite')
    // The panel around the window (the run-on's own), never the rows past its edge: after a run-on
    // those are the copy's (review, round 3).
    const panel = win.panel ?? panelColourAround(C, W, H, b, key, alpha)
    const painterFaded = win.fadePx / Math.max(1, win.bbox.x1 - win.bbox.x0) > PAINTER_FADE_PX_PER_COLUMN
    const scrimEntry = params.scrims?.[wi]
    const scrims: readonly PhotoWindowScrim[] = scrimEntry === undefined ? [] : 'side' in scrimEntry ? [scrimEntry] : scrimEntry
    // ENG-1358 (prod 18 Oct, A47 News slides 1 and 5) — a full-bleed photo under the style's tint, and
    // the painter faded the key into its own dark backdrop behind the copy. Un-mixed, that fade came
    // out as a jagged mosaic round the caption (each pixel mixed from its nearest clean colour, a
    // letter's white or the backdrop's black), the key-tinted counters the letters enclose, which the
    // matte never reaches, stayed purple, and the backdrop's dark end showed below the photo. The code
    // scrim is the style's tint, so the painter's fade is only backdrop: every key-tinted pixel the
    // line from the key to the panel explains becomes the photo, and so does the backdrop it runs on
    // into, as far as the requested spot. A pixel off that line carries the copy (a letter, its
    // anti-aliased edge, a thin stroke the encoder tinted) and is un-mixed or kept as before.
    const replaceFade = Boolean(params.underTint?.[wi]) && painterFaded
      && scrims.some((scrim) => (scrim.extent > 0 || (scrim.bandPx ?? 0) > 0) && scrim.opacity > 0)
    painterFadeReplaced.push(replaceFade)
    if (replaceFade) {
      if (alpha === det.alpha) alpha = Float32Array.from(det.alpha)
      if (fg === det.fg) fg = Uint8ClampedArray.from(det.fg)
      b = replacePainterFade({ rgb: C, W, H, key, alpha, fg, matteBox: b, requested: win.requested, keyColour: win.keyMeasured, panel: panel ?? [0, 0, 0] })
    }
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0
    const protect = params.photoText?.[wi] ?? params.photoText?.[params.photoText.length - 1]
    const fitted = await fitPhotoToWindow(source, bw, bh, { background: panel, ...(protect?.length ? { protect } : {}) })
    const photo = Buffer.from(fitted.raw)
    const untouchedPhoto = fitted.raw
    edits.push(fitted.edits)
    placedBoxes.push(b)
    /** Window pixels the code fade or scrim changed: left out of the byte check. */
    const modified = new Uint8Array(bw * bh)
    // Code fade: the reference fades its photo into the panel. When the painter drew that fade
    // itself (key → panel gradient) the matte already carries it; only a HARD edge gets one here.
    const fadeEntry = params.fades?.[wi]
    const fadeSides: readonly PhotoWindowFade[] = fadeEntry === undefined ? [] : typeof fadeEntry === 'string' ? [fadeEntry] : fadeEntry
    let faded = false
    // The fade ends on the panel colour around the window (a window with no panel anywhere darkens
    // to black). The painter was told not to paint the fade, so it is always drawn here (review, 1 Oct).
    const fadeTo = panel ?? [0, 0, 0]
    for (const fadeSide of painterFaded ? [] : fadeSides) {
      const vertical = fadeSide === 'bottom' || fadeSide === 'top'
      const band = Math.round((vertical ? bh : bw) * 0.28)
      faded = true
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const dist = fadeSide === 'bottom' ? bh - 1 - y : fadeSide === 'top' ? y : fadeSide === 'right' ? bw - 1 - x : x
          if (dist >= band) continue
          const t = (1 - dist / band) ** 1.6
          const o = (y * bw + x) * 3
          for (let ch = 0; ch < 3; ch++) photo[o + ch] = Math.round(photo[o + ch] * (1 - t) + fadeTo[ch] * t)
          modified[o / 3] = 1
        }
      }
    }
    codeFade.push(faded)
    // Code scrim (review, round 2): the reference's dark gradient over its photo toward the slide's
    // edge, linear from nothing to its opacity at that edge, in its own colour (black by default).
    // Review, round 3 — one per edge the photo touches (a masthead's AND a headline's), each over its
    // own height: the analysed spot's, in pixels, when the caller measured it.
    let scrimmed = false
    for (const scrim of scrims) {
      if (!(scrim.extent > 0 || (scrim.bandPx ?? 0) > 0) || !(scrim.opacity > 0)) continue
      scrimmed = true
      const band = Math.max(1, Math.min(bh, Math.round(scrim.bandPx ?? bh * Math.min(1, scrim.extent))))
      const colour = (scrim.color ? hexToRgb(scrim.color) : null) ?? [0, 0, 0]
      for (let y = 0; y < bh; y++) {
        const dist = scrim.side === 'bottom' ? bh - 1 - y : y
        if (dist >= band) continue
        const a = Math.min(1, scrim.opacity) * (1 - dist / band)
        for (let x = 0; x < bw; x++) {
          const o = (y * bw + x) * 3
          for (let ch = 0; ch < 3; ch++) photo[o + ch] = Math.round(photo[o + ch] * (1 - a) + colour[ch] * a)
          modified[o / 3] = 1
        }
      }
    }
    codeScrim.push(scrimmed)
    const written = new Uint8Array(bw * bh)
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) {
        const p = y * W + x
        const a = alpha[p]
        if (Number.isNaN(a)) continue
        const o = ((y - b.y0) * bw + (x - b.x0)) * 3
        windowPx++
        if (a === 0) {
          // 1 px feather on the flat region's own edge: blend toward the painted neighbour it meets.
          let edgeF: number[] | null = null
          for (let dy = -1; dy <= 1 && !edgeF; dy++) for (let dx = -1; dx <= 1 && !edgeF; dx++) {
            const xx = x + dx, yy = y + dy
            if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
            const r = yy * W + xx
            if (det.labels[r] !== label && !Number.isNaN(alpha[r]) && alpha[r] >= 0.9) edgeF = [fg[r * 3], fg[r * 3 + 1], fg[r * 3 + 2]]
            else if (Number.isNaN(alpha[r])) edgeF = [C[r * 3], C[r * 3 + 1], C[r * 3 + 2]]
          }
          if (edgeF) {
            for (let ch = 0; ch < 3; ch++) out[p * 3 + ch] = Math.round(0.3 * edgeF[ch] + 0.7 * photo[o + ch])
            written[o / 3] = 2
          } else {
            untouched++
            out[p * 3] = photo[o]; out[p * 3 + 1] = photo[o + 1]; out[p * 3 + 2] = photo[o + 2]
            written[o / 3] = 1
          }
          continue
        }
        written[o / 3] = 3
        // The painted colour was a·F + (1−a)·K: keep the painted share (F) and put the photo where
        // the key was. Using F, not C − (1−a)·K, drops any hue the painter's gradient drifted into.
        for (let ch = 0; ch < 3; ch++) out[p * 3 + ch] = Math.max(0, Math.min(255, Math.round(a * fg[p * 3 + ch] + (1 - a) * photo[o + ch])))
      }
    }
    // De-spill: the faint key tint the matte stopped at (a soft halo) is removed from painted pixels
    // in the matte's edge band only, feathered out over it (full at ≤ 2 px, none past 8 px) — never
    // across a near-key panel, where a wide band left a hard-edged halo (review, 1 Oct).
    const matteMask = new Uint8Array(W * H)
    for (let p = 0; p < W * H; p++) if (!Number.isNaN(alpha[p])) matteMask[p] = 1
    const rings = DESPILL_RINGS.map(([radius, weight]) => [dilate(matteMask, W, H, radius), weight] as const)
    for (let p = 0; p < W * H; p++) {
      if (matteMask[p]) continue
      const weight = rings.find(([ring]) => ring[p])?.[1] ?? 0
      if (weight === 0) continue
      const t = keyTint(key, out[p * 3], out[p * 3 + 1], out[p * 3 + 2])
      if (t <= 0 || t >= TINT) continue
      const shift = Math.round(t * weight)
      if (key === 'magenta') { out[p * 3] -= shift; out[p * 3 + 2] -= shift } else out[p * 3 + 1] -= shift
    }
    // Byte check: every pixel written as photo, outside the fade and scrim, is the fitted photo's own bytes.
    const check = createHash('sha256'), ref = createHash('sha256')
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) {
        const li = (y - b.y0) * bw + (x - b.x0)
        if (written[li] !== 1 || modified[li]) continue
        const p = y * W + x
        check.update(out.subarray(p * 3, p * 3 + 3))
        ref.update(untouchedPhoto.subarray(li * 3, li * 3 + 3))
      }
    }
    if (check.digest('hex') !== ref.digest('hex')) hashesMatch = false
    // Residual key tint around the window that the photo itself does not carry.
    for (let y = Math.max(0, b.y0 - 4); y < Math.min(H, b.y1 + 4); y++) {
      for (let x = Math.max(0, b.x0 - 4); x < Math.min(W, b.x1 + 4); x++) {
        const insideCore = x > b.x0 + 3 && x < b.x1 - 4 && y > b.y0 + 3 && y < b.y1 - 4
        if (insideCore) continue
        const p = y * W + x
        if (keyTint(key, out[p * 3], out[p * 3 + 1], out[p * 3 + 2]) >= 40) {
          const inPhoto = x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1
          const o = ((y - b.y0) * bw + (x - b.x0)) * 3
          if (!inPhoto || keyTint(key, photo[o], photo[o + 1], photo[o + 2]) < 40) residualTint++
        }
      }
    }
  }
  // Pure key still visible anywhere after compositing.
  const keyLab = labOf(...PHOTO_WINDOW_KEYS[key].rgb)
  let residual = 0
  for (let p = 0; p < W * H; p++) {
    if (keyTint(key, out[p * 3], out[p * 3 + 1], out[p * 3 + 2]) < 60) continue
    if (deltaE(labOf(out[p * 3], out[p * 3 + 1], out[p * 3 + 2]), keyLab) < TOL) residual++
  }
  const png = await sharp(out, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
  return {
    png,
    photoPixelsUntouched: hashesMatch,
    untouchedPct: windowPx ? (untouched / windowPx) * 100 : 0,
    residualKeyPx: residual,
    residualTintPx: residualTint,
    codeFade,
    codeScrim,
    painterFadeReplaced,
    edits,
    placedBoxes,
  }
}

/**
 * The hard composite (fallback step 2): the photo pasted over the REQUESTED box, whatever the painter
 * drew there. Returns null when the paste would leave key on the slide or cover painted copy.
 */
export async function hardCompositePhoto(params: {
  painted: Buffer
  width: number
  height: number
  box: PixelBox
  photo: Buffer
  key: PhotoWindowKey
  /** Where the painted words are (normalised), so the paste never covers the copy. */
  textBoxes?: NormalizedBox[]
  /**
   * ENG-916 — the paint was never asked for a key window (its STYLE reference could not be pre-keyed):
   * no key can be left outside the box, and a key-coloured accent the painter chose is not a leak.
   */
  unkeyed?: true
  /** ENG-1822 — the paste is cut to the spot's shape (an oval, an arch): the paint shows around it. */
  shape?: PhotoSpotShape
  /** ENG-1822 — the photo's prominent text, normalised to the photo: the crop keeps it whole. */
  photoText?: NormalizedBox[]
  /**
   * ENG-1893 — the slide's other windows, pasted with their own photos in the same composite
   * (`hardCompositeLayer`): the key inside them is not left on the slide, so it does not refuse this paste.
   */
  alsoPasted?: PixelBox[]
}): Promise<{ png: Buffer; edits: string[] } | { refused: 'covers_copy' | 'key_outside_box' | 'empty_box' }> {
  const layer = await hardCompositeLayer(params)
  if ('refused' in layer) return layer
  const png = await sharp(params.painted, { raw: { width: params.width, height: params.height, channels: 3 } })
    .composite([layer.layer])
    .png()
    .toBuffer()
  return { png, edits: layer.edits }
}

/**
 * ENG-1893 — the hard composite's paste for one box, checked and fitted but not yet laid on the paint:
 * a slide with several windows lays every box's paste in one composite, each checked against the paint
 * as it came (no decode between pastes).
 */
export async function hardCompositeLayer(params: Parameters<typeof hardCompositePhoto>[0]): Promise<{ layer: sharp.OverlayOptions; edits: string[] } | { refused: 'covers_copy' | 'key_outside_box' | 'empty_box' }> {
  const { box, width: W, height: H } = params
  const bw = box.x1 - box.x0, bh = box.y1 - box.y0
  if (bw < 8 || bh < 8) return { refused: 'empty_box' }
  const covered = (params.textBoxes ?? []).some((t) => {
    const tb = { x0: t.x * W, y0: t.y * H, x1: (t.x + t.width) * W, y1: (t.y + t.height) * H }
    const ix = Math.max(0, Math.min(tb.x1, box.x1) - Math.max(tb.x0, box.x0))
    const iy = Math.max(0, Math.min(tb.y1, box.y1) - Math.max(tb.y0, box.y0))
    // Any real part of a word (past a 2% anti-alias margin) under the paste refuses it: a word 20%
    // covered is a garbled word (review, 1 Oct: the bar was 25%).
    return ix * iy > HARD_COMPOSITE_MAX_WORD_COVER * (tb.x1 - tb.x0) * (tb.y1 - tb.y0)
  })
  if (covered) return { refused: 'covers_copy' }
  // Key left OUTSIDE the box would show once the photo covers only the box.
  if (!params.unkeyed && keyPixelsOutside(params.painted, W, H, [box, ...(params.alsoPasted ?? [])], params.key) > PHOTO_WINDOW_MAX_STRAY_PX) return { refused: 'key_outside_box' }
  const fitted = await fitPhotoToWindow(params.photo, bw, bh, {
    background: panelColourAround(params.painted, W, H, box, params.key),
    ...(params.photoText?.length ? { protect: params.photoText } : {}),
  })
  // Review — cut to its shape only when the key the painter left is inside that shape: key between the
  // box and the shape would show round the cut (an off-centre oval), so the whole box is pasted instead.
  let shaped = Boolean(params.shape && params.shape !== 'rect' && !params.unkeyed)
  if (shaped) {
    const mask = await sharp(Buffer.from(`<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">${photoSpotShapeSvg(params.shape, 0, 0, bw, bh, '#fff')}</svg>`)).removeAlpha().greyscale().raw().toBuffer()
    let keyOutsideShape = 0
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        if (mask[y * bw + x] > 127) continue
        const p = ((box.y0 + y) * W + box.x0 + x) * 3
        if (isKeyColoured(params.key, params.painted[p], params.painted[p + 1], params.painted[p + 2])) keyOutsideShape++
      }
    }
    if (keyOutsideShape > PHOTO_WINDOW_MAX_STRAY_PX) shaped = false
  }
  const input = shaped
    ? await sharp(fitted.raw, { raw: { width: bw, height: bh, channels: 3 } })
      .ensureAlpha()
      .composite([{ input: Buffer.from(`<svg width="${bw}" height="${bh}" xmlns="http://www.w3.org/2000/svg">${photoSpotShapeSvg(params.shape, 0, 0, bw, bh, '#fff')}</svg>`), blend: 'dest-in' }])
      .png()
      .toBuffer()
    : null
  return {
    layer: input
      ? { input, left: box.x0, top: box.y0 }
      : { input: fitted.raw, raw: { width: bw, height: bh, channels: 3 }, left: box.x0, top: box.y0 },
    edits: shaped ? [...fitted.edits, `cut_to_${params.shape}`] : fitted.edits,
  }
}

/**
 * Pure key painted outside `box` (raw RGB): what would still show once a photo covers only the box.
 * ENG-1893 — several boxes: outside all of them (each takes a photo).
 */
export function keyPixelsOutside(painted: ArrayLike<number>, W: number, H: number, box: PixelBox | readonly PixelBox[], key: PhotoWindowKey): number {
  const boxes: readonly PixelBox[] = Array.isArray(box) ? box : [box as PixelBox]
  let outside = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (boxes.some((b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1)) continue
      const p = y * W + x
      if (isKeyColoured(key, painted[p * 3], painted[p * 3 + 1], painted[p * 3 + 2])) outside++
    }
  }
  return outside
}

/** Is this colour the key as a painter paints it (CIE76 ΔE < 25 from the pure key, and leaning to it)? */
export function isKeyColoured(key: PhotoWindowKey, r: number, g: number, b: number): boolean {
  if (keyTint(key, r, g, b) < 60) return false
  return deltaE(labOf(r, g, b), labOf(...PHOTO_WINDOW_KEYS[key].rgb)) < TOL
}

/**
 * The STYLE reference with its photo spot(s) already filled in the key (REPORT design edit 1): 8 of
 * 8 hard slides clean and correctly placed, painter fades down to none, the d3-00 key leak fixed.
 */
export async function prekeyReference(reference: Buffer, spots: Array<NormalizedBox & { shape?: PhotoSpotShape }>, key: PhotoWindowKey): Promise<Buffer> {
  const meta = await sharp(reference).rotate().metadata()
  const w = (meta.autoOrient?.width ?? meta.width) || 1080
  const h = (meta.autoOrient?.height ?? meta.height) || 1350
  // ENG-1822 — the key in the spot's own shape (an oval stays an oval), over the photo it replaces.
  const rects = spots.map((b) => photoSpotShapeSvg(b.shape, Math.round(b.x * w), Math.round(b.y * h), Math.round(b.width * w), Math.round(b.height * h), PHOTO_WINDOW_KEYS[key].hex)).join('')
  const keyed = await sharp(reference).rotate()
    .composite([{ input: Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`) }])
    .png()
    .toBuffer()
  // It is handed to the painter as prepared (the ladder never re-caps it): a style cue needs no more
  // than 1536 px, and it is brought under the provider's byte ceiling here, as every reference is
  // (`MAX_REFERENCE_BYTES`). A busy photographic reference can pass the ceiling even at 1536 px as a
  // PNG (review, 1 Oct), so it is made smaller, never re-encoded lossily: JPEG would smear the key.
  let edge = Math.min(PREKEYED_MAX_EDGE_PX, Math.max(w, h))
  let out = Math.max(w, h) > edge ? await sharp(keyed).resize(edge, edge, { fit: 'inside' }).png({ compressionLevel: 9 }).toBuffer() : keyed
  while (out.length > MAX_REFERENCE_BYTES && edge > 256) {
    edge = Math.round(edge * 0.8)
    out = await sharp(keyed).resize(edge, edge, { fit: 'inside' }).png({ compressionLevel: 9 }).toBuffer()
  }
  return out
}

const PREKEYED_MAX_EDGE_PX = 1536
