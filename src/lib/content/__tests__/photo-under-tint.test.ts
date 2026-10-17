// @vitest-environment node
/**
 * ENG-1358 (A47 News, 14–15 Oct: 3 carousels rejected for a "disjointed backdrop behind the caption")
 * — a style whose photo runs on UNDER the copy to the slide's foot, darkened by a tint, is a full-bleed
 * spot: the photo goes under the copy (ENG-984), not into a window over the top 64% with the painter's
 * own scene below it.
 */
import { describe, expect, it } from 'vitest'

import { photoUnderTint, readReferencePhotoSpot } from '../carousel-photo-window'
import { withPixelReadPhotoSpots } from '../carousel-photo-window-render'
import type { CarouselStyleProfile } from '../carousel-style-profile'

const W = 270
const H = 338
/** A synthetic reference: a textured photo everywhere; below `tintFrom` it darkens toward the foot (A47 News), or a flat panel follows (a panel style). */
function reference(kind: 'tint' | 'panel' | 'bright'): { data: Buffer; width: number; height: number; channels: number } {
  const data = Buffer.alloc(W * H * 3)
  let seed = 7
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 60) - 30 }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = y / H
      let v = 150 + noise()
      if (kind === 'tint' && t > 0.6) v = v * Math.max(0.1, 1 - (t - 0.6) / 0.4 * 0.9)
      if (kind === 'panel' && t > 0.64) v = 12
      const o = (y * W + x) * 3
      data[o] = data[o + 1] = data[o + 2] = Math.max(0, Math.min(255, Math.round(v)))
    }
  }
  return { data, width: W, height: H, channels: 3 }
}
const spot = { x: 0, y: 0, width: 1, height: 0.636 }

describe('ENG-1358 — a photo that runs on under a dark tint is full-bleed', () => {
  it('the A47 News shape: no panel beyond, the foot far darker → the whole slide, with the tint as a bottom scrim', () => {
    const image = reference('tint')
    const reading = readReferencePhotoSpot(image, spot)
    expect(reading.panel).toBe('none')
    const under = photoUnderTint(image, spot, reading)
    expect(under?.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(under?.scrim.side).toBe('bottom')
    // The tint covers what lay below the analysed spot (as a share of its height, as the composite reads it).
    expect(under?.scrim.extent).toBeCloseTo((1 - 0.636) / 0.636, 2)
    expect(under?.scrim.opacity).toBeGreaterThan(0.5)
    expect(under?.scrim.opacity).toBeLessThanOrEqual(0.9)
    // A short bright spot over a long tint: the band is longer than the spot itself (never capped at it).
    expect(photoUnderTint(image, { x: 0, y: 0, width: 1, height: 0.3 }, { panel: 'none' })?.scrim.extent).toBeCloseTo(0.7 / 0.3, 2)
  })

  it('a photo that fades into a flat panel, a photo that stays bright, or a spot not across the width is left as it was', () => {
    const panel = reference('panel')
    expect(photoUnderTint(panel, spot, readReferencePhotoSpot(panel, spot))).toBeNull()
    const bright = reference('bright')
    expect(photoUnderTint(bright, spot, { panel: 'none' })).toBeNull()
    const tint = reference('tint')
    expect(photoUnderTint(tint, { x: 0.1, y: 0, width: 0.8, height: 0.636 }, { panel: 'none' })).toBeNull()
    // A spot in the middle of the slide touches no edge.
    expect(photoUnderTint(tint, { x: 0, y: 0.2, width: 1, height: 0.5 }, { panel: 'none' })).toBeNull()
  })

  it('the render reads it once: the spot becomes the whole slide, its fade becomes a scrim, the change is recorded', () => {
    const profile = {
      referenceSequence: [{ position: 1, layout: { photoSpots: [{ box: spot, overlayRoles: ['logo'], fade: 'bottom' }] } }],
    } as unknown as CarouselStyleProfile
    const read = withPixelReadPhotoSpots(profile, new Map([[1, reference('tint')]]))
    const got = read.profile.referenceSequence[0].layout!.photoSpots![0]
    expect(got.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(got.fade).toBeUndefined()
    expect(got.scrims).toEqual([expect.objectContaining({ side: 'bottom' })])
    expect(got.pixelReading).toMatchObject({ analysedBox: spot, underTint: true })
    expect(read.changes).toEqual([expect.objectContaining({ position: 1, under_tint: expect.anything() })])
  })
})
