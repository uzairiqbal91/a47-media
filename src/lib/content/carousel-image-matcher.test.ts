import { describe, expect, it } from 'vitest'
import {
  assignCarouselImages,
  calculateImageMatchScore,
  type CarouselImageCandidate,
  type CarouselSlideImageScore,
} from './carousel-image-matcher'

const candidates: CarouselImageCandidate[] = [
  { id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' },
  { id: 'protest', imageUrl: 'https://cdn/protest.jpg', sourceUrl: 'https://news/protest' },
]

const score = (
  slidePosition: number,
  candidateId: string,
  totalScore: number,
): CarouselSlideImageScore => ({
  slidePosition,
  candidateId,
  semanticRelevance: totalScore,
  entityMatch: 0,
  sameEvent: false,
  totalScore,
  rationale: 'fixture',
  reasonCodes: [],
})

describe('calculateImageMatchScore', () => {
  it('rewards exact-event editorial photos and penalizes text-heavy non-photos', () => {
    const strong = calculateImageMatchScore({
      semanticRelevance: 0.9,
      entityMatch: 0.8,
      sameEvent: true,
      editorialPhoto: true,
      cropSuitability: 0.9,
      textDensity: 0,
      isCover: true,
    })
    const weak = calculateImageMatchScore({
      semanticRelevance: 0.6,
      entityMatch: 0.2,
      sameEvent: false,
      editorialPhoto: false,
      cropSuitability: 0.4,
      textDensity: 0.7,
      isCover: false,
    })
    expect(strong).toBeGreaterThan(0.9)
    expect(weak).toBeLessThan(0.2)
  })
})

describe('assignCarouselImages', () => {
  it('finds the strongest global one-to-one assignment rather than greedily reusing an image', () => {
    const assignments = assignCarouselImages(
      [
        { position: 1, headline: 'Court ruling' },
        { position: 2, headline: 'Activists arrested' },
      ],
      candidates,
      [
        score(1, 'court', 0.9),
        score(1, 'protest', 0.8),
        score(2, 'court', 0.89),
        score(2, 'protest', 0.6),
      ],
      0.5,
    )

    expect(assignments.map((item) => [item.slidePosition, item.candidateId])).toEqual([
      [1, 'protest'],
      [2, 'court'],
    ])
  })

  it('leaves below-threshold slides unmatched', () => {
    const assignments = assignCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      candidates,
      [score(1, 'court', 0.4), score(1, 'protest', 0.3)],
      0.58,
    )
    expect(assignments).toEqual([])
  })

  it('ENG-891 — two candidates that are the same photo are used once between them', () => {
    const slides = [{ position: 1, headline: 'Court ruling' }, { position: 2, headline: 'Activists arrested' }]
    const scores = [score(1, 'court', 0.9), score(2, 'protest', 0.89)]
    expect(assignCarouselImages(slides, candidates, scores, 0.5)).toHaveLength(2)
    const sameAs = new Map([['court', 'court'], ['protest', 'court']])
    const assignments = assignCarouselImages(slides, candidates, scores, 0.5, sameAs)
    expect(assignments.map((item) => item.candidateId)).toEqual(['court'])
  })

  it('ENG-983 — copies share one use even when the group\'s first photo is not in this pool', () => {
    const slides = [{ position: 1, headline: 'Court ruling' }, { position: 2, headline: 'Activists arrested' }]
    const scores = [score(1, 'court', 0.9), score(2, 'protest', 0.89)]
    // Both name a group whose first member ('cover') was placed elsewhere and left out of the pool.
    const sameAs = new Map([['court', 'cover'], ['protest', 'cover']])
    expect(assignCarouselImages(slides, candidates, scores, 0.5, sameAs).map((item) => item.candidateId)).toEqual(['court'])
  })
})

describe('ENG-2385 — a portrait standing in for an event photo', () => {
  const portrait = (slidePosition: number, candidateId: string, totalScore: number): CarouselSlideImageScore => ({
    ...score(slidePosition, candidateId, totalScore), reasonCodes: ['named_person_portrait'],
  })
  const pool = ['event', 'event-2', 'face', 'face-2', 'place'].map((id) => ({ id, imageUrl: `https://cdn/${id}.jpg`, sourceUrl: `https://news/${id}` }))
  const deck = [1, 2, 3, 4].map((position) => ({ position, headline: `Slide ${position}` }))
  const placed = (scores: CarouselSlideImageScore[], sameAs?: Map<string, string>) => assignCarouselImages(deck, pool, scores, undefined, sameAs)
    .map((entry) => `${entry.slidePosition}:${entry.candidateId}`)
  const others = [score(2, 'event', 0.8), score(3, 'event', 0.85), score(1, 'event', 0.6), score(3, 'place', 0.6), score(4, 'place', 0.7), score(1, 'event-2', 0.59)]

  it('never moves another photo, however well it scores: every slide without a portrait keeps what it had', () => {
    const before = placed(others)
    const after = placed([...others, portrait(1, 'face', 0.99), portrait(2, 'face', 0.99), portrait(2, 'face-2', 0.98), portrait(3, 'face', 0.99)])
    expect(after.filter((entry) => !entry.includes('face'))).toEqual(before)
    // The review's case: the one event photo stays on slide 2 or 3 as it was, and a portrait only fills what was empty.
    expect(placed([score(2, 'event', 0.8), score(3, 'event', 0.7), portrait(2, 'face', 0.99)])).toEqual(['2:event'])
    expect(placed([score(2, 'event', 0.8), score(3, 'event', 0.7), portrait(2, 'face', 0.99), portrait(3, 'face', 0.6)])).toEqual(['2:event', '3:face'])
  })

  it('gives each empty slide its own portrait, best first, and never a photo or a copy already placed', () => {
    expect(placed([portrait(1, 'face', 0.7), portrait(1, 'face-2', 0.9), portrait(2, 'face-2', 0.95)])).toEqual(['1:face', '2:face-2'])
    expect(placed([score(4, 'face', 0.6), portrait(1, 'face', 0.99)])).toEqual(['4:face'])
    expect(placed([score(4, 'event', 0.6), portrait(1, 'face', 0.99)], new Map([['event', 'event'], ['face', 'event']]))).toEqual(['4:event'])
  })

  it('keeps its own score on the record', () => {
    expect(assignCarouselImages(deck, pool, [portrait(1, 'face', 0.7)])[0].totalScore).toBe(0.7)
  })

  it('ENG-2444 — a portrait its page names is dealt last the same way', () => {
    const page = (slidePosition: number, candidateId: string, totalScore: number): CarouselSlideImageScore => ({
      ...score(slidePosition, candidateId, totalScore), reasonCodes: ['named_person_page_portrait'],
    })
    expect(placed([score(2, 'event', 0.8), score(3, 'event', 0.7), page(2, 'face', 0.99)])).toEqual(['2:event'])
    expect(placed([score(2, 'event', 0.8), score(3, 'event', 0.7), page(2, 'face', 0.99), page(3, 'face', 0.6)])).toEqual(['2:event', '3:face'])
  })
})
