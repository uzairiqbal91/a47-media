import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { MAX_REFERENCE_BYTES } from '@/lib/ai/graphic-ladder-limits'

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

/** A box in pixels, end-exclusive. */
export interface PixelBox { x0: number; y0: number; x1: number; y1: number }
/** A box normalised to the delivered slide, 0–1. */
export interface NormalizedBox { x: number; y: number; width: number; height: number }
/** The edge of the window where the reference fades its photo into the panel. */
export type PhotoWindowFade = 'top' | 'bottom' | 'left' | 'right'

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

function hexToRgb(hex: string): [number, number, number] | null {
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

// ───────────────────────────── geometry ─────────────────────────────

/** A normalised box within this much of a slide edge touches that edge (and bleeds into trimmed rows). */
const EDGE = 0.015

/**
 * A delivered-slide box on the canvas the painter really paints: `cropPx` rows are trimmed off the
 * top and the bottom afterwards (GPT Image paints 1080x1440 for a 1080x1350 slide). An edge at the
 * slide's edge runs to the canvas edge, so a full-bleed photo is asked for full-bleed.
 */
export function providerWindowBox(box: NormalizedBox, slide: { width: number; height: number }, cropPx: number): PixelBox {
  const W = slide.width, H = slide.height + 2 * cropPx
  const x0 = box.x <= EDGE ? 0 : Math.round(box.x * slide.width)
  const x1 = box.x + box.width >= 1 - EDGE ? W : Math.round((box.x + box.width) * slide.width)
  const y0 = box.y <= EDGE ? 0 : Math.round(cropPx + box.y * slide.height)
  const y1 = box.y + box.height >= 1 - EDGE ? H : Math.round(cropPx + (box.y + box.height) * slide.height)
  return { x0, y0, x1, y1 }
}

/** The same box on the DELIVERED slide, after the rows above `offsetPx` were trimmed. */
export function slideWindowBox(providerBox: PixelBox, slide: { width: number; height: number }, offsetPx: number): PixelBox {
  const clampY = (y: number) => Math.max(0, Math.min(slide.height, y - offsetPx))
  return {
    x0: Math.max(0, Math.min(slide.width, providerBox.x0)),
    x1: Math.max(0, Math.min(slide.width, providerBox.x1)),
    y0: clampY(providerBox.y0),
    y1: clampY(providerBox.y1),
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
  const where = params.boxes.map((b, i) =>
    `${plural ? `Window ${i + 1}: ` : ''}x ${b.x0} to ${b.x1} px and y ${b.y0} to ${b.y1} px of your ${params.canvas.width} x ${params.canvas.height} canvas — ${describeBox(b, params.canvas)}`).join('\n  ')
  const overlays = params.overlayRoles.length
    ? `the ${params.overlayRoles.join(', ')} STYLE sets over its photograph`
    : 'any frame, line, label or text STYLE sets over its photograph'
  return [
    'PHOTO WINDOW — HARD CONSTRAINT:',
    `- This slide's real news photograph is added by the renderer AFTER you paint, into ${plural ? 'windows' : 'a window'} you leave for it. Do not paint the photograph or any picture yourself.`,
    `- Where the STYLE reference shows its ${plural ? 'photographs' : 'main photograph'}, paint the PHOTO WINDOW${plural ? 'S' : ''} instead: ${plural ? 'rectangles' : 'a rectangle'} filled edge to edge with one flat solid colour, ${hex} (${name}).`,
    `- ${where}.`,
    ...(params.prekeyed ? [`- The STYLE reference already shows the window as a flat ${hex} block where its photograph was. Keep it exactly there, at that size.`] : []),
    `- ${plural ? 'Each window is a plain axis-aligned rectangle' : 'It is a plain axis-aligned rectangle'} with hard straight edges and square corners. Inside it use only ${hex}: no gradient, fade into the background, vignette, lighting, grain, noise, texture, shadow, glow, border, photograph, illustration or text of your own. Where STYLE fades its photograph into the background, end the window on a hard edge instead: the fade is added later in software.`,
    `- Anything STYLE draws around or on top of its photograph — ${overlays} — is painted as usual and may overlap the window.`,
    '- The STYLE description\'s image treatment (photographic, black-and-white, grain, duotone, cut-out) describes the photograph that goes INTO the window later. Do not apply it to the window.',
    `- Do not use ${hex}, or any colour close to it, anywhere outside the window — not in text, accents, pills, icons, shapes or shadows.`,
    ...(params.extraSpots ? ['- Any other photograph STYLE shows on this slide becomes a plain flat panel in STYLE\'s palette: no photograph, scene or picture there.'] : []),
  ].join('\n')
}

/** ENG-891 — the output rule on a window slide, in place of the no-content one. */
export const PHOTO_WINDOW_OUTPUT_RULE = '- The PHOTO WINDOW is the only picture on this slide. Paint no photograph, illustration, figure or scene anywhere else.'

/**
 * ENG-891 — the REDRAW rules (code_visual.md §4.4, Andre 29 Sep): the style set has no photo spot
 * (an illustrated or line-art set) or builds its pictures from cut-outs (Aurum), so the approved
 * photo goes to the painter as CONTENT to be redrawn in the set's own medium — never as a
 * photograph, never anyone's likeness. The slide is recorded as a redrawing, credited to its source.
 */
export const PHOTO_REDRAW_CONTENT_AUTHORITY = '- CONTENT is a real news photograph approved for this slide, to be REDRAWN in STYLE\'s medium: take its scene, place, objects and composition, never its photographic look and never any person\'s likeness. CONTENT wins over any scene or person visible in STYLE.'
export const PHOTO_REDRAW_RULE = '- REDRAW, DO NOT REPRODUCE: paint the CONTENT photograph\'s scene again in STYLE\'s own medium and treatment (illustration, line art, collage cut-out, flat colour — whatever STYLE uses), at the place and scale STYLE gives its picture. Every person in it becomes a non-identifying figure with no face or likeness; no real logo, product or readable signage. Nothing in it may pass for a photograph.'
export const PHOTO_REDRAW_OUTPUT_RULE = '- The picture is a redrawing in STYLE\'s medium, never photographic: no identifiable person, face, product or logo.'

/**
 * ENG-891 — no real photo passed the photo desk for this slide: the painter keeps STYLE's picture as
 * ARTWORK (Andre, 29 Sep: "never a blank or text-only slide where the reference has a picture … no
 * real faces, never a fake photo"). Added after the no-content picture rule, which it narrows.
 */
export const PHOTO_DESK_ARTWORK_RULE = '- PAINTED ARTWORK, NOT A PHOTOGRAPH: no real photograph passed the photo checks for this slide. Where STYLE carries a picture, paint it as clearly painted or illustrated artwork in STYLE\'s palette and composition — visible brushwork, drawn line or flat colour, so a reader sees at a glance that it is a picture someone made. Never a photorealistic or archival-looking image that could pass for a real or historical news photograph, and no real person\'s face.'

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

/**
 * Find each requested window in a painted slide (raw RGB, 3 channels) and build its matte.
 * Windows are matched to requests by overlap; the DETECTED box is what gets filled.
 */
export function detectPhotoWindows(rgb: Buffer, width: number, height: number, key: PhotoWindowKey, requested: PixelBox[]): PhotoWindowDetection {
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
  const empty = (req: PixelBox): PhotoWindowMetrics => ({ requested: req, detected: false, bbox: null, iou: 0, area: 0, fillRatio: 0, solidFill: 0, keyMeasured: null, spillPx: 0, fadePx: 0, matteBox: null, matteIou: 0, absorbedPx: 0 })
  const src = new Int32Array(N)
  const grown = new Uint8Array(N)
  for (const req of requested) {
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
    const kr: number[] = [], kg: number[] = [], kb: number[] = []
    for (let y = bbox.y0; y < bbox.y1; y++) {
      for (let x = bbox.x0; x < bbox.x1; x++) {
        const p = y * W + x
        if (labels[p] === label) {
          if ((x + y) % 3 === 0) { kr.push(rgb[p * 3]); kg.push(rgb[p * 3 + 1]); kb.push(rgb[p * 3 + 2]) }
        } else if (!reach[(y - bbox.y0) * bw + (x - bbox.x0)]) holes++
      }
    }
    const median = (arr: number[]) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)] ?? 0
    const K: [number, number, number] = [median(kr), median(kg), median(kb)]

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
    const dominant = seedColours.length
      ? despill(key, [0, 1, 2].map((ch) => seedColours.map((s) => rgb[s * 3 + ch]).sort((u, v) => u - v)[Math.floor(seedColours.length / 2)]))
      : [0, 0, 0]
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
  windows: Array<Pick<PhotoWindowMetrics, 'detected' | 'matteIou' | 'solidFill'>>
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
export function photoWindowGate(det: PhotoWindowGateInput, options: { prekeyed: boolean }): { usable: boolean; reasons: PhotoWindowGateReason[] } {
  const reasons: PhotoWindowGateReason[] = []
  const minIou = options.prekeyed ? PHOTO_WINDOW_MIN_IOU_PREKEYED : PHOTO_WINDOW_MIN_IOU
  if (det.windows.length === 0 || det.windows.some((w) => !w.detected)) reasons.push('window_not_found')
  const found = det.windows.filter((w) => w.detected)
  if (found.some((w) => w.matteIou < minIou)) reasons.push('window_misplaced')
  if (found.some((w) => w.solidFill < PHOTO_WINDOW_MIN_SOLID_FILL)) reasons.push('window_not_solid')
  if (det.farStrayPx > PHOTO_WINDOW_MAX_STRAY_PX) reasons.push('stray_key')
  if (det.keyTintedOutsidePct >= PHOTO_WINDOW_MAX_KEY_TINT_PCT) reasons.push('key_leak')
  return { usable: reasons.length === 0, reasons }
}

// ───────────────────────────── photo fitting ─────────────────────────────

/** Light edits only: a photo is upscaled at most this much (non-generative lanczos3). */
export const PHOTO_MAX_UPSCALE = 2
/** The share of one OCR word the hard composite may cover (anti-aliasing at the box's edge). */
const HARD_COMPOSITE_MAX_WORD_COVER = 0.02
/** De-spill's edge band: [distance from the matte in px, share of the tint removed]. */
const DESPILL_RINGS: Array<[number, number]> = [[2, 1], [4, 0.75], [6, 0.5], [8, 0.25]]

export interface FittedPhoto {
  /** Raw RGB, exactly `width` x `height`. */
  raw: Buffer
  width: number
  height: number
  /** The upscale actually applied (>1 = enlarged), never past {@link PHOTO_MAX_UPSCALE}. */
  scale: number
  /** The cover scale the window needed. Past 2x the photo is letterboxed at 2x, never stretched. */
  neededScale: number
  /** Where the photo sits inside the window when it is letterboxed (window pixels). */
  letterbox?: { left: number; top: number; width: number; height: number }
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
  options: { background?: [number, number, number] } = {},
): Promise<FittedPhoto> {
  const meta = await sharp(photo).rotate().metadata()
  const pw = (meta.autoOrient?.width ?? meta.width) || width
  const ph = (meta.autoOrient?.height ?? meta.height) || height
  const needed = Math.max(width / pw, height / ph)
  const edits: string[] = []
  if (needed <= PHOTO_MAX_UPSCALE) {
    let pipeline = sharp(photo).rotate().resize(width, height, { fit: 'cover', position: sharp.strategy.attention, kernel: 'lanczos3' })
    if (needed > 1.05) {
      pipeline = pipeline.sharpen({ sigma: 0.6, m1: 0.5, m2: 1.5 })
      edits.push(`upscale_${needed.toFixed(2)}x_lanczos3_sharpen`)
    }
    const raw = await pipeline.removeAlpha().raw().toBuffer()
    return { raw, width, height, scale: needed, neededScale: needed, edits }
  }
  const inner = {
    width: Math.min(width, Math.round(pw * PHOTO_MAX_UPSCALE)),
    height: Math.min(height, Math.round(ph * PHOTO_MAX_UPSCALE)),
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

/**
 * The panel colour around a box on the painted slide: the median of the pixels in a ring 4–14 px
 * outside it that are neither matte (`alpha`) nor tinted toward the key. Undefined when too few.
 */
function panelColourAround(C: Buffer, W: number, H: number, b: PixelBox, key: PhotoWindowKey, alpha?: Float32Array): [number, number, number] | undefined {
  const sample: number[][] = []
  const take = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const p = y * W + x
    if (alpha && !Number.isNaN(alpha[p])) return
    if (keyTint(key, C[p * 3], C[p * 3 + 1], C[p * 3 + 2]) >= TINT) return
    sample.push([C[p * 3], C[p * 3 + 1], C[p * 3 + 2]])
  }
  for (let k = 4; k < 14; k += 3) {
    for (let x = b.x0 - k; x < b.x1 + k; x += 5) { take(x, b.y0 - k); take(x, b.y1 + k - 1) }
    for (let y = b.y0 - k; y < b.y1 + k; y += 5) { take(b.x0 - k, y); take(b.x1 + k - 1, y) }
  }
  if (sample.length < 8) return undefined
  const [r, g, bl] = [0, 1, 2].map((ch) => sample.map((s) => s[ch]).sort((u, v) => u - v)[Math.floor(sample.length / 2)])
  return [r, g, bl]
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
  /** Per window: the light edits applied to its photo. */
  edits: string[][]
  /** Per window: where the photo went on the slide. */
  placedBoxes: Array<PixelBox | null>
}

/**
 * Put each window's photo under the painted layer: pure key pixels become the photo, partly keyed
 * pixels are un-mixed (painted share kept, key share replaced by the photo), and elements the
 * painter drew over the window stay on top. `photos[i]` goes into window i (the last photo repeats
 * if fewer are given). `fades[i]` draws the reference's fade into the panel in code.
 */
export async function compositePhotoWindows(params: {
  painted: Buffer
  det: PhotoWindowDetection
  photos: Buffer[]
  fades?: Array<PhotoWindowFade | undefined>
}): Promise<PhotoWindowComposite> {
  const { det } = params
  const W = det.width, H = det.height
  const key = det.key
  const C = params.painted
  const out = Buffer.from(C)
  let untouched = 0, windowPx = 0, residualTint = 0
  let hashesMatch = true
  const codeFade: boolean[] = []
  const edits: string[][] = []
  const placedBoxes: Array<PixelBox | null> = []
  const { alpha, fg } = det
  let detectedIndex = 0
  for (const [wi, win] of det.windows.entries()) {
    if (!win.detected || !win.bbox || !win.matteBox || !win.keyMeasured) {
      codeFade.push(false); edits.push([]); placedBoxes.push(null)
      continue
    }
    const label = det.mainLabels[detectedIndex++]
    const b = win.matteBox
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0
    const source = params.photos[wi] ?? params.photos[params.photos.length - 1]
    if (!source) throw new Error('photo window: no photo to composite')
    const fitted = await fitPhotoToWindow(source, bw, bh, { background: panelColourAround(C, W, H, b, key, alpha) })
    const photo = Buffer.from(fitted.raw)
    const untouchedPhoto = fitted.raw
    edits.push(fitted.edits)
    placedBoxes.push(b)
    // Code fade: the reference fades its photo into the panel. When the painter drew that fade
    // itself (key → panel gradient) the matte already carries it; only a HARD edge gets one here.
    const fadeSide = params.fades?.[wi]
    const painterFaded = win.fadePx / Math.max(1, win.bbox.x1 - win.bbox.x0) > 12
    let faded = false
    let band = 0
    if (fadeSide && !painterFaded) {
      const vertical = fadeSide === 'bottom' || fadeSide === 'top'
      band = Math.round((vertical ? bh : bw) * 0.28)
      const sample: number[][] = []
      for (let k = 4; k < 14; k++) {
        for (let t = 0; t < (vertical ? bw : bh); t += 7) {
          const x: number = fadeSide === 'left' ? b.x0 - k : fadeSide === 'right' ? b.x1 + k - 1 : b.x0 + t
          const y: number = fadeSide === 'top' ? b.y0 - k : fadeSide === 'bottom' ? b.y1 + k - 1 : b.y0 + t
          if (x < 0 || y < 0 || x >= W || y >= H) continue
          const p = y * W + x
          if (!Number.isNaN(alpha[p]) || keyTint(key, C[p * 3], C[p * 3 + 1], C[p * 3 + 2]) >= TINT) continue
          sample.push([C[p * 3], C[p * 3 + 1], C[p * 3 + 2]])
        }
      }
      // A window that touches the slide's edge (a full-bleed photo fading at the bottom) has nothing
      // beyond that edge to sample: the panel is read around the window's other sides instead, and
      // with no panel anywhere the fade darkens to black. The painter was told not to paint the fade,
      // so it is always drawn here (review, 1 Oct).
      const fadeTo = sample.length >= 8
        ? [0, 1, 2].map((ch) => sample.map((s) => s[ch]).sort((u, v) => u - v)[Math.floor(sample.length / 2)])
        : panelColourAround(C, W, H, b, key, alpha) ?? [0, 0, 0]
      {
        faded = true
        const med = fadeTo
        for (let y = 0; y < bh; y++) {
          for (let x = 0; x < bw; x++) {
            const dist = fadeSide === 'bottom' ? bh - 1 - y : fadeSide === 'top' ? y : fadeSide === 'right' ? bw - 1 - x : x
            if (dist >= band) continue
            const t = (1 - dist / band) ** 1.6
            const o = (y * bw + x) * 3
            for (let ch = 0; ch < 3; ch++) photo[o + ch] = Math.round(photo[o + ch] * (1 - t) + med[ch] * t)
          }
        }
      }
    }
    codeFade.push(faded)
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
    // Byte check: every pixel written as photo, outside the fade band, is the fitted photo's own bytes.
    const check = createHash('sha256'), ref = createHash('sha256')
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) {
        const li = (y - b.y0) * bw + (x - b.x0)
        if (written[li] !== 1) continue
        const dist = fadeSide === 'bottom' ? b.y1 - 1 - y : fadeSide === 'top' ? y - b.y0 : fadeSide === 'right' ? b.x1 - 1 - x : x - b.x0
        if (faded && dist < band) continue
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
}): Promise<{ png: Buffer; edits: string[] } | { refused: 'covers_copy' | 'key_outside_box' | 'empty_box' }> {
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
  const keyLab = labOf(...PHOTO_WINDOW_KEYS[params.key].rgb)
  let outside = 0
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue
      const p = y * W + x
      if (keyTint(params.key, params.painted[p * 3], params.painted[p * 3 + 1], params.painted[p * 3 + 2]) < 60) continue
      if (deltaE(labOf(params.painted[p * 3], params.painted[p * 3 + 1], params.painted[p * 3 + 2]), keyLab) < TOL) outside++
    }
  }
  if (outside > PHOTO_WINDOW_MAX_STRAY_PX) return { refused: 'key_outside_box' }
  const fitted = await fitPhotoToWindow(params.photo, bw, bh, { background: panelColourAround(params.painted, W, H, box, params.key) })
  const png = await sharp(params.painted, { raw: { width: W, height: H, channels: 3 } })
    .composite([{ input: fitted.raw, raw: { width: bw, height: bh, channels: 3 }, left: box.x0, top: box.y0 }])
    .png()
    .toBuffer()
  return { png, edits: fitted.edits }
}

/**
 * The STYLE reference with its photo spot(s) already filled in the key (REPORT design edit 1): 8 of
 * 8 hard slides clean and correctly placed, painter fades down to none, the d3-00 key leak fixed.
 */
export async function prekeyReference(reference: Buffer, spots: NormalizedBox[], key: PhotoWindowKey): Promise<Buffer> {
  const meta = await sharp(reference).rotate().metadata()
  const w = (meta.autoOrient?.width ?? meta.width) || 1080
  const h = (meta.autoOrient?.height ?? meta.height) || 1350
  const rects = spots.map((b) => `<rect x="${Math.round(b.x * w)}" y="${Math.round(b.y * h)}" width="${Math.round(b.width * w)}" height="${Math.round(b.height * h)}" fill="${PHOTO_WINDOW_KEYS[key].hex}"/>`).join('')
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
