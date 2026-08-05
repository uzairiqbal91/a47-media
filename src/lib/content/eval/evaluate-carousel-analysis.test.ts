import { describe, expect, it } from 'vitest'

import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '../carousel-style-profile'
import {
  boxIou,
  carouselAnalysisGroundTruthSchema,
  evaluateCarouselAnalysis,
  extractDetectedSlideAnalysis,
} from './evaluate-carousel-analysis'

describe('carousel analysis evaluation', () => {
  it('extracts media and text boxes from the detected profile', () => {
    const slides = extractDetectedSlideAnalysis({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
      referenceCount: 1,
    })
    expect(slides).toHaveLength(1)
    expect(slides[0].components.map((component) => component.role)).toContain('media')
    expect(slides[0].components.map((component) => component.role)).toContain('headline')
  })

  it('scores incorrect component geometry independently from rendering', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [{ position: 1, archetypeId: 'cover' }],
      referenceCount: 1,
    }
    const truth = carouselAnalysisGroundTruthSchema.parse({
      version: 1,
      accountId: 'example',
      slides: [{
        position: 1,
        slideType: 'cover',
        components: [{
          role: 'media',
          box: { x: 0, y: 0, width: 1, height: 0.2 },
        }],
      }],
    })
    const verdict = evaluateCarouselAnalysis({ profile, groundTruth: truth })
    expect(verdict.slides[0].failures).toContain('component_box_mismatch')
    expect(verdict.meanBoxIou).toBeLessThan(0.75)
  })

  it('calculates exact overlap as one', () => {
    expect(boxIou(
      { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
      { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
    )).toBeCloseTo(1)
  })
})
