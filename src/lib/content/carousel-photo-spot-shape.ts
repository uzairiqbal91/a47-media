import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'

/**
 * ENG-1822 (Metrocon, 2 Nov: the style's photos sit in ovals and arches; the carousel showed plain
 * rectangles) — the shape a STYLE reference cuts its photo to. Read from the reference's own pixels
 * (no paid call), once per render with the spot's other pixel readings (`withPixelReadPhotoSpots`),
 * and carried to every step that draws the spot: the pre-keyed reference, the painter's PHOTO WINDOW
 * rule, the window gate's solid-fill floor and the hard composite's paste.
 */
export type PhotoSpotShape = 'rect' | 'rounded' | 'ellipse' | 'arch'

type Image = { data: Buffer; width: number; height: number; channels: number }

/** A sample is the panel when every channel is within this of the panel colour. */
const PANEL_TOLERANCE = 22
/** Diagonal steps in from each corner, as a share of the box's shorter side. */
const NEAR = 0.01
const FAR = 0.12

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/**
 * The shape of the photo inside `box` on a reference, by whether its corners are the panel around
 * it. `rect` whenever the reading is unsure: no flat panel around the box (a full-bleed photo, a
 * textured paper), or a centre that is itself the panel colour. PURE.
 */
export function readPhotoSpotShape(image: Image, box: NormalizedBox): PhotoSpotShape {
  const { data, width: W, height: H, channels: C } = image
  const x0 = Math.round(box.x * W), y0 = Math.round(box.y * H)
  const x1 = Math.round((box.x + box.width) * W), y1 = Math.round((box.y + box.height) * H)
  const bw = x1 - x0, bh = y1 - y0
  if (bw < 40 || bh < 40) return 'rect'
  const at = (x: number, y: number) => (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * C
  // The panel: the median of a ring 4–12 px outside the box, on the sides that are inside the slide.
  const ring: Array<[number, number, number]> = []
  const sides = { top: 0, bottom: 0, left: 0, right: 0 }
  const take = (x: number, y: number, side: keyof typeof sides) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return
    const o = at(x, y)
    ring.push([data[o], data[o + 1], data[o + 2]])
    sides[side] += 1
  }
  for (let d = 4; d <= 12; d += 4) {
    for (let x = x0; x < x1; x += 6) { take(x, y0 - d, 'top'); take(x, y1 + d, 'bottom') }
    for (let y = y0; y < y1; y += 6) { take(x0 - d, y, 'left'); take(x1 + d, y, 'right') }
  }
  // Review — a spot touching the slide's edge (a photo running off the top) is read on one side only:
  // its sky or its fade would read as a shape. Only a spot with panel on all four sides is read.
  if (Object.values(sides).some((n) => n < 6)) return 'rect'
  const panel = [0, 1, 2].map((ch) => median(ring.map((p) => p[ch])))
  const near = (o: number) => Math.max(Math.abs(data[o] - panel[0]), Math.abs(data[o + 1] - panel[1]), Math.abs(data[o + 2] - panel[2])) <= PANEL_TOLERANCE
  // The ring must really be a flat panel: most of it close to its own median.
  if (ring.filter(([r, g, b]) => Math.max(Math.abs(r - panel[0]), Math.abs(g - panel[1]), Math.abs(b - panel[2])) <= PANEL_TOLERANCE).length / ring.length < 0.8) return 'rect'
  /** Is the small patch at (x, y) the panel? Most of a 5x5 patch, so one stray pixel never decides. */
  const patchIsPanel = (x: number, y: number) => {
    let hits = 0, n = 0
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { n++; if (near(at(x + dx, y + dy))) hits++ }
    return hits / n >= 0.7
  }
  // The photo is there: its centre is not the panel.
  if (patchIsPanel(Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2))) return 'rect'
  const side = Math.min(bw, bh)
  const corner = (share: number) => {
    const d = Math.max(3, Math.round(side * share))
    return {
      topLeft: patchIsPanel(x0 + d, y0 + d),
      topRight: patchIsPanel(x1 - 1 - d, y0 + d),
      bottomLeft: patchIsPanel(x0 + d, y1 - 1 - d),
      bottomRight: patchIsPanel(x1 - 1 - d, y1 - 1 - d),
    }
  }
  // Review — a real oval, arch or rounded box touches its box's four sides at their middles: a box drawn
  // loose round a rectangle, a vignette or a fade does not. Any side's middle that is the panel: a rectangle.
  const inset = Math.max(3, Math.round(side * NEAR))
  const midX = Math.round((x0 + x1) / 2), midY = Math.round((y0 + y1) / 2)
  if (patchIsPanel(midX, y0 + inset) || patchIsPanel(midX, y1 - 1 - inset) || patchIsPanel(x0 + inset, midY) || patchIsPanel(x1 - 1 - inset, midY)) return 'rect'
  const far = corner(FAR)
  const close = corner(NEAR)
  const all = (c: typeof far) => c.topLeft && c.topRight && c.bottomLeft && c.bottomRight
  const top = (c: typeof far) => c.topLeft && c.topRight
  const bottom = (c: typeof far) => c.bottomLeft || c.bottomRight
  if (all(far)) return 'ellipse'
  if (top(far) && !bottom(close)) return 'arch'
  if (all(close)) return 'rounded'
  return 'rect'
}

/** The share of its box a shape covers: what a solid window of that shape fills. PURE. */
export function photoSpotShapeFill(shape: PhotoSpotShape | undefined, width: number, height: number): number {
  if (shape === 'ellipse') return Math.PI / 4
  if (shape === 'rounded') return 0.97
  if (shape === 'arch') {
    // The top's two corners outside a half-ellipse of width `width` and height `r`.
    const r = Math.min(width / 2, height)
    return 1 - (r * (1 - Math.PI / 4)) / Math.max(1, height)
  }
  return 1
}

/** The shape as an SVG element filling the box (x, y, w, h in the SVG's pixels). PURE. */
export function photoSpotShapeSvg(shape: PhotoSpotShape | undefined, x: number, y: number, w: number, h: number, fill: string): string {
  if (shape === 'ellipse') return `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" fill="${fill}"/>`
  if (shape === 'rounded') {
    const r = Math.round(Math.min(w, h) * 0.08)
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="${fill}"/>`
  }
  if (shape === 'arch') {
    const r = Math.min(w / 2, h)
    return `<path d="M ${x} ${y + h} L ${x} ${y + r} A ${w / 2} ${r} 0 0 1 ${x + w} ${y + r} L ${x + w} ${y + h} Z" fill="${fill}"/>`
  }
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
}

/** The painter's words for a window of this shape. PURE. */
export function photoSpotShapeWords(shape: PhotoSpotShape | undefined): string {
  if (shape === 'ellipse') return 'an oval (an ellipse that touches all four sides of that box), with a clean hard edge'
  if (shape === 'rounded') return 'a rectangle with softly rounded corners, as STYLE rounds its photograph, with clean hard edges'
  if (shape === 'arch') return 'an arch: straight sides and a straight bottom edge, with a round top, as STYLE cuts its photograph'
  return 'a plain axis-aligned rectangle with hard straight edges and square corners'
}
