import { describe, expect, it } from 'vitest'

import { withoutNestedPhotoSpots } from './carousel-photo-spots'

/** ENG-2239 — a photo spot inside a larger one is never a second window: it can never be painted on its own. */
describe('withoutNestedPhotoSpots', () => {
  it('drops the spot inside Design 8\'s large photo spot (staging, 21 Nov)', () => {
    // Asked in slide pixels as [0,0,1080,845] and [394,375,686,827] on 1080x1350.
    const outer = { box: { x: 0, y: 0, width: 1, height: 845 / 1350 } }
    const inner = { box: { x: 394 / 1080, y: 375 / 1350, width: 292 / 1080, height: 452 / 1350 } }
    expect(withoutNestedPhotoSpots([outer, inner])).toEqual([outer])
    expect(withoutNestedPhotoSpots([inner, outer])).toEqual([outer])
  })

  it('keeps panels side by side, and spots that only partly overlap', () => {
    const left = { box: { x: 0.05, y: 0.4, width: 0.42, height: 0.4 } }
    const right = { box: { x: 0.53, y: 0.4, width: 0.42, height: 0.4 } }
    expect(withoutNestedPhotoSpots([left, right])).toEqual([left, right])
    const overlapping = { box: { x: 0.3, y: 0.5, width: 0.5, height: 0.4 } }
    expect(withoutNestedPhotoSpots([left, overlapping])).toEqual([left, overlapping])
  })

  it('keeps only the first of two identical spots', () => {
    const a = { box: { x: 0, y: 0, width: 1, height: 0.5 } }
    const b = { box: { x: 0, y: 0, width: 1, height: 0.5 } }
    expect(withoutNestedPhotoSpots([a, b])).toEqual([a])
  })
})

describe('photoWindowSizes — sizes the windows the painter keys (ENG-2239 review)', () => {
  it('sizes for the large spot and counts one window when a nested spot is listed first', async () => {
    const { photoWindowSizes } = await import('./carousel-photo-spots')
    const { DEFAULT_CAROUSEL_STYLE_PROFILE } = await import('./carousel-style-profile')
    const outer = { box: { x: 0, y: 0, width: 1, height: 845 / 1350 } }
    const inner = { box: { x: 394 / 1080, y: 375 / 1350, width: 292 / 1080, height: 452 / 1350 } }
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover', layout: { photoSpots: [inner, outer] } }],
    }
    const input = {
      runId: 'r', contentOutputId: 'c', width: 1080, height: 1350, theme: {},
      styleProfile,
      slides: [{ position: 1, kind: 'cover', headline: 'A', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } }],
    }
    const sizes = photoWindowSizes({ input: input as never, styleCount: 1 })
    expect(sizes.get(1)).toEqual({ width: 1080, height: 845, photoSpot: true, spotCount: 1 })
  })
})
