import { beforeEach, describe, expect, it, vi } from 'vitest'

const visionMock = vi.fn()
const photoMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...args: unknown[]) => visionMock(...args),
    // The matcher reads the finish reason (ENG-757); the mock answers the same content, `stop`.
    callOpenRouterVisionWithFinishReason: async (...args: unknown[]) => {
      const content = await visionMock(...args)
      return typeof content === 'object' && content !== null && 'content' in (content as object)
        ? content
        : { content, finishReason: 'stop', model: 'stub' }
    },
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
        depicts_identifiable_people: false,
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
      [],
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

  it('applies the subject gate and refuses a candidate showing a different person', async () => {
    visionMock.mockResolvedValue(JSON.stringify({
      candidates: [{
        candidate_index: 0,
        visual_summary: 'A politician at a lectern',
        subjects: ['man at a lectern'],
        entities: ['Rafizi Ramli'],
        depicts_identifiable_people: true,
        text_density: 0.02,
        editorial_photo: true,
        crop_suitability: 0.9,
        slide_scores: [{
          slide_position: 1,
          semantic_relevance: 0.95,
          entity_match: 0.9,
          same_event: true,
          rationale: 'Same story, different minister.',
        }],
      }],
    }))

    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Anthony Loke opens the terminal' }],
      [{ id: 'wrong-person', imageUrl: 'https://cdn/wrong.jpg', sourceUrl: 'https://news/wrong' }],
      [{
        position: 1,
        kind: 'named_person',
        protectedEntities: ['Anthony Loke'],
        storyEntities: ['Anthony Loke'],
        requiresExactEvent: false,
        reasonCodes: [],
      }],
    )

    expect(result.status).toBe('matched')
    // Scored highly and still refused: identity is a gate, not a term in the score.
    expect(result.scores[0].totalScore).toBeGreaterThan(0.58)
    expect(result.assignments).toEqual([])
    expect(result.gateResults[0]).toMatchObject({
      passed: false,
      reasonCodes: ['depicts_different_person_than_named'],
    })
  })

  it('keeps the identity gate on when the model omits the depiction flag', async () => {
    visionMock.mockResolvedValue(JSON.stringify({
      candidates: [{
        candidate_index: 0,
        visual_summary: 'A politician at a lectern',
        subjects: ['man at a lectern'],
        entities: ['Rafizi Ramli'],
        text_density: 0.02,
        editorial_photo: true,
        crop_suitability: 0.9,
        slide_scores: [{
          slide_position: 1,
          semantic_relevance: 0.95,
          entity_match: 0.9,
          same_event: true,
          rationale: 'Same story, different minister.',
        }],
      }],
    }))

    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Anthony Loke opens the terminal' }],
      [{ id: 'wrong-person', imageUrl: 'https://cdn/wrong.jpg', sourceUrl: 'https://news/wrong' }],
      [{
        position: 1,
        kind: 'named_person',
        protectedEntities: ['Anthony Loke'],
        storyEntities: ['Anthony Loke'],
        requiresExactEvent: false,
        reasonCodes: [],
      }],
    )

    expect(result.status).toBe('matched')
    expect(result.analyses[0].depictsIdentifiablePeople).toBe(true)
    expect(result.assignments).toEqual([])
  })

  it('ENG-757: a reply cut at the token cap is named as such, and invalid JSON says where and how the reply began', async () => {
    visionMock.mockResolvedValueOnce({ content: '{"candidates":[{"candidate_index":0,"visual_sum', finishReason: 'length', model: 'stub' })
    const cut = await matchCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
      [],
    )
    expect(cut.status).toBe('vision_unavailable')
    expect(cut.error).toMatch(/token cap \(8192\)/)

    visionMock.mockResolvedValueOnce('Sure! Here is my analysis of the candidates in prose.')
    const prose = await matchCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
      [],
    )
    expect(prose.status).toBe('vision_unavailable')
    expect(prose.error).toMatch(/invalid JSON — .*reply began "Sure! Here is my analysis/)
  })

  it('ENG-757: a bare candidates array (JSON mode, staging 5ff3513e) is accepted as the reply', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify([{
      candidate_index: 0, visual_summary: 'Side profile of Najib Razak', subjects: ['man'], entities: ['Najib Razak'],
      depicts_identifiable_people: true, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
      slide_scores: [],
    }]))
    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Najib pardoned' }],
      [{ id: 'najib', imageUrl: 'https://cdn/najib.jpg', sourceUrl: 'https://news/najib' }],
      [],
    )
    expect(result.error).toBeUndefined()
    expect(result.status).toBe('matched')
    expect(result.analyses).toHaveLength(1)
  })

  it('ENG-757: the call is JSON-mode and tagged so the ledger can see it', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: [] }))
    await matchCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
      [],
    )
    const options = visionMock.mock.calls.at(-1)?.[3] as { tag?: string; responseFormat?: { type: string } }
    expect(options.tag).toBe('carousel.image-matcher')
    expect(options.responseFormat).toEqual({ type: 'json_object' })
  })

  it('names vision failure instead of fabricating semantic scores', async () => {
    visionMock.mockRejectedValue(new Error('provider timeout'))
    const result = await matchCarouselImages(
      [{ position: 1, headline: 'Court ruling' }],
      [{ id: 'court', imageUrl: 'https://cdn/court.jpg', sourceUrl: 'https://news/court' }],
      [],
    )

    expect(result).toMatchObject({
      status: 'vision_unavailable',
      assignments: [],
      error: 'provider timeout',
    })
  })

  it('fails closed when requirements were supplied but this slide is missing from them', async () => {
    visionMock.mockResolvedValue(JSON.stringify({
      candidates: [{
        candidate_index: 0,
        visual_summary: 'A politician at a lectern',
        subjects: ['man at a lectern'],
        entities: ['Anthony Loke'],
        depicts_identifiable_people: true,
        text_density: 0.02,
        editorial_photo: true,
        crop_suitability: 0.9,
        slide_scores: [{
          slide_position: 2,
          semantic_relevance: 0.95,
          entity_match: 0.9,
          same_event: true,
          rationale: 'On topic.',
        }],
      }],
    }))

    const result = await matchCarouselImages(
      [{ position: 2, headline: 'Costs keep outrunning budgets' }],
      [{ id: 'portrait', imageUrl: 'https://cdn/loke.jpg', sourceUrl: 'https://news/loke' }],
      [{
        position: 1,
        kind: 'named_person',
        protectedEntities: ['Anthony Loke'],
        storyEntities: ['Anthony Loke'],
        requiresExactEvent: false,
        reasonCodes: [],
      }],
    )

    expect(result.assignments).toEqual([])
    expect(result.gateResults[0]).toMatchObject({
      passed: false,
      reasonCodes: ['identity_evidence_unavailable'],
    })
  })
})

