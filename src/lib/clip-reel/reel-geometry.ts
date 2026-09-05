/**
 * ENG-535 — the "70/30" reel's geometry, and nothing else.
 *
 * Dependency-free ON PURPOSE. The ffmpeg compositor needs the band height and the renderer needs the
 * band height, and if that number lives in the renderer then `compose-seventy-thirty.ts` imports
 * `render-reel-still.ts` and transitively drags `sharp` and `next/og` into every function that only
 * wanted to shell out to ffmpeg. One number, one home, no runtime cost to either side.
 *
 * Everything here is pure and synchronous, so the layout rules of the playbook's T8 spec (§9, §2.6)
 * and its review checklist (§2.7 items 5, 6, 11) are testable without rendering anything.
 */

/** Instagram reel canvas. Fixed — Post for Me and Instagram both want 9:16 at 1080×1920. */
export const REEL_WIDTH = 1080
export const REEL_HEIGHT = 1920

/** The band the playbook allows ("top 62 to 70%"). Anything outside is clamped, not refused. */
export const MIN_TOP_BAND_RATIO = 0.62
export const MAX_TOP_BAND_RATIO = 0.70
export const DEFAULT_TOP_BAND_RATIO = 0.65

/** Review checklist item 6: "Nothing important inside the outer 8% of the frame." Per axis. */
export const SAFE_MARGIN_RATIO = 0.08

/** How hard the still is knocked back so white type reads over it. */
export const DEFAULT_DIM_OPACITY = 0.55

/** Charcoal #242424 — the house near-black. The band ground and the pillarbox. NEVER red. */
export const BRAND_CHARCOAL_HEX = '#242424'

/** Headline copy limits (playbook §2.6: "at most eight words … in two to four lines"). */
export const MAX_HEADLINE_WORDS = 8
export const MIN_HEADLINE_LINES = 2
export const MAX_HEADLINE_LINES = 4

/** Brand Book minimum for the HORIZONTAL lockup: never below 30px on screen. */
export const MIN_LOGO_HEIGHT_PX = 30

/**
 * Clear space, as a fraction of the lockup's rendered height.
 *
 * The Brand Book states the rule in the mark's own units — "1x on all four sides, where 1x is half
 * the height of the 'M' in 'Media'" — which cannot be measured from a workspace-uploaded PNG: we
 * have the lockup's bounding box and nothing about its internal geometry. So the rule is carried as
 * a RATIO OF THE LOCKUP HEIGHT, derived by taking the "Media" cap height at half the horizontal
 * lockup's height, which makes 1x = 0.5 × 0.5 = 0.25 of it. A stated approximation of the book's
 * rule, not a measurement of the mark: if a brand-kit asset ever carries measured cap-height
 * metadata, that measurement should REPLACE this constant rather than sit beside it.
 */
export const LOGO_CLEAR_SPACE_RATIO = 0.25

/**
 * Refuse to upload a composed reel over this size.
 *
 * The `ai_videos` bucket enforces a 50 MB `file_size_limit` server-side, so a larger file fails at
 * the storage API with a vendor error rather than a sentence anyone can act on. 45 MB leaves room
 * under that ceiling; the encoder's own `-maxrate` (see `compose-seventy-thirty.ts`) is what keeps
 * a 30 s high-motion clip from getting near it in the first place.
 */
export const REEL_MAX_OUTPUT_BYTES = 45 * 1024 * 1024

export interface LayoutBox {
  left: number
  top: number
  width: number
  height: number
}

export function clampTopBandRatio(ratio: number | undefined | null): number {
  const value = typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : DEFAULT_TOP_BAND_RATIO
  return Math.min(MAX_TOP_BAND_RATIO, Math.max(MIN_TOP_BAND_RATIO, value))
}

/**
 * The band height in whole pixels — always EVEN, and that is not tidiness.
 *
 * MEASURED with the exact `overlay=0:0:eof_action=repeat:format=auto` filter this pipeline uses over
 * a yuv420p main input: an ODD band height (0.635 → 1219, 0.66 → 1267) puts the seam mid
 * chroma-subsampling pair, and the boundary row comes out a 50% blend of clip and still — row 1218
 * read `255,212,211` where the still is pure white. An even height (1248) is clean. `REEL_HEIGHT` is
 * even, so an even band also leaves an even clip band, which the encoder needs anyway.
 */
export function reelBandHeight(topBandRatio: number | undefined | null): number {
  return Math.round((REEL_HEIGHT * clampTopBandRatio(topBandRatio)) / 2) * 2
}

export interface ReelBandGeometry {
  bandHeight: number
  clipBandHeight: number
  /** True when the SOURCE clip is taller than it is wide, after rotation side-data is applied. */
  portrait: boolean
}

export function reelBandGeometry(
  topBandRatio: number | undefined | null,
  clipAspect: number | null | undefined,
): ReelBandGeometry {
  const bandHeight = reelBandHeight(topBandRatio)
  return {
    bandHeight,
    clipBandHeight: REEL_HEIGHT - bandHeight,
    portrait:
      typeof clipAspect === 'number' && Number.isFinite(clipAspect) && clipAspect > 0 && clipAspect < 1,
  }
}

/** The 8% safe rectangle, per axis. */
export function reelSafeArea(): LayoutBox {
  const insetX = Math.round(REEL_WIDTH * SAFE_MARGIN_RATIO)
  const insetY = Math.round(REEL_HEIGHT * SAFE_MARGIN_RATIO)
  return { left: insetX, top: insetY, width: REEL_WIDTH - insetX * 2, height: REEL_HEIGHT - insetY * 2 }
}

/**
 * Size and place the horizontal lockup: left-aligned on the safe margin, vertically centred in the
 * top band ("mid-left"), never below the Brand Book's 30px minimum, never taller than a tenth of the
 * frame.
 */
export function layoutLogo(
  markWidth: number,
  markHeight: number,
  bandHeight: number,
  safe: LayoutBox,
): { box: LayoutBox; clearSpace: number } {
  const targetWidth = Math.min(Math.round(REEL_WIDTH * 0.24), safe.width)
  const aspect = markWidth / markHeight
  let height = Math.round(targetWidth / aspect)
  const maxHeight = Math.round(REEL_HEIGHT * 0.10)
  if (height > maxHeight) height = maxHeight
  if (height < MIN_LOGO_HEIGHT_PX) height = MIN_LOGO_HEIGHT_PX
  const width = Math.min(Math.round(height * aspect), safe.width)
  const clearSpace = Math.max(Math.round(height * LOGO_CLEAR_SPACE_RATIO), 1)
  const top = Math.max(safe.top + clearSpace, Math.round(bandHeight * 0.5 - height / 2))
  return { box: { left: safe.left, top, width, height }, clearSpace }
}
