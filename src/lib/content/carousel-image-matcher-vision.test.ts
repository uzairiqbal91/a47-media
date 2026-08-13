import { beforeEach, describe, expect, it, vi } from 'vitest'

const visionMock = vi.fn()
const photoMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...args: unknown[]) => visionMock(...args),
  }
})
vi.mock('@/lib/content/source-photo-validation', () => ({
  fetchUsableSourcePhoto: (...args: unknown[]) => photoMock(...args),
}))

import { matchCarouselImages } from './carousel-image-matcher'

beforeEach(() => {
  visionMock.mockReset()
  photoMock.mockReset()
  photoMock.mockResolvedValue(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#777"/></svg>',
  ))
})

describe('matchCarouselImages vision boundary', () => {
  it('parses structured vision scores and returns a semantic assignment', async () => {
    visionMock.mockResolvedValue(JSON.stringify({
      candidates: [{
        candidate_index: 0,
        visual_summary: 'Exterior of the Kuala Lumpur court complex',
        subjects: ['court building'],
        entities: ['Kuala Lumpur'],
        text_density: 0.02,
        editorial_photo: true,
        crop_suitability: 0.9,
        slide_scores: [{
          slide_position: 1,
          semantic_relevance: 0.95,
          entity_match: 0.85,
          same_event: true,
          rationale: 'The slide concerns the court ruling shown by the courthouse.',
        }],
      }],
    }))

    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Court orders compensation', body: 'A Kuala Lumpur ruling.' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
    )

    expect(result.status).toBe('matched')
    expect(result.assignments).toHaveLength(1)
    expect(result.assignments[0]).toMatchObject({
      slidePosition: 1,
      candidateId: 'court',
      rationale: 'The slide concerns the court ruling shown by the courthouse.',
    })
    expect(result.assignments[0].reasonCodes).toContain('same_event_match')
  })

  it('names vision failure instead of fabricating semantic scores', async () => {
    visionMock.mockRejectedValue(new Error('provider timeout'))
    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
    )

    expect(result).toMatchObject({
      status: 'vision_unavailable',
      assignments: [],
      error: 'provider timeout',
    })
  })
})
