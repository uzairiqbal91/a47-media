import { describe, expect, it } from 'vitest'

import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis, ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, type CarouselStyleProfile } from '@/lib/content/carousel-style-profile'
import {
  attachPhotoSpots,
  carouselSetHasPhotoSpot,
  photoSpotsFromAnalysis,
  photoWindowSizes,
  referencePhotoSpots,
} from '@/lib/content/carousel-photo-spots'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'

/**
 * ENG-891 — photo spots, REPORT §6's rule on the feasibility run's own reference analyses: a
 * `media` component at confidence ≥ 0.75 and ≥ 3.5% of the slide.
 */

type Component = ReferenceSlideAnalysis['components'][number]
const component = (role: Component['role'], box: Component['box'], confidence: number): Component => ({
  role,
  box,
  evidence: { source: 'vision_classification', confidence },
})

function slide(position: number, components: Component[], extra: Partial<ReferenceSlideAnalysis> = {}): ReferenceSlideAnalysis {
  return { version: 1, position, status: 'analysed', slideType: 'image_text_split', components, warnings: [], ...extra }
}

describe('ENG-891 — where a reference shows a photograph', () => {
  it('Design 2 cover: the full-width photo, with the headline it sets over it and its fade', () => {
    const spots = photoSpotsFromAnalysis(slide(1, [
      component('media', { x: 0, y: 0, width: 1, height: 0.698 }, 0.99),
      component('headline', { x: 0.08, y: 0.55, width: 0.84, height: 0.1 }, 0.95),
      component('body', { x: 0.08, y: 0.78, width: 0.84, height: 0.1 }, 0.95),
    ], {
      overlayTreatments: [{ type: 'linear_fade', box: { x: 0, y: 0.45, width: 1, height: 0.25 }, direction: 'top_to_bottom', confidence: 0.9, source: 'vision' }],
    }))
    expect(spots).toEqual([{ box: { x: 0, y: 0, width: 1, height: 0.698 }, overlayRoles: ['headline'], fade: 'bottom' }])
  })

  it('a spot running into the solid body panel is cut at the panel, as mediaBox is (review, 1 Oct)', () => {
    const analysed = slide(1, [component('media', { x: 0, y: 0, width: 1, height: 1 }, 0.95)])
    const panel = { type: 'solid_panel', box: { x: 0, y: 0.62, width: 1, height: 0.38 } }
    expect(photoSpotsFromAnalysis(analysed, panel).map((spot) => spot.box)).toEqual([{ x: 0, y: 0, width: 1, height: 0.62 }])
    // Not a solid panel (a fade), or no panel: the spot stands.
    expect(photoSpotsFromAnalysis(analysed, { type: 'linear_fade', box: panel.box }).map((spot) => spot.box.height)).toEqual([1])
    // A stored profile gets its spots cut at the layout's reconciled panel too.
    const profile: CarouselStyleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceAnalysis: { version: 1, slides: [analysed] } as unknown as ReferenceCarouselAnalysis,
      referenceSequence: [{
        position: 1,
        archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
        slideClass: 'cover',
        layout: { backgroundTreatment: { ...panel, confidence: 0.9, source: 'reconciled' }, source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] },
      }],
    } as unknown as CarouselStyleProfile
    expect(attachPhotoSpots(profile).referenceSequence[0].layout?.photoSpots?.map((spot) => spot.box.height)).toEqual([0.62])
  })

  it('Design 9 slide 4: the 1.8% sliver is not a spot; the bottom photo is', () => {
    const spots = photoSpotsFromAnalysis(slide(4, [
      component('media', { x: 0.72, y: 0.09, width: 0.25, height: 0.072 }, 0.99),
      component('media', { x: 0.03, y: 0.58, width: 0.94, height: 0.395 }, 0.99),
    ]))
    expect(spots.map((spot) => spot.box.y)).toEqual([0.58])
  })

  it('Aurum 9 Sep cover: the pie chart (figure) is not a photo spot, the photo is; Design 13 line art has none', () => {
    const aurum = photoSpotsFromAnalysis(slide(1, [
      component('figure', { x: 0.5, y: 0.1, width: 0.5, height: 0.6 }, 0.95),
      component('media', { x: 0, y: 0.47, width: 0.53, height: 0.53 }, 0.93),
    ]))
    expect(aurum.map((spot) => spot.box.x)).toEqual([0])
    expect(photoSpotsFromAnalysis(slide(1, [component('figure', { x: 0.08, y: 0.5, width: 0.84, height: 0.47 }, 0.97)]))).toEqual([])
    // Below the confidence bar: not a spot.
    expect(photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0, width: 1, height: 0.5 }, 0.7)]))).toEqual([])
  })

  it('is written when a set is compiled, and read back from a stored profile\'s analysis without a re-scan', () => {
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'set',
      analysedAt: '2026-09-29T00:00:00.000Z',
      slides: [
        slide(1, [component('media', { x: 0, y: 0, width: 1, height: 0.7 }, 0.98), component('headline', { x: 0.1, y: 0.75, width: 0.8, height: 0.1 }, 0.95)], { slideClass: 'cover' }),
        slide(2, [component('headline', { x: 0.1, y: 0.3, width: 0.8, height: 0.2 }, 0.95)], { slideClass: 'content', slideType: 'text_only' }),
      ],
    }
    const profile: CarouselStyleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].id, slideClass: 'content' },
      ],
    }
    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    expect(referencePhotoSpots(compiled, 1).map((spot) => spot.box.height)).toEqual([0.7])
    expect(compiled.referenceSequence[1].layout?.photoSpots).toEqual([])
    expect(carouselSetHasPhotoSpot(compiled)).toBe(true)

    // A profile compiled before photo spots existed: same answer from the stored analysis.
    const stored: CarouselStyleProfile = {
      ...compiled,
      referenceSequence: compiled.referenceSequence.map((entry) => (entry.layout ? { ...entry, layout: { ...entry.layout, photoSpots: undefined } } : entry)),
    }
    const backfilled = attachPhotoSpots(stored)
    expect(referencePhotoSpots(backfilled, 1)).toEqual(referencePhotoSpots(compiled, 1))
    expect(attachPhotoSpots(backfilled)).toBe(backfilled)
    // A text-card set has no photo spot anywhere.
    expect(carouselSetHasPhotoSpot({ ...compiled, referenceSequence: compiled.referenceSequence.slice(1) })).toBe(false)
  })

  it('sizes each slide\'s window from the reference the raw painter routes it to', () => {
    const analysis: ReferenceCarouselAnalysis = {
      version: 1,
      accountId: 'set',
      analysedAt: '2026-09-29T00:00:00.000Z',
      slides: [slide(1, [component('media', { x: 0, y: 0, width: 1, height: 0.7 }, 0.98), component('headline', { x: 0.1, y: 0.75, width: 0.8, height: 0.1 }, 0.95)])],
    }
    const profile = compileCarouselReferenceLayouts({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
    }, analysis)
    const input = {
      runId: 'r', contentOutputId: 'c', width: 1080, height: 1350,
      theme: {} as CarouselRenderInput['theme'],
      styleProfile: profile,
      slides: [
        { position: 1, kind: 'cover', headline: 'A', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } },
        { position: 2, kind: 'news', headline: 'B', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } },
      ],
    } as CarouselRenderInput
    const sizes = photoWindowSizes({ input, styleCount: 1 })
    expect(sizes.get(1)).toEqual({ width: 1080, height: 945, photoSpot: true })
    expect(sizes.get(2)).toEqual({ width: 1080, height: 945, photoSpot: true })
  })
})
