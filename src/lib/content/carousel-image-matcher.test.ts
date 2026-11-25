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

  it('goes after any photo of the event, however well the portrait scores', () => {
    const picked = assignCarouselImages([{ position: 1, headline: 'Award' }], candidates, [portrait(1, 'court', 0.95), score(1, 'protest', 0.6)])
    expect(picked.map((entry) => [entry.candidateId, entry.totalScore])).toEqual([['protest', 0.6]])
  })

  it('fills the slide the one event photo was not enough for, with its own score on the record', () => {
    const picked = assignCarouselImages(
      [{ position: 1, headline: 'Award' }, { position: 2, headline: 'Award again' }],
      candidates,
      [portrait(1, 'court', 0.7), score(1, 'protest', 0.9), portrait(2, 'court', 0.7), score(2, 'protest', 0.8)],
    )
    expect(picked.map((entry) => [entry.slidePosition, entry.candidateId, entry.totalScore])).toEqual([[1, 'protest', 0.9], [2, 'court', 0.7]])
  })
})
