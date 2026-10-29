/**
 * ENG-1783 — where each piece sits on the showcase's curved wall. The homepage hero's move (the
 * visitor stands inside a curved wall, the pieces at the edges turn in towards them) with one
 * difference: pieces keep their own shape, so a wide film takes more of the arc than a reel.
 *
 * Pure, so it can be tested and drawn on the server the same as in the browser.
 */

export interface WallSize {
  /** The band's height: a tall piece is this tall, a wide one may be shorter. */
  bandHeight: number
  /** The widest a single piece may be, so one film never fills the whole screen. */
  maxWidth: number
  gap: number
  radius: number
  /** Pieces further round than this are not drawn. */
  maxAngle: number
}

export interface CardBox {
  width: number
  height: number
  /** Where the card's centre sits along the unrolled wall. */
  along: number
}

export interface CardPlacement {
  x: number
  z: number
  /** The turn towards the visitor, in degrees. */
  rotate: number
  dim: number
  hidden: boolean
  zIndex: number
}

export function wallSize(viewportWidth: number): WallSize {
  const narrow = viewportWidth < 760
  const bandHeight = narrow ? Math.min(440, Math.round(viewportWidth * 1.05)) : Math.round(Math.min(460, Math.max(280, viewportWidth * 0.27)))
  return {
    bandHeight,
    maxWidth: narrow ? Math.round(viewportWidth * 0.82) : Math.round(Math.min(bandHeight * (16 / 9), viewportWidth * 0.46)),
    gap: narrow ? 14 : 22,
    radius: Math.round(bandHeight * (narrow ? 2.1 : 2.5)),
    maxAngle: narrow ? 0.85 : 1.05,
  }
}

/** A reel fills the band; every other shape gets the same area of wall, as a curator hangs a mixed room. */
const REEL = 9 / 16

/**
 * Each card's size from its own shape, and its centre along the unrolled wall. Equal area, so a wide
 * film beside a reel is wider but shorter, never so much bigger that the piece in the middle looks small.
 */
export function cardBoxes(ratios: number[], size: WallSize): CardBox[] {
  let edge = 0
  return ratios.map((ratio, i) => {
    const r = Number.isFinite(ratio) && ratio > 0 ? ratio : REEL
    let height = Math.min(size.bandHeight, size.bandHeight * Math.sqrt(REEL / r))
    let width = height * r
    if (width > size.maxWidth) {
      width = size.maxWidth
      height = width / r
    }
    const along = edge + (i === 0 ? 0 : size.gap) + width / 2
    edge = along + width / 2
    return { width: Math.round(width), height: Math.round(height), along }
  })
}

/** Where the wall is looking, between two cards when `focus` is not a whole number. */
export function focusAlong(boxes: CardBox[], focus: number): number {
  if (boxes.length === 0) return 0
  const f = Math.min(Math.max(focus, 0), boxes.length - 1)
  const lo = Math.floor(f)
  const hi = Math.min(lo + 1, boxes.length - 1)
  return boxes[lo].along + (boxes[hi].along - boxes[lo].along) * (f - lo)
}

export function placeCard(box: CardBox, lookingAt: number, size: WallSize): CardPlacement {
  const offset = box.along - lookingAt
  const angle = offset / size.radius
  const hidden = Math.abs(angle) - box.width / 2 / size.radius > size.maxAngle
  return {
    x: Math.round(size.radius * Math.sin(angle) * 10) / 10,
    // Inside the curve: the further round, the nearer the visitor.
    z: Math.round(size.radius * (1 - Math.cos(angle)) * 0.9 * 10) / 10,
    rotate: Math.round((-angle * 180) / Math.PI * 100) / 100,
    dim: Math.round(Math.max(0.55, 1 - Math.abs(offset) / (size.bandHeight * 4)) * 100) / 100,
    hidden,
    zIndex: 1000 - Math.round(Math.abs(offset) / 10),
  }
}

/** The card nearest where the wall is looking. */
export function nearestCard(boxes: CardBox[], lookingAt: number): number {
  let best = 0
  for (let i = 1; i < boxes.length; i++) {
    if (Math.abs(boxes[i].along - lookingAt) < Math.abs(boxes[best].along - lookingAt)) best = i
  }
  return best
}

/** Turn a drag along the wall (px) into a focus, in cards. */
export function focusAt(boxes: CardBox[], along: number): number {
  if (boxes.length < 2) return 0
  if (along <= boxes[0].along) return 0
  const last = boxes.length - 1
  if (along >= boxes[last].along) return last
  for (let i = 0; i < last; i++) {
    const a = boxes[i].along
    const b = boxes[i + 1].along
    if (along <= b) return i + (along - a) / (b - a)
  }
  return last
}
