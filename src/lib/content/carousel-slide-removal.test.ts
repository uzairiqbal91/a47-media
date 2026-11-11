import { describe, expect, it } from 'vitest'

import { copyWithoutSlides, positionAfterRemoval, removalKeptFrom, slideRemovalProblem } from './carousel-slide-change'
import { stockQueriesFor } from './carousel-photo-desk-search'
import { deckCodesAfterRemoval, renumberAfterRemoval } from './change-carousel-slides'

describe('ENG-2040 — removing slides', () => {
  it('the cover stays, and at least two slides are left', () => {
    expect(slideRemovalProblem(8, [4])).toBeNull()
    expect(slideRemovalProblem(8, [1])).toMatch(/cover/)
    expect(slideRemovalProblem(3, [2, 3])).toMatch(/at least 2/)
    expect(slideRemovalProblem(3, [9])).toMatch(/3 slides/)
    expect(slideRemovalProblem(3, [])).toMatch(/Choose/)
  })

  it('the copy without the slide, renumbered, with its slide count', () => {
    const copy = { caption: 'c', copy_meaning: { version: 1, totalSlides: 4 }, slides: [1, 2, 3, 4].map((position) => ({ position, content: { headline: `H${position}` } })) }
    const next = copyWithoutSlides(copy, [2])
    expect(next.caption).toBe('c')
    expect(next.copy_meaning).toEqual({ version: 1, totalSlides: 3 })
    expect((next.slides as Array<{ position: number; content: { headline: string } }>).map((slide) => [slide.position, slide.content.headline]))
      .toEqual([[1, 'H1'], [2, 'H3'], [3, 'H4']])
  })

  it('which old slide each new one keeps, and where a fix lands', () => {
    expect(removalKeptFrom(5, [2, 4])).toEqual([1, 3, 5])
    expect(positionAfterRemoval(5, [2, 4])).toBe(3)
    expect(positionAfterRemoval(4, [2, 4])).toBeNull()
    expect(positionAfterRemoval(1, [2])).toBe(1)
  })
})

describe('ENG-2038 — the Pexels round\'s queries', () => {
  it('the reviewer\'s notes first, then each slide\'s own queries in turn, no repeats', () => {
    const bySlide = new Map([[2, ['island villa', 'dubai coast']], [3, ['sports car', 'island villa']]])
    expect(stockQueriesFor([2, 3], bySlide, new Map([[3, 'Maserati showroom']])))
      .toEqual(['Maserati showroom', 'island villa', 'sports car', 'dubai coast'])
  })
})

describe('ENG-2040 (review) — every per-slide record follows the shorter deck', () => {
  it('lists of positions, slide-keyed objects and number lists are renumbered; a prepared export is dropped', () => {
    const metadata = {
      layout_metrics: [{ position: 2, backgroundUrl: 'b2' }, { position: 3, backgroundUrl: 'b3' }],
      semantic_image_assignments: { version: 1, assignments: [{ position: 1 }, { position: 2 }, { position: 3 }] },
      photo_desk: { windows: { 1: { width: 1 }, 2: { width: 2 }, 3: { width: 3 } }, search_again: { slides: [2, 3] } },
      image_matcher: { gate_results: [{ slidePosition: 2 }, { slidePosition: 3 }] },
      no_photo_artwork: { by: 'unattended', positions: [2, 3] },
      editable_reconstruction: { stale: true },
      canva_prepared: { stale: true },
      timings: { total_ms: 5 },
    }
    expect(renumberAfterRemoval(metadata, [2])).toEqual({
      layout_metrics: [{ position: 2, backgroundUrl: 'b3' }],
      semantic_image_assignments: { version: 1, assignments: [{ position: 1 }, { position: 2 }] },
      photo_desk: { windows: { 1: { width: 1 }, 2: { width: 3 } }, search_again: { slides: [2] } },
      image_matcher: { gate_results: [{ slidePosition: 2 }] },
      no_photo_artwork: { by: 'unattended', positions: [2] },
      timings: { total_ms: 5 },
    })
  })

  it('removing the slide that carried a hold lifts it; a deck-only code stays', () => {
    expect(deckCodesAfterRemoval(['html_fallback', 'deck_only'], [['ok'], ['html_fallback']], [['ok']])).toEqual(['deck_only'])
    expect(deckCodesAfterRemoval(['html_fallback'], [['html_fallback'], ['html_fallback']], [['html_fallback']])).toEqual(['html_fallback'])
  })
})
