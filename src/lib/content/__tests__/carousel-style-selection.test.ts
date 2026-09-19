/**
 * ENG-705 — a scraped carousel with one slide switched off for AI can still be chosen as a style:
 * the switched-off slide is left out (the selection becomes partial), it is not refused.
 */
import { describe, expect, it } from 'vitest'
import { carouselStyleReferenceIds } from '../carousel-style-selection'

describe('carouselStyleReferenceIds', () => {
  it('keeps order and leaves out a slide switched off for AI', () => {
    expect(carouselStyleReferenceIds([
      { id: 's1', usable: true },
      { id: 's2', usable: false },
      { id: 's3', usable: true },
    ])).toEqual(['s1', 's3'])
  })

  it('treats a slide with no usable flag as on', () => {
    expect(carouselStyleReferenceIds([{ id: 's1' }, { id: 's2' }])).toEqual(['s1', 's2'])
  })

  it('caps the selection at twenty after the filter', () => {
    const slides = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, usable: i !== 0 }))
    const ids = carouselStyleReferenceIds(slides)
    expect(ids).toHaveLength(20)
    expect(ids[0]).toBe('s1')
  })
})
