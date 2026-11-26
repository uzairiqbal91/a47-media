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
  withPaintedPictureBoxes,
} from '@/lib/content/carousel-photo-spots'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import { photoSpotFades } from '@/lib/content/carousel-photo-window-render'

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

  it('staging 29 Sep, Design 3 — the fade is read from where the gradient sits, and from the gradient component the analysis dropped against its panel', () => {
    const panel = { type: 'solid_panel', box: { x: 0, y: 0.585, width: 1, height: 0.415 } }
    // Slide 4 as stored: a gradient COMPONENT from 0.55 to the foot, no overlay treatment (the analysis
    // dropped it: its box matched the pixel-measured panel). The photo got no fade: a hard edge.
    const slide4 = slide(4, [
      component('media', { x: 0, y: 0, width: 1, height: 0.585 }, 0.98),
      component('gradient', { x: 0, y: 0.55, width: 1, height: 0.45 }, 0.95),
      component('headline', { x: 0.177, y: 0.635, width: 0.646, height: 0.041 }, 0.98),
    ], { overlayTreatments: [], backgroundTreatment: { type: 'solid_panel', box: panel.box, color: '#030201', opacity: 1, confidence: 0.86, source: 'pixel_measurement' } })
    expect(photoSpotsFromAnalysis(slide4, panel)).toEqual([{ box: { x: 0, y: 0, width: 1, height: 0.585 }, overlayRoles: [], fade: 'bottom' }])
    // Slides 5 and 7: the vision labelled the lower-half gradient `bottom_to_top`, which read as a fade
    // at the TOP of a photo that starts at the slide's top edge. Where it sits says bottom.
    const slide5 = slide(5, [
      component('media', { x: 0, y: 0, width: 1, height: 0.582 }, 0.98),
      { ...component('gradient', { x: 0, y: 0.45, width: 1, height: 0.55 }, 0.95), gradientDirection: 'bottom_to_top' },
    ], { overlayTreatments: [{ type: 'linear_fade', box: { x: 0, y: 0.45, width: 1, height: 0.55 }, direction: 'bottom_to_top', confidence: 0.95, source: 'vision' }] })
    expect(photoSpotsFromAnalysis(slide5).map((spot) => spot.fade)).toEqual(['bottom'])
    // A band that ends inside the spot from its top edge fades the top; a spot on the slide's foot
    // with a gradient over it all fades into what is above it.
    expect(photoSpotsFromAnalysis(slide(1, [
      component('media', { x: 0, y: 0.4, width: 1, height: 0.6 }, 0.98),
      component('gradient', { x: 0, y: 0.3, width: 1, height: 0.25 }, 0.95),
    ])).map((spot) => spot.fade)).toEqual(['top'])
    expect(photoSpotsFromAnalysis(slide(1, [
      component('media', { x: 0, y: 0.4, width: 1, height: 0.6 }, 0.98),
      component('gradient', { x: 0, y: 0, width: 1, height: 1 }, 0.95),
    ])).map((spot) => spot.fade)).toEqual(['top'])
    // A gradient elsewhere on the slide is no fade of this photo.
    expect(photoSpotsFromAnalysis(slide(1, [
      component('media', { x: 0, y: 0, width: 1, height: 0.5 }, 0.98),
      component('gradient', { x: 0, y: 0.7, width: 1, height: 0.3 }, 0.95),
    ])).map((spot) => spot.fade)).toEqual([undefined])
  })

  it('review round 1 — never a fade toward the slide\'s own edge, and the gradient that meets the panel beats a masthead scrim listed first', () => {
    const media = component('media', { x: 0, y: 0, width: 1, height: 0.7 }, 0.98)
    const scrim = { type: 'linear_fade' as const, box: { x: 0, y: 0, width: 1, height: 0.15 }, direction: 'top_to_bottom' as const, confidence: 0.9, source: 'vision' as const }
    const fade = { type: 'linear_fade' as const, box: { x: 0, y: 0.5, width: 1, height: 0.5 }, direction: 'bottom_to_top' as const, confidence: 0.9, source: 'vision' as const }
    // The scrim first: it used to win ('top' — a fade into nothing above a photo at the slide's top).
    expect(photoSpotsFromAnalysis(slide(1, [media], { overlayTreatments: [scrim, fade] })).map((spot) => spot.fade)).toEqual(['bottom'])
    // A scrim alone never fades a top-edge photo at its top.
    expect(photoSpotsFromAnalysis(slide(1, [media], { overlayTreatments: [scrim] })).map((spot) => spot.fade)).toEqual([undefined])
    // Nor a photo at the foot at its bottom.
    expect(photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0.4, width: 1, height: 0.6 }, 0.98)], {
      overlayTreatments: [{ ...fade, box: { x: 0, y: 0.85, width: 1, height: 0.15 } }],
    })).map((spot) => spot.fade)).toEqual([undefined])
    // A spot meeting panels on both sides, two gradients: the one covering more of its edge's band wins,
    // whichever is listed first.
    const middle = component('media', { x: 0, y: 0.2, width: 1, height: 0.5 }, 0.98)
    const thinTop = { ...scrim, box: { x: 0, y: 0.15, width: 1, height: 0.1 } }
    const deepBottom = { ...fade, box: { x: 0, y: 0.5, width: 1, height: 0.3 } }
    expect(photoSpotsFromAnalysis(slide(1, [middle], { overlayTreatments: [thinTop, deepBottom] })).map((spot) => spot.fade)).toEqual(['bottom'])
    expect(photoSpotsFromAnalysis(slide(1, [middle], { overlayTreatments: [{ ...thinTop, box: { x: 0, y: 0.1, width: 1, height: 0.25 } }, { ...deepBottom, box: { x: 0, y: 0.66, width: 1, height: 0.2 } }] })).map((spot) => spot.fade)).toEqual(['top'])
  })

  it('review round 2 — a SCRIM over the photo toward the slide\'s edge is kept apart from a fade into a panel, and drawn', () => {
    const scrimOverFoot = { type: 'linear_fade' as const, box: { x: 0, y: 0.6, width: 1, height: 0.4 }, direction: 'top_to_bottom' as const, color: '#000000', opacity: 0.8, confidence: 0.9, source: 'vision' as const }
    // A full-bleed photo from 0.30 to the foot, the headline set over a dark gradient 0.6–1.0.
    const [foot] = photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0.3, width: 1, height: 0.7 }, 0.98)], { overlayTreatments: [scrimOverFoot] }))
    expect(foot.fade).toBeUndefined()
    expect(foot.scrims).toEqual([{ side: 'bottom', extent: 0.571, opacity: 0.8, color: '#000000' }])
    // Design 3's fade into its panel still reads as the fade, with no scrim.
    const panelFade = { ...scrimOverFoot, box: { x: 0, y: 0.52, width: 1, height: 0.48 }, opacity: 0.95 }
    const [design3] = photoSpotsFromAnalysis(slide(2, [component('media', { x: 0, y: 0, width: 1, height: 0.65 }, 0.98)], { overlayTreatments: [panelFade] }))
    expect(design3).toMatchObject({ fade: 'bottom' })
    expect(design3.scrims).toBeUndefined()
    // A masthead scrim at a top-edge photo's top is a scrim; the fade into the panel below stays the fade.
    const masthead = { ...scrimOverFoot, box: { x: 0, y: 0, width: 1, height: 0.15 }, opacity: 0.5 }
    const [both] = photoSpotsFromAnalysis(slide(3, [component('media', { x: 0, y: 0, width: 1, height: 0.7 }, 0.98)], { overlayTreatments: [masthead, panelFade] }))
    expect(both).toMatchObject({ fade: 'bottom', scrims: [{ side: 'top', extent: 0.214, opacity: 0.5 }] })
    // The compositor gets it (and the old "gradient role → bottom fade" is not drawn on top of it).
    expect(photoSpotFades({ ...foot, overlayRoles: ['gradient'] })).toEqual([])
  })

  it('review round 3 — a full-bleed photo with a masthead scrim at its top AND a headline scrim at its foot keeps both', () => {
    const masthead = { type: 'linear_fade' as const, box: { x: 0, y: 0, width: 1, height: 0.2 }, direction: 'bottom_to_top' as const, color: '#000000', opacity: 0.5, confidence: 0.9, source: 'vision' as const }
    const headline = { type: 'linear_fade' as const, box: { x: 0, y: 0.6, width: 1, height: 0.4 }, direction: 'top_to_bottom' as const, color: '#000000', opacity: 0.85, confidence: 0.9, source: 'vision' as const }
    const [spot] = photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0, width: 1, height: 1 }, 0.98)], { overlayTreatments: [masthead, headline] }))
    expect(spot.fade).toBeUndefined()
    expect(spot.scrims).toEqual([
      { side: 'top', extent: 0.2, opacity: 0.5, color: '#000000' },
      { side: 'bottom', extent: 0.4, opacity: 0.85, color: '#000000' },
    ])
  })

  it('review round 2 — a gradient stopping a little short of the edge is still that edge\'s fade (0.40–0.58 in a 0.1–0.6 spot)', () => {
    const short = { type: 'linear_fade' as const, box: { x: 0, y: 0.4, width: 1, height: 0.18 }, direction: 'top_to_bottom' as const, confidence: 0.9, source: 'vision' as const }
    expect(photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0.1, width: 1, height: 0.5 }, 0.98)], { overlayTreatments: [short] })).map((spot) => spot.fade)).toEqual(['bottom'])
  })

  it('review round 2 — one edge threshold: a spot ending at 0.988 touches the foot, so a gradient there is a scrim, never a fade', () => {
    const atFoot = { type: 'linear_fade' as const, box: { x: 0, y: 0.8, width: 1, height: 0.188 }, direction: 'top_to_bottom' as const, opacity: 0.7, confidence: 0.9, source: 'vision' as const }
    const [spot] = photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0.2, width: 1, height: 0.788 }, 0.98)], { overlayTreatments: [atFoot] }))
    expect(spot.fade).toBeUndefined()
    expect(spot.scrims).toMatchObject([{ side: 'bottom' }])
    // Ending at 0.98 it meets a panel below: the same gradient is a fade into it.
    const [inner] = photoSpotsFromAnalysis(slide(1, [component('media', { x: 0, y: 0.2, width: 1, height: 0.78 }, 0.98)], { overlayTreatments: [{ ...atFoot, box: { x: 0, y: 0.8, width: 1, height: 0.18 } }] }))
    expect(inner.fade).toBe('bottom')
  })

  it('a stored profile\'s spots are read again under the current reading, and a profile that already reads so is returned as it is', () => {
    const analysed = slide(4, [
      component('media', { x: 0, y: 0, width: 1, height: 0.585 }, 0.98),
      component('gradient', { x: 0, y: 0.55, width: 1, height: 0.45 }, 0.95),
    ])
    const profile: CarouselStyleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceAnalysis: { version: 1, slides: [analysed] } as unknown as ReferenceCarouselAnalysis,
      referenceSequence: [{
        position: 4,
        archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
        slideClass: 'content',
        // Compiled before the fade was read from gradient components: no fade.
        layout: { photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 0.585 }, overlayRoles: [] }], source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] },
      }],
    } as unknown as CarouselStyleProfile
    const reread = attachPhotoSpots(profile)
    expect(referencePhotoSpots(reread, 4)).toEqual([{ box: { x: 0, y: 0, width: 1, height: 0.585 }, overlayRoles: [], fade: 'bottom' }])
    expect(attachPhotoSpots(reread)).toBe(reread)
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
      runId: 'r', contentOutputId: 'c', width: 1080, height: 1440,
      theme: {} as CarouselRenderInput['theme'],
      styleProfile: profile,
      slides: [
        { position: 1, kind: 'cover', headline: 'A', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } },
        { position: 2, kind: 'news', headline: 'B', asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' } },
      ],
    } as CarouselRenderInput
    const sizes = photoWindowSizes({ input, styleCount: 1 })
    expect(sizes.get(1)).toEqual({ width: 1080, height: 1008, photoSpot: true, spotCount: 1 })
    expect(sizes.get(2)).toEqual({ width: 1080, height: 1008, photoSpot: true, spotCount: 1 })
  })
})

