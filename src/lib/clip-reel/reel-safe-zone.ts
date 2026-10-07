/**
 * ENG-1037 — Instagram's Reels safe zone, in one place.
 *
 * Meta's Ads Guide for Instagram Reels (read 5 Oct 2026, ENG-1029): "leave at least 14% of the top,
 * 35% of the bottom, and 6% on each side of your asset free from text, logos, or other important
 * creative elements." On a 1080×1920 reel Instagram lays the username over the top strip, the
 * caption and audio strip over the bottom one, and the like / comment / share buttons down the right.
 *
 * Our headline, our logo and a centred clip all go inside {@link REEL_SAFE_RECT}. Only background —
 * brand colour, or a full-screen portrait clip, which is how every reel looks — may sit in the strips.
 *
 * The cover crops matter too: a reel's cover shows in the feed (4:5) and on the profile grid (3:4),
 * and Meta's API docs crop a reel shared to feed to "the middle most 1:1 square". A headline inside
 * {@link REEL_COVER_HEADLINE_RECT} survives all of them.
 *
 * Plain data and pure functions: no ffmpeg, no sharp. The compositor imports this; so do the tests
 * that pin the numbers.
 */

export interface ReelBox {
  x: number
  y: number
  width: number
  height: number
}

export const REEL_FRAME = { width: 1080, height: 1920 } as const

/** x 65–1015, y 269–1248. 14% top, 35% bottom, 6% each side (ENG-1029). */
export const REEL_SAFE_RECT: ReelBox = { x: 65, y: 269, width: 950, height: 979 }

/** Centre crops of the cover frame (ENG-1029). */
export const REEL_FEED_COVER_CROP: ReelBox = { x: 0, y: 285, width: 1080, height: 1350 }
export const REEL_GRID_COVER_CROP: ReelBox = { x: 0, y: 240, width: 1080, height: 1440 }

/** Inside the safe rect AND every cover crop, including Meta's 1:1 feed cover (y 420–1500). */
export const REEL_COVER_HEADLINE_RECT: ReelBox = { x: 65, y: 420, width: 950, height: 828 }

export const boxRight = (box: ReelBox): number => box.x + box.width
export const boxBottom = (box: ReelBox): number => box.y + box.height

/** True when `inner` lies wholly inside `outer` (edges may touch). */
export function boxInside(inner: ReelBox, outer: ReelBox): boolean {
  return inner.x >= outer.x
    && inner.y >= outer.y
    && boxRight(inner) <= boxRight(outer)
    && boxBottom(inner) <= boxBottom(outer)
}

/** True when the two boxes share any area (touching edges do not count). */
export function boxesOverlap(a: ReelBox, b: ReelBox): boolean {
  return a.x < boxRight(b) && b.x < boxRight(a) && a.y < boxBottom(b) && b.y < boxBottom(a)
}

/** Vertical overlap of a box with a horizontal band `[top, bottom)`, in pixels. */
export function verticalOverlap(box: ReelBox, band: { top: number; bottom: number }): number {
  return Math.max(0, Math.min(boxBottom(box), band.bottom) - Math.max(box.y, band.top))
}
