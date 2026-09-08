/**
 * ENG-535 — the reel's geometry, checked against the playbook's review checklist (§2.7 items 5, 6,
 * 11) and against one measured rendering artefact.
 *
 * These are the failures nobody sees in a code review and everybody sees on Instagram.
 */
import { describe, expect, it } from 'vitest'
import {
  LOGO_CLEAR_SPACE_RATIO,
  MAX_TOP_BAND_RATIO,
  MIN_LOGO_HEIGHT_PX,
  MIN_TOP_BAND_RATIO,
  REEL_HEIGHT,
  REEL_WIDTH,
  SAFE_MARGIN_RATIO,
  clampTopBandRatio,
  layoutLogo,
  reelBandGeometry,
  reelBandHeight,
  reelSafeArea,
} from '../reel-geometry'

/** Every ratio the band may take, at a fine enough step to catch a parity bug. */
function everyAllowedRatio(): number[] {
  const out: number[] = []
  for (let r = MIN_TOP_BAND_RATIO; r <= MAX_TOP_BAND_RATIO + 1e-9; r += 0.0025) out.push(Number(r.toFixed(4)))
  return out
}

describe('band geometry', () => {
  it('clamps the band into the playbook\'s 62–70% window', () => {
    expect(clampTopBandRatio(0.65)).toBe(0.65)
    expect(clampTopBandRatio(0.4)).toBe(MIN_TOP_BAND_RATIO)
    expect(clampTopBandRatio(0.95)).toBe(MAX_TOP_BAND_RATIO)
    expect(clampTopBandRatio(undefined)).toBeGreaterThanOrEqual(MIN_TOP_BAND_RATIO)
    expect(clampTopBandRatio(Number.NaN)).toBeGreaterThanOrEqual(MIN_TOP_BAND_RATIO)
    expect(clampTopBandRatio(null)).toBeGreaterThanOrEqual(MIN_TOP_BAND_RATIO)
  })

  it('always yields an EVEN band height — the seam artefact, not tidiness', () => {
    // MEASURED with the exact `overlay=...:format=auto` filter over a yuv420p main: an odd band
    // (0.635 → 1219, 0.66 → 1267) puts the boundary mid chroma-subsampling pair and the seam row
    // comes out a 50% blend — row 1218 read 255,212,211 where the still is pure white.
    for (const ratio of everyAllowedRatio()) {
      const band = reelBandHeight(ratio)
      expect(band % 2, `band ${band} for ratio ${ratio} is odd`).toBe(0)
      // The clip band inherits evenness from an even canvas, which the encoder needs too.
      expect((REEL_HEIGHT - band) % 2).toBe(0)
    }
    expect(reelBandHeight(0.635)).toBe(1220)
    expect(reelBandHeight(0.66)).toBe(1268)
    expect(reelBandHeight(0.65)).toBe(1248)
  })

  it('leaves 30–38% of the frame for the clip at every allowed ratio', () => {
    for (const ratio of everyAllowedRatio()) {
      const clipBand = REEL_HEIGHT - reelBandHeight(ratio)
      expect(clipBand).toBeGreaterThanOrEqual(Math.floor(REEL_HEIGHT * 0.30))
      expect(clipBand).toBeLessThanOrEqual(Math.ceil(REEL_HEIGHT * 0.38))
    }
  })

  it('calls a clip portrait only when it is taller than it is wide', () => {
    expect(reelBandGeometry(0.65, 0.5625).portrait).toBe(true)
    expect(reelBandGeometry(0.65, 1).portrait).toBe(false)
    expect(reelBandGeometry(0.65, null).portrait).toBe(false)
    expect(reelBandGeometry(0.65, Number.NaN).portrait).toBe(false)
  })

  it('splits the frame into two bands that add back up', () => {
    const g = reelBandGeometry(0.65, 1.777)
    expect(g.bandHeight + g.clipBandHeight).toBe(REEL_HEIGHT)
  })
})

describe('safe area — checklist item 6', () => {
  it('keeps the outer 8% of each axis clear', () => {
    const safe = reelSafeArea()
    expect(safe.left).toBe(Math.round(REEL_WIDTH * SAFE_MARGIN_RATIO))
    expect(safe.top).toBe(Math.round(REEL_HEIGHT * SAFE_MARGIN_RATIO))
    expect(safe.left + safe.width).toBe(REEL_WIDTH - safe.left)
    expect(safe.top + safe.height).toBe(REEL_HEIGHT - safe.top)
  })
})

describe('logo placement — checklist item 5', () => {
  const safe = reelSafeArea()
  const bandHeight = reelBandHeight(0.65)

  it('sits mid-left on the safe margin, with clear space on all four sides', () => {
    const { box, clearSpace } = layoutLogo(600, 160, bandHeight, safe)
    expect(box.left).toBe(safe.left)
    expect(box.top - clearSpace).toBeGreaterThanOrEqual(safe.top)
    expect(box.top + box.height + clearSpace).toBeLessThanOrEqual(bandHeight)
    expect(box.left).toBeGreaterThanOrEqual(clearSpace)
    expect(clearSpace).toBe(Math.max(Math.round(box.height * LOGO_CLEAR_SPACE_RATIO), 1))
  })

  it('is vertically centred in the band', () => {
    const { box } = layoutLogo(600, 160, bandHeight, safe)
    expect(Math.abs((box.top + box.height / 2) - bandHeight / 2)).toBeLessThanOrEqual(1)
  })

  it('never renders the horizontal lockup below the Brand Book\'s 30px minimum', () => {
    const { box } = layoutLogo(4000, 40, bandHeight, safe)
    expect(box.height).toBeGreaterThanOrEqual(MIN_LOGO_HEIGHT_PX)
  })

  it('keeps a tall mark inside the safe width and a tenth of the frame', () => {
    const { box } = layoutLogo(300, 900, bandHeight, safe)
    expect(box.height).toBeLessThanOrEqual(Math.round(REEL_HEIGHT * 0.10))
    expect(box.left + box.width).toBeLessThanOrEqual(safe.left + safe.width)
  })
})
