import { describe, expect, it } from 'vitest'
import { carouselStyleReferenceIds } from './carousel-style-selection'

describe('carouselStyleReferenceIds', () => {
  it('keeps every ordered carousel slide regardless of AI-reference usability', () => {
    const slides = [
      { id: 'cover', usable: true },
      { id: 'screenshot', usable: false },
      { id: 'quote-card', usable: false },
      { id: 'close', usable: true },
    ]

    expect(carouselStyleReferenceIds(slides)).toEqual([
      'cover',
      'screenshot',
      'quote-card',
      'close',
    ])
  })

  it('honours the route safety limit deterministically', () => {
    const slides = Array.from({ length: 24 }, (_, index) => ({ id: `slide-${index + 1}` }))
    expect(carouselStyleReferenceIds(slides)).toHaveLength(20)
    expect(carouselStyleReferenceIds(slides).at(-1)).toBe('slide-20')
  })
})