describe('ENG-763 — a watermarked source photo is refused for every slide', () => {
  const reply = (extra: Record<string, unknown>) => JSON.stringify({
    candidates: [{
      candidate_index: 0,
      visual_summary: 'Najib waving beside guards',
      subjects: ['man waving'],
      entities: [],
      depicts_identifiable_people: false,
      text_density: 0.04,
      editorial_photo: true,
      crop_suitability: 0.9,
      slide_scores: [{ slide_position: 1, semantic_relevance: 0.95, entity_match: 0.2, same_event: true, rationale: 'the scene' }],
      ...extra,
    }],
  })
  const slides = [{ position: 1, headline: 'Pardon hinges on payment', body: 'He remains imprisoned.' }]
  const requirement = { position: 1, kind: 'generic' as const, protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] }

  it('the model\'s flag refuses the photo, with the reason on the gate and the score', async () => {
    visionMock.mockResolvedValue(reply({ watermarked: true, embedded_text: 'South China Morning Post' }))
    const result = await matchCarouselImages(slides, [{ id: 'scmp', imageUrl: 'https://cdn/scmp.jpg', sourceUrl: 'https://www.scmp.com/news/asia/article' }], [requirement as never])
    expect(result.status).toBe('matched')
    expect(result.assignments).toEqual([])
    expect(result.analyses[0]).toMatchObject({ watermarked: true, embeddedText: 'South China Morning Post' })
    expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['source_photo_watermarked'] })
    expect(result.scores[0].reasonCodes).toContain('source_photo_watermarked')
  })

  it('printed text naming the photo\'s own outlet is a watermark even when the flag is false', async () => {
    visionMock.mockResolvedValue(reply({ watermarked: false, embedded_text: 'straitstimes.com' }))
    const result = await matchCarouselImages(slides, [{ id: 'st', imageUrl: 'https://cdn/st.jpg', sourceUrl: 'https://www.straitstimes.com/asia/story' }], [requirement as never])
    expect(result.assignments).toEqual([])
    expect(result.analyses[0].watermarked).toBe(true)
  })

  it('a clean photo, or a reply without the field, is unchanged', async () => {
    visionMock.mockResolvedValue(reply({}))
    const result = await matchCarouselImages(slides, [{ id: 'clean', imageUrl: 'https://cdn/clean.jpg', sourceUrl: 'https://news/clean' }], [requirement as never])
    expect(result.analyses[0]).toMatchObject({ watermarked: false })
    expect(result.analyses[0].unsafe).toBeUndefined()
    expect(result.assignments.map((a) => a.candidateId)).toEqual(['clean'])
  })

  it('ENG-891 — an unsafe frame (injury, gore, a body, nudity) is refused for every slide, like a watermark', async () => {
    visionMock.mockResolvedValue(reply({ unsafe: true }))
    const result = await matchCarouselImages(slides, [{ id: 'crash', imageUrl: 'https://cdn/crash.jpg', sourceUrl: 'https://news/crash' }], [requirement as never])
    expect(result.analyses[0]).toMatchObject({ unsafe: true })
    expect(result.assignments).toEqual([])
    expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['source_photo_unsafe'] })
  })
})

