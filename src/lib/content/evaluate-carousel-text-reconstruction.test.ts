import { describe, expect, it } from 'vitest'
import {
  decideCarouselTextReconstruction,
  recoverCarouselHeadlineLines,
} from './evaluate-carousel-text-reconstruction'

describe('carousel editable headline reconstruction', () => {
  it('preserves detected source lines when they reconcile to the canonical headline', () => {
    expect(recoverCarouselHeadlineLines({
      canonicalText: 'Pakistani MMA Fighters International Competition',
      components: [
        { text: 'Pakistani MMA Fighters', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.08 } },
        { text: 'International Competition', box: { x: 0.1, y: 0.2, width: 0.8, height: 0.08 } },
      ],
    })).toEqual({ status: 'resolved', lines: ['Pakistani MMA Fighters', 'International Competition'] })
  })

  it('rejects component copy that cannot be reconciled without changing words', () => {
    expect(recoverCarouselHeadlineLines({
      canonicalText: 'Pakistani MMA Fighters',
      components: [
        { text: 'Pakistani Fighters', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.08 } },
      ],
    })).toEqual({ status: 'unresolved', reasonCode: 'headline_line_structure_unresolved' })
  })

  it('does not invent a break when a multi-line scan omits line geometry', () => {
    expect(recoverCarouselHeadlineLines({
      canonicalText: 'Pakistani MMA Fighters',
      components: [{
        text: 'Pakistani MMA Fighters', lineCount: 2,
        box: { x: 0.1, y: 0.1, width: 0.8, height: 0.16 },
      }],
    })).toEqual({ status: 'unresolved', reasonCode: 'headline_line_structure_unresolved' })
  })

  it('selects visible editable text only when every acceptance gate passes', () => {
    expect(decideCarouselTextReconstruction({
      lines: ['Pakistani MMA Fighters'],
      fontMatchScore: 0.81,
      layoutSimilarity: 0.84,
      fontAvailable: true,
      insideSafeArea: true,
    }).mode).toBe('editable_reconstruction')

    expect(decideCarouselTextReconstruction({
      lines: ['Pakistani MMA Fighters'],
      fontMatchScore: 0.81,
      layoutSimilarity: 0.7,
      fontAvailable: true,
      insideSafeArea: true,
    })).toMatchObject({
      mode: 'visual_fallback',
      reasonCodes: ['headline_layout_similarity_low'],
    })
  })

})