describe('ENG-2412 — on a set we painted, a large flat block is the picture box', () => {
  // Everflask's "Overpass" (production, 26 Nov): its content slide's picture area read as decoration.
  const block = { x: 0.102, y: 0.225, width: 0.795, height: 0.693 }
  const solid = (role: Component['role'], box: Component['box'], confidence = 0.99): Component => ({ ...component(role, box, confidence), fillMode: 'solid' })
  const overpass = (slides: ReferenceSlideAnalysis[]): CarouselStyleProfile => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceAnalysis: { version: 1, slides } as unknown as ReferenceCarouselAnalysis,
    referenceSequence: slides.map((analysed) => ({
      position: analysed.position,
      archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id,
      slideClass: 'content',
      layout: { photoSpots: [], source: 'reconciled_component_analysis', confidence: 0.9, warnings: [] },
    })),
  }) as unknown as CarouselStyleProfile
  const content = (position: number) => slide(position, [
    solid('background_panel', { x: 0.033, y: 0, width: 0.934, height: 1 }),
    component('headline', { x: 0.1, y: 0.08, width: 0.72, height: 0.11 }, 0.95),
    solid('decoration', block),
  ])

  it('gives the painted slide its picture box and photo spot, so it is a picture slide', () => {
    const profile = withPaintedPictureBoxes(overpass([content(2)]), new Set([2]))
    const entry = profile.referenceSequence[0]
    expect(entry.layout!.mediaBox).toEqual(block)
    expect(referencePhotoSpots(profile, 2).map((spot) => spot.box)).toEqual([block])
    expect(profile.referenceAnalysis!.slides[0].components.find((c) => c.box === block || c.box.width === block.width)!.role).toBe('media')
    // A later re-read of the spots keeps them: they now come from the analysis itself.
    expect(referencePhotoSpots(attachPhotoSpots(profile), 2).map((spot) => spot.box)).toEqual([block])
  })

  it('leaves alone a set we did not paint, a small or outlined block, and a slide that already has a picture', () => {
    const plain = overpass([content(2)])
    expect(withPaintedPictureBoxes(plain, new Set())).toBe(plain)
    expect(withPaintedPictureBoxes(plain, new Set([3]))).toBe(plain)
    const small = overpass([slide(2, [solid('decoration', { x: 0.1, y: 0.8, width: 0.3, height: 0.1 })])])
    expect(withPaintedPictureBoxes(small, new Set([2]))).toBe(small)
    const outlined = overpass([slide(2, [{ ...component('decoration', block, 0.99), fillMode: 'outline' }])])
    expect(withPaintedPictureBoxes(outlined, new Set([2]))).toBe(outlined)
    const pictured = overpass([slide(2, [component('media', { x: 0.1, y: 0.1, width: 0.8, height: 0.4 }, 0.98), solid('decoration', block)])])
    expect(withPaintedPictureBoxes(pictured, new Set([2]))).toBe(pictured)
  })

  it('a card behind the copy (a quote or a call to action on a block) is never a picture box', () => {
    const card = overpass([slide(5, [solid('decoration', block), component('headline', { x: 0.2, y: 0.4, width: 0.6, height: 0.15 }, 0.95)])])
    expect(withPaintedPictureBoxes(card, new Set([5]))).toBe(card)
  })

  it('a slide whose picture box came from a figure keeps it, and its photo spots are read again for the block', () => {
    const figure = { x: 0.1, y: 0.05, width: 0.3, height: 0.15 }
    const profile = overpass([slide(2, [component('figure', figure, 0.95), solid('decoration', block)])])
    profile.referenceSequence[0].layout!.mediaBox = figure
    const entry = withPaintedPictureBoxes(profile, new Set([2])).referenceSequence[0]
    expect(entry.layout!.mediaBox).toEqual(figure)
    expect(entry.layout!.photoSpots!.map((spot) => spot.box)).toEqual([block])
  })
})