describe('ENG-986 — the matcher reads the place, the contradiction and the people count, and the gate acts on them', () => {
  const slides = [{ position: 1, headline: 'Johar will host the 2026 ceremony in Mumbai', body: 'Organisers expect 5,000 guests.' }]
  const candidate = { id: 'johar', imageUrl: 'https://cdn/johar.jpg', sourceUrl: 'https://news/johar' }
  const generic = { position: 1, kind: 'generic' as const, protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] }
  const reply = (row: Record<string, unknown>, slideScore: Record<string, unknown> = {}) => JSON.stringify({
    candidates: [{
      candidate_index: 0, visual_summary: 'A man at a table by a window with Big Ben outside', subjects: ['meeting'], entities: [],
      depicts_identifiable_people: false, text_density: 0.02, editorial_photo: true, crop_suitability: 0.9,
      slide_scores: [{ slide_position: 1, semantic_relevance: 0.9, entity_match: 0.3, same_event: false, rationale: 'r', ...slideScore }],
      ...row,
    }],
  })

  it('a place mismatch or a contradiction refuses the photo, with its own code on the gate and the score', async () => {
    for (const [field, code] of [['place_mismatch', 'photo_shows_wrong_place'], ['contradicts_slide', 'photo_contradicts_slide']] as const) {
      visionMock.mockResolvedValue(reply({}, { [field]: true }))
      const result = await matchCarouselImages(slides, [candidate], [generic as never])
      expect(result.assignments).toEqual([])
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [code] })
      expect(result.scores[0].reasonCodes).toContain(code)
    }
  })

  it('reads the people count (rounded); a reply without the new fields keeps today\'s behaviour', async () => {
    visionMock.mockResolvedValue(reply({ prominent_people: 2.4 }))
    const counted = await matchCarouselImages(slides, [candidate], [generic as never])
    expect(counted.analyses[0].prominentPeople).toBe(2)
    expect(counted.scores[0]).not.toHaveProperty('placeMismatch')
    expect(counted.assignments.map((a) => a.candidateId)).toEqual(['johar'])

    visionMock.mockResolvedValue(reply({}))
    const legacy = await matchCarouselImages(slides, [candidate], [generic as never])
    expect(legacy.analyses[0]).not.toHaveProperty('prominentPeople')
    expect(legacy.assignments.map((a) => a.candidateId)).toEqual(['johar'])
  })

  it('a null or odd value in the new fields never invalidates the reply (review, round 1)', async () => {
    for (const [row, slideScore] of [
      [{ prominent_people: null }, { place_mismatch: null, contradicts_slide: null }],
      [{ prominent_people: -1 }, { place_mismatch: 'no', contradicts_slide: 0 }],
    ] as const) {
      visionMock.mockResolvedValue(reply(row, slideScore))
      const result = await matchCarouselImages(slides, [candidate], [generic as never])
      expect(result.status).toBe('matched')
      expect(result.analyses[0]).not.toHaveProperty('prominentPeople')
      expect(result.assignments.map((a) => a.candidateId)).toEqual(['johar'])
    }
  })
})
