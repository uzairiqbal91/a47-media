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

import { assignCarouselImages, assignmentsShown, extendCarouselImageMatch, matchCarouselImages, provenanceForMatcher, objectTextOf, settlePagePortraits } from './carousel-image-matcher'
import { deriveCarouselSubjectRequirements, NAME_ONLY_ON_OBJECT_IN_FRAME } from './carousel-subject-requirement'
import { WHO_REFUSAL_CODES } from './carousel-photo-desk'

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

  describe('ENG-2471 — a name printed on an object in the photo is not a person in it', () => {
    // Staging, 28 Nov: The Week's photo of Rupa Biswas Sen holding her 1982 record "RUPA — Disco Jazz" was refused as "a
    // different person": the matcher read "RUPA" off the album cover as a name.
    // The real reel page and the requirement the reel derives for it (no classifier): "Rupa" alone is no identity name, but
    // the album title "Disco Jazz" read as one, and was taken for another person.
    const rupaSlide = [{ position: 1, headline: 'Aaj Shanibar Joins GTA VI Radio', body: 'The 1982 Bengali-Hindi track appears on Worldwide FM in GTA VI. Its inclusion has renewed attention to Rupa Biswas Sen’s recording.' }]
    const rupaRequirement = deriveCarouselSubjectRequirements({
      articleTitle: rupaSlide[0].headline,
      articleSummary: rupaSlide[0].body,
      slides: rupaSlide,
      verifiedSources: [{ title: 'A song’s 44-year wait: How Rupa Biswas went from a Salt Lake loft to GTA 6' }],
    })
    const reply = (row: Record<string, unknown>) => JSON.stringify({
      candidates: [{
        candidate_index: 0,
        visual_summary: 'An elderly woman holding a record sleeve titled RUPA DISCO JAZZ',
        subjects: ['woman holding a record'],
        depicts_identifiable_people: true,
        prominent_people: 1,
        text_density: 0.05,
        editorial_photo: true,
        crop_suitability: 0.8,
        slide_scores: [{ slide_position: 1, semantic_relevance: 0.85, entity_match: 0.8, same_event: false, rationale: 'The singer with her album.' }],
        ...row,
      }],
    })
    const run = () => matchCarouselImages(rupaSlide, [{ id: 'theweek', imageUrl: 'https://cdn/rupa.jpg', sourceUrl: 'https://www.theweek.in/rupa' }], rupaRequirement)

    it('asks the matcher which names it read only off an object', async () => {
      visionMock.mockResolvedValue(reply({ entities: [] }))
      await run()
      const [system, , user] = visionMock.mock.calls[0] as [string, unknown, string]
      expect(system).toContain('- object_text:')
      expect(system).toContain('Copy\n  each exactly as you wrote it in entities')
      expect(system).toMatch(/album, record or book cover, a poster/)
      expect(user).toContain('"object_text":[]')
    })

    it('never refuses the photo as a different person for the word on the album cover', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Rupa', 'Disco Jazz'], object_text: ['RUPA', 'DISCO JAZZ'] }))
      const result = await run()
      expect(rupaRequirement[0].kind).toBe('named_person')
      expect(result.analyses[0]).toMatchObject({ entities: ['Rupa', 'Disco Jazz'], objectText: ['Rupa', 'Disco Jazz'] })
      expect(result.gateResults[0].reasonCodes).not.toContain('depicts_different_person_than_named')
      // Nothing read off the frame names her either: still no photo of her, under its own code.
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
    })

    it('reads the cover lettering written as one string the same way', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Rupa', 'Disco Jazz'], object_text: ['RUPA — DISCO JAZZ'] }))
      const result = await run()
      expect(result.analyses[0].objectText).toEqual(['Rupa', 'Disco Jazz'])
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
    })

    it('still refuses, and bars, a face whose name also stands in a banner behind it (review)', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Asha Bhosle'], object_text: ['ASHA BHOSLE LIVE IN CONCERT'] }))
      const result = await run()
      expect(result.gateResults[0].passed).toBe(false)
      expect(WHO_REFUSAL_CODES.has(result.gateResults[0].reasonCodes[0])).toBe(true)
      expect(result.assignments).toEqual([])
    })

    it('was refused as a different person before (the same reading with no object_text)', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Rupa', 'Disco Jazz'] }))
      const result = await run()
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
    })

    it('still places her when the matcher recognises her face as well', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Rupa Biswas Sen', 'RUPA', 'DISCO JAZZ'], object_text: ['RUPA', 'DISCO JAZZ'] }))
      const result = await run()
      expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: ['named_entity_confirmed'] })
      expect(result.assignments).toHaveLength(1)
    })

    it('still refuses a face it recognises as someone else, holding a record', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Asha Bhosle', 'Disco Jazz'], object_text: ['Disco Jazz'] }))
      const result = await run()
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
      expect(result.assignments).toEqual([])
    })

    it('never places someone whose own name is on the record they hold (review: a face and a cover, one name)', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Asha Bhosle'], object_text: ['ASHA BHOSLE'] }))
      const result = await run()
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
      // Barred from the deck's other slides as a different person's photo is (review).
      expect(WHO_REFUSAL_CODES.has(NAME_ONLY_ON_OBJECT_IN_FRAME)).toBe(true)
      expect(result.assignments).toEqual([])
    })

    it('ignores an object_text name the matcher did not read as a name, and an unreadable object_text', async () => {
      for (const objectText of [['Loke'], null, 'Rafizi Ramli', [7]]) {
        visionMock.mockResolvedValue(reply({ entities: ['Asha Bhosle'], object_text: objectText }))
        const result = await run()
        expect(result.status).toBe('matched')
        expect(result.analyses[0].objectText).toBeUndefined()
        expect(result.gateResults[0].reasonCodes).toEqual(['depicts_different_person_than_named'])
      }
    })

    it('objectTextOf takes whole words, in their order, whatever their case, spacing, Latin accents or punctuation', () => {
      expect(objectTextOf(['RUPA', 'Rupa Biswas Sen'], ['Rupa'])).toEqual(['RUPA'])
      expect(objectTextOf(['Beyoncé'], ['BEYONCE'])).toEqual(['Beyoncé'])
      expect(objectTextOf(['Disco-Jazz', 'Rupa'], ['RUPA — DISCO  JAZZ'])).toEqual(['Disco-Jazz', 'Rupa'])
      // Never part of a word, other words' order, or a name longer than the lettering.
      expect(objectTextOf(['Rup', 'Jazz Disco', 'Rupa Biswas Sen'], ['RUPA DISCO JAZZ'])).toEqual([])
      expect(objectTextOf(['Rupa'], [])).toEqual([])
      expect(objectTextOf(['Rupa'], ['', '  '])).toEqual([])
      // Review: a Bengali or Devanagari vowel sign is part of the name, never stripped.
      expect(objectTextOf(['रूपा'], ['रपा'])).toEqual([])
      expect(objectTextOf(['রূপা'], ['রূপা'])).toEqual(['রূপা'])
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

  it('ENG-2445 — an outlet\'s mark notes the subject gate\'s verdict without it, for the fix round; an agency\'s mark or an unsafe frame never', async () => {
    visionMock.mockResolvedValue(reply({ watermarked: true, embedded_text: 'South China Morning Post' }))
    const outlet = await matchCarouselImages(slides, [{ id: 'scmp', imageUrl: 'https://cdn/scmp.jpg', sourceUrl: 'https://www.scmp.com/news/asia/article' }], [requirement as never])
    expect(outlet.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['source_photo_watermarked'], ifCleaned: { passed: true } })
    expect(outlet.assignments).toEqual([])
    visionMock.mockResolvedValue(reply({ watermarked: true, embedded_text: 'Getty Images / John Smith' }))
    const agency = await matchCarouselImages(slides, [{ id: 'getty', imageUrl: 'https://cdn/getty.jpg', sourceUrl: 'https://news/getty' }], [requirement as never])
    expect(agency.gateResults[0].ifCleaned).toBeUndefined()
    // Review — a mark flagged but not read could be any agency's: never cleaned.
    visionMock.mockResolvedValue(reply({ watermarked: true, embedded_text: '' }))
    const unread = await matchCarouselImages(slides, [{ id: 'mark', imageUrl: 'https://cdn/mark.jpg', sourceUrl: 'https://news/mark' }], [requirement as never])
    expect(unread.gateResults[0].ifCleaned).toBeUndefined()
    visionMock.mockResolvedValue(reply({ watermarked: true, unsafe: true, embedded_text: 'Daily News' }))
    const unsafe = await matchCarouselImages(slides, [{ id: 'crash', imageUrl: 'https://cdn/crash.jpg', sourceUrl: 'https://news/crash' }], [requirement as never])
    expect(unsafe.gateResults[0].ifCleaned).toBeUndefined()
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

  it('ENG-2444 phase 2b — the collage flag: read when true, absent when false, null, odd or left out (old replies)', async () => {
    const collageOf = async (extra: Record<string, unknown>) => {
      visionMock.mockResolvedValue(reply(extra))
      const result = await matchCarouselImages(slides, [{ id: 'grid', imageUrl: 'https://cdn/grid.jpg', sourceUrl: 'https://news/grid' }], [requirement as never])
      expect(result.status).toBe('matched')
      return result.analyses[0].collage
    }
    expect(await collageOf({ collage: true })).toBe(true)
    for (const extra of [{}, { collage: false }, { collage: null }, { collage: 'yes' }]) expect(await collageOf(extra)).toBeUndefined()
    // The prompt asks for it.
    expect(JSON.stringify(visionMock.mock.calls.at(-1))).toContain('collage')
  })

  it('ENG-2444 phase 2c — the violence flag: read when true, absent when false, null, odd or left out (old replies)', async () => {
    const violenceOf = async (extra: Record<string, unknown>) => {
      visionMock.mockResolvedValue(reply(extra))
      const result = await matchCarouselImages(slides, [{ id: 'gta', imageUrl: 'https://cdn/gta.jpg', sourceUrl: 'https://news/gta' }], [requirement as never])
      expect(result.status).toBe('matched')
      return result.analyses[0].violence
    }
    expect(await violenceOf({ violence: true })).toBe(true)
    for (const extra of [{}, { violence: false }, { violence: null }, { violence: 'yes' }]) expect(await violenceOf(extra)).toBeUndefined()
    expect(JSON.stringify(visionMock.mock.calls.at(-1))).toContain('video game or a film')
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

describe('ENG-982 — the photo desk\'s representative reading', () => {
  /** A Commons photo of the airline's own plane, read as representative for both slides. */
  const plane = (representative: unknown) => JSON.stringify({
    candidates: [{
      candidate_index: 0,
      visual_summary: 'A flydubai Boeing 737 MAX 8 climbing into a clear sky',
      subjects: ['airliner'],
      entities: ['flydubai'],
      depicts_identifiable_people: false,
      text_density: 0.02,
      editorial_photo: true,
      crop_suitability: 0.8,
      slide_scores: [1, 2].map((slide_position) => ({
        slide_position,
        semantic_relevance: 0.5,
        entity_match: 0.8,
        same_event: false,
        representative,
        rationale: 'The airline\'s own plane, not this flight.',
      })),
    }],
  })
  const slides = [
    { position: 1, headline: 'Flight FZ1073 diverted to Saudi Arabia' },
    { position: 2, headline: 'Ghaith Al Ghaith on the diversion' },
  ]
  const candidates = [{ id: 'commons-plane', imageUrl: 'https://upload.wikimedia.org/plane.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Plane.jpg' }]
  const requirement = (position: number, kind: 'named_organization_or_place' | 'named_person') => ({
    position, kind, protectedEntities: ['flydubai'], identityEntities: kind === 'named_person' ? ['Ghaith Al Ghaith'] : [], storyEntities: ['flydubai', 'Ghaith Al Ghaith'], requiresExactEvent: false, reasonCodes: [],
  })
  const requirements = [requirement(1, 'named_organization_or_place'), requirement(2, 'named_person')]

  it('lifts a representative photo over the bar on a slide that names no person, never on a named person\'s slide', async () => {
    visionMock.mockResolvedValue(plane(true))
    const result = await matchCarouselImages(slides, candidates, requirements, { representative: true })
    const [org, person] = result.scores
    // 0.5×0.52 + 0.8×0.2 + 0.8×0.12 = 0.516, + 0.12 representative.
    expect(org).toMatchObject({ slidePosition: 1, representative: true, totalScore: 0.636 })
    expect(org.reasonCodes).toContain('representative_photo')
    expect(person).toMatchObject({ slidePosition: 2, totalScore: 0.516 })
    expect(person).not.toHaveProperty('representative')
    expect(result.assignments.map((assignment) => assignment.slidePosition)).toEqual([1])
    // The desk's rule rides the system prompt, and the reply shape asks for the field.
    const [system, , user] = visionMock.mock.calls[0]
    expect(system).toContain('representative (per slide)')
    expect(user).toContain('"representative":false')
  })

  it('off by default: the shared prompt and every score are unchanged, whatever the model says', async () => {
    visionMock.mockResolvedValue(plane(true))
    const result = await matchCarouselImages(slides, candidates, requirements)
    expect(result.scores.map((score) => score.totalScore)).toEqual([0.516, 0.516])
    expect(result.scores.every((score) => !('representative' in score))).toBe(true)
    expect(result.assignments).toEqual([])
    const [system, , user] = visionMock.mock.calls[0]
    expect(system).not.toContain('representative')
    expect(user).not.toContain('representative')
  })

  it('never counts for a frame of people, a slide claiming an exact event, or an organisation the frame does not visibly show (review, round 1)', async () => {
    const withRow = (row: Record<string, unknown>, slideScore: Record<string, unknown> = {}) => {
      const reply = JSON.parse(plane(true))
      Object.assign(reply.candidates[0], row)
      reply.candidates[0].slide_scores = reply.candidates[0].slide_scores.map((score: Record<string, unknown>) => ({ ...score, ...slideScore }))
      return JSON.stringify(reply)
    }
    const orgOnly = [requirement(1, 'named_organization_or_place'), requirement(2, 'named_organization_or_place')]
    // People in the frame (flag, or a counted main subject).
    for (const row of [{ depicts_identifiable_people: true }, { prominent_people: 2 }]) {
      visionMock.mockResolvedValue(withRow(row))
      const result = await matchCarouselImages(slides, candidates, orgOnly, { representative: true })
      expect(result.scores.some((score) => score.representative), JSON.stringify(row)).toBe(false)
    }
    // A slide that claims the exact event.
    visionMock.mockResolvedValue(plane(true))
    const event = await matchCarouselImages(slides, candidates, [{ ...requirement(1, 'named_organization_or_place'), requiresExactEvent: true, eventLabel: 'diversion' }, requirement(2, 'named_organization_or_place')], { representative: true })
    expect(event.scores.map((score) => Boolean(score.representative))).toEqual([false, true])
    // Another airline's plane: the named organisation is not visibly in the frame.
    visionMock.mockResolvedValue(withRow({}, { entity_match: 0.3, semantic_relevance: 0.9 }))
    const other = await matchCarouselImages(slides, candidates, orgOnly, { representative: true })
    expect(other.scores.some((score) => score.representative)).toBe(false)
    // A slide naming nothing takes a representative everyday photo whatever its entity reading.
    visionMock.mockResolvedValue(withRow({}, { entity_match: 0, semantic_relevance: 0.9 }))
    const generic = await matchCarouselImages(slides, candidates, [1, 2].map((position) => ({ ...requirement(position, 'named_organization_or_place'), kind: 'generic' as const, protectedEntities: [] })), { representative: true })
    expect(generic.scores.every((score) => score.representative)).toBe(true)
  })

  it('a missing, null or odd value is not representative, and never invalidates the reply', async () => {
    for (const value of [undefined, null, 'yes']) {
      visionMock.mockResolvedValue(plane(value))
      const result = await matchCarouselImages(slides, candidates, requirements, { representative: true })
      expect(result.status, String(value)).toBe('matched')
      expect(result.scores[0].totalScore, String(value)).toBe(0.516)
    }
  })
})

describe('a product story may show the product\'s own logo or screenshots (Andre, 14 Oct)', () => {
  // Staging, 14 Oct: the Videoclaw launch's only picture was its logo, refused as "not a photo".
  const logo = (own: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({
    candidates: [{
      candidate_index: 0,
      visual_summary: 'A sketched bird with the word VIDEOCLAW underneath on a cream background',
      subjects: ['logo'],
      entities: ['Videoclaw'],
      depicts_identifiable_people: false,
      text_density: 0.3,
      editorial_photo: false,
      crop_suitability: 0.8,
      watermarked: false,
      embedded_text: 'VIDEOCLAW',
      slide_scores: [{ slide_position: 1, semantic_relevance: 0.8, entity_match: 0.9, same_event: false, own_material: own, rationale: 'The product\'s own logo.' }],
      ...extra,
    }],
  })
  const slides = [{ position: 1, headline: 'Videoclaw launches an AI video agent' }]
  const candidates = [{ id: 'own', imageUrl: 'https://videoclaw.ai/logo.png', sourceUrl: 'https://videoclaw.ai/' }]
  const requirement = { position: 1, kind: 'generic' as const, protectedEntities: [], storyEntities: [], requiresExactEvent: false, reasonCodes: [] }

  it('asked for: the product\'s own logo is scored as a photo, and its own name is not read as a watermark', async () => {
    visionMock.mockResolvedValue(logo(true))
    const result = await matchCarouselImages(slides, candidates, [requirement as never], { ownMaterial: true })
    // 0.8×0.52 + 0.9×0.2 + 0.8×0.12 = 0.692: no "not a photo" or text penalty.
    expect(result.scores[0]).toMatchObject({ ownMaterial: true, totalScore: 0.692 })
    expect(result.analyses[0].watermarked).toBe(false)
    expect(result.assignments.map((a) => a.candidateId)).toEqual(['own'])
    const [system, , user] = visionMock.mock.calls[0] as [string, unknown, string]
    expect(system).toContain('own_material (per slide)')
    expect(user).toContain('"own_material":false')
  })

  it('another outlet\'s or an agency\'s printed mark is still a watermark on own material', async () => {
    visionMock.mockResolvedValue(logo(true, { embedded_text: 'techcrunch.com' }))
    const outlet = await matchCarouselImages(slides, [{ id: 'tc', imageUrl: 'https://techcrunch.com/shot.png', sourceUrl: 'https://techcrunch.com/videoclaw' }], [requirement as never], { ownMaterial: true })
    expect(outlet.analyses[0].watermarked).toBe(true)
    visionMock.mockResolvedValue(logo(true, { embedded_text: 'Getty Images' }))
    expect((await matchCarouselImages(slides, candidates, [requirement as never], { ownMaterial: true })).analyses[0].watermarked).toBe(true)
  })

  it('the model\'s own watermark flag and the unsafe flag still refuse it', async () => {
    visionMock.mockResolvedValue(logo(true, { watermarked: true }))
    expect((await matchCarouselImages(slides, candidates, [requirement as never], { ownMaterial: true })).assignments).toEqual([])
    visionMock.mockResolvedValue(logo(true, { unsafe: true }))
    const unsafe = await matchCarouselImages(slides, candidates, [requirement as never], { ownMaterial: true })
    expect(unsafe.assignments).toEqual([])
    expect(unsafe.scores[0]).not.toHaveProperty('ownMaterial')
  })

  it('off by default, or not the product\'s own: the shared prompt and scoring are unchanged', async () => {
    visionMock.mockResolvedValue(logo(true))
    const off = await matchCarouselImages(slides, candidates, [requirement as never])
    expect(off.scores[0]).not.toHaveProperty('ownMaterial')
    expect(off.analyses[0].watermarked).toBe(true)
    const [system, , user] = visionMock.mock.calls[0] as [string, unknown, string]
    expect(system).not.toContain('own_material')
    expect(user).not.toContain('own_material')
    visionMock.mockResolvedValue(logo(false))
    const notOwn = await matchCarouselImages(slides, candidates, [requirement as never], { ownMaterial: true })
    expect(notOwn.scores[0]).not.toHaveProperty('ownMaterial')
    expect(notOwn.scores[0].reasonCodes).toContain('not_editorial_photo')
  })
})

/**
 * ENG-2061 (production 6982aaae, 12 Nov) — asked for "an airplane taking off from the runway", the desk
 * placed the story's own Dubai Metro photo: it fitted the slide's words at 0.72. A frame the matcher does
 * not see the asked-for picture in can no longer cover the slide.
 */
describe('matchCarouselImages — a slide with a picture note (ENG-2061)', () => {
  const metro = (shows: boolean | undefined) => JSON.stringify({
    candidates: [{
      candidate_index: 0, visual_summary: 'A Dubai Metro train on an elevated track', subjects: ['metro train'], entities: ['Dubai Metro'],
      depicts_identifiable_people: false, text_density: 0.02, editorial_photo: true, crop_suitability: 0.9,
      slide_scores: [{ slide_position: 4, semantic_relevance: 0.8, entity_match: 0.7, same_event: false, ...(shows === undefined ? {} : { shows_photo_wanted: shows }), rationale: 'The metro the slide names.' }],
    }],
  })
  const slide = { position: 4, headline: 'West Terminal links three transport networks', body: 'The Metro extension connects the airport.\nPhoto wanted: an airplane taking off from the runway', photoWanted: 'an airplane taking off from the runway' }
  const candidate = [{ id: 'metro', imageUrl: 'https://cdn/metro.jpg', sourceUrl: 'https://news/metro' }]

  it('caps a frame that does not show it below every pass mark, and asks the question', async () => {
    visionMock.mockResolvedValue(metro(false))
    const result = await matchCarouselImages([slide], candidate, [])
    expect(result.assignments).toHaveLength(0)
    const score = result.scores.find((entry) => entry.slidePosition === 4)!
    expect(score.totalScore).toBeLessThanOrEqual(0.3)
    expect(score.notPhotoWanted).toBe(true)
    expect(String(visionMock.mock.calls[0][0])).toContain('shows_photo_wanted')
    // Its reason codes say why, and never call the capped frame a strong match.
    expect(score.reasonCodes).toContain('not_photo_wanted')
    expect(score.reasonCodes).not.toContain('strong_semantic_match')
  })

  it('an answer left out counts as not shown', async () => {
    visionMock.mockResolvedValue(metro(undefined))
    const result = await matchCarouselImages([slide], candidate, [])
    expect(result.scores.find((entry) => entry.slidePosition === 4)!.totalScore).toBeLessThanOrEqual(0.3)
  })

  it('a frame that shows it keeps its score; a slide with no note is not asked', async () => {
    visionMock.mockResolvedValue(metro(true))
    const shown = await matchCarouselImages([slide], candidate, [])
    expect(shown.scores.find((entry) => entry.slidePosition === 4)!.notPhotoWanted).toBeUndefined()
    expect(shown.assignments).toHaveLength(1)
    visionMock.mockClear()
    visionMock.mockResolvedValue(metro(undefined))
    const { photoWanted: _omit, ...plain } = slide
    await matchCarouselImages([{ ...plain, body: 'The Metro extension connects the airport.' }], candidate, [])
    expect(String(visionMock.mock.calls[0][0])).not.toContain('shows_photo_wanted')
  })
})

describe('ENG-2385 — a portrait of the named person on a slide that mentions an event', () => {
  const headshot = (over: Record<string, unknown> = {}, scoreOver: Record<string, unknown> = {}) => JSON.stringify({
    candidates: [{
      candidate_index: 0,
      visual_summary: 'A headshot of Francis Halzen',
      subjects: ['man'],
      entities: ['Francis Halzen'],
      depicts_identifiable_people: true,
      prominent_people: 1,
      text_density: 0,
      editorial_photo: true,
      crop_suitability: 0.9,
      ...over,
      slide_scores: [{ slide_position: 1, semantic_relevance: 0.35, entity_match: 1, same_event: false, named_portrait: 0.95, rationale: 'Him.', ...scoreOver }],
    }],
  })
  const slides = [{ position: 1, headline: 'Francis Halzen wins', body: 'The physicist received the award.' }]
  const candidates = [{ id: 'headshot', imageUrl: 'https://cdn/h.jpg', sourceUrl: 'https://news/h', pageText: 'Francis Halzen' }]
  const requirement = (over: Record<string, unknown> = {}) => ({
    position: 1, kind: 'named_person' as const, protectedEntities: ['Francis Halzen'], identityEntities: ['Francis Halzen'], storyEntities: ['Francis Halzen'], requiresExactEvent: true, eventLabel: 'award', reasonCodes: [], ...over,
  })

  it('is asked about, scored and placed, and says it is a portrait', async () => {
    visionMock.mockResolvedValue(headshot())
    const result = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    // 0.35×0.52 + 1×0.2 + 0.9×0.12 = 0.49, + 0.16 portrait.
    expect(result.scores[0]).toMatchObject({ namedPortrait: true, totalScore: 0.65 })
    expect(result.assignments).toHaveLength(1)
    expect(result.assignments[0].reasonCodes).toContain('named_person_portrait')
    expect(result.assignments[0].reasonCodes).not.toContain('same_event_match')
    const [system, , user] = visionMock.mock.calls[0]
    expect(system).toContain('named_portrait (per slide, only for slide 1; 0 for every other slide)')
    expect(user).toContain('"named_portrait":0')
  })

  it('a deck with no named-person slide is asked exactly what it was, and a portrait reply counts for nothing', async () => {
    visionMock.mockResolvedValue(headshot())
    const result = await matchCarouselImages(slides, candidates, [requirement({ kind: 'generic', requiresExactEvent: false, eventLabel: undefined })], { portraits: true })
    expect(result.scores[0]).toMatchObject({ totalScore: 0.49 })
    expect(result.scores[0]).not.toHaveProperty('namedPortrait')
    const [system, , user] = visionMock.mock.calls[0]
    expect(`${system}${user}`).not.toContain('named_portrait')
  })

  it('ENG-2444 — a slide naming a person and no event is asked too; a portrait it names is scored and placed as before, never held', async () => {
    visionMock.mockResolvedValue(headshot())
    const result = await matchCarouselImages(slides, candidates, [requirement({ requiresExactEvent: false, eventLabel: undefined })], { portraits: true })
    expect(result.scores[0]).toMatchObject({ totalScore: 0.49 })
    // Recognised (entity_match 1): never marked as a portrait nobody could confirm.
    expect(result.scores[0]).not.toHaveProperty('namedPortrait')
    expect(result.scores[0].reasonCodes).not.toContain('named_person_page_portrait')
    const [system] = visionMock.mock.calls[0]
    expect(system).toContain('slide 1 names a person and no\n  occurrence')
  })

  it('ENG-2444 — an event-only deck is asked word for word as before', async () => {
    visionMock.mockResolvedValue(headshot())
    await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    const [system] = visionMock.mock.calls[0]
    expect(system).toContain('that slide names a\n  person and mentions an occurrence')
    expect(system).not.toContain('you need not recognise them')
  })

  it.each([
    ['a wrong person', { entities: ['Takaaki Kajita'] }, {}],
    ['two people', { prominent_people: 2 }, {}],
    ['an unsure reading', {}, { named_portrait: 0.6 }],
    ['a frame that could pass for the event', {}, { named_portrait: 0 }],
    ['an omitted answer', {}, { named_portrait: undefined }],
    ['an answer that is no number', {}, { named_portrait: true }],
  ])('never places %s', async (_, over, scoreOver) => {
    visionMock.mockResolvedValue(headshot(over, { semantic_relevance: 0.95, ...scoreOver }))
    const result = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    expect(result.assignments).toEqual([])
    expect(result.scores[0].reasonCodes).toContain('exact_event_not_confirmed')
  })

  it('a null for the printed mark is "none", never a failed reply', async () => {
    visionMock.mockResolvedValue(headshot({ embedded_text: null }))
    const result = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    expect(result.status).toBe('matched')
    expect(result.analyses[0]).not.toHaveProperty('embeddedText')
  })

  it.each([
    ['its file names a brother', { imageUrl: 'https://upload.wikimedia.org/Francis_Halzen_bin_Khalifa.jpg', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Other.jpg', pageText: 'A man' }],
    ['its page is of another occasion', { pageText: 'Francis Halzen meets the minister at the Pentagon' }],
    ['its page names no one', { pageText: undefined }],
  ])('never places a portrait when %s', async (_, over) => {
    visionMock.mockResolvedValue(headshot())
    expect((await matchCarouselImages(slides, [{ ...candidates[0], ...over }], [requirement()], { portraits: true })).assignments).toEqual([])
  })

  it('the story\'s own cited article speaks of the story, never of another occasion', async () => {
    visionMock.mockResolvedValue(headshot())
    const cited = { ...candidates[0], id: 'verified-source-image-1', pageText: 'Francis Halzen attends the summit' }
    expect((await matchCarouselImages(slides, [cited], [requirement()], { portraits: true })).assignments).toHaveLength(1)
  })

  it('a style-matched video is asked exactly what it was', async () => {
    visionMock.mockResolvedValue(headshot())
    const result = await matchCarouselImages(slides, candidates, [requirement()], { ownMaterial: true })
    expect(result.scores[0].totalScore).toBe(0.49)
    expect(result.assignments).toEqual([])
    const [system, , user] = visionMock.mock.calls[0]
    expect(`${system}${user}`).not.toContain('named_portrait')
  })

  it('leaves every other field to the wording it had: entity_match is not rewritten', async () => {
    visionMock.mockResolvedValue(headshot())
    await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    const [system] = visionMock.mock.calls[0]
    expect(system).toContain('- entity_match: visible person/place/organization match, 0..1. Do not infer an identity you cannot see.')
    expect(system.slice(system.indexOf('- named_portrait'))).not.toContain('entity_match')
  })

  it('a photo of the event is never also a portrait', async () => {
    visionMock.mockResolvedValue(headshot({}, { same_event: true }))
    const result = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    expect(result.scores[0]).not.toHaveProperty('namedPortrait')
    expect(result.assignments[0].reasonCodes).not.toContain('named_person_portrait')
  })
})

describe('ENG-2444 — a portrait its own page names, on a slide naming a person and no event', () => {
  // Staging render adf3d064 (27 Nov), the Mattar Al Tayer carousel: slide 2's requirement as stored, and a Business Year
  // portrait Google found for it (Serper's title and addresses, read 27 Nov), refused then as `identity_evidence_unavailable`.
  const reply = (over: Record<string, unknown> = {}, scoreOver: Record<string, unknown> = {}) => JSON.stringify({
    candidates: [{
      candidate_index: 0, visual_summary: 'A man in a suit, a posed portrait', subjects: ['man', 'portrait'], entities: [],
      depicts_identifiable_people: true, prominent_people: 1, text_density: 0, editorial_photo: true, crop_suitability: 0.9, ...over,
      slide_scores: [{ slide_position: 2, semantic_relevance: 0.7, entity_match: 0, same_event: false, named_portrait: 0.9, rationale: 'A plain portrait.', ...scoreOver }],
    }],
  })
  const slides = [{ position: 2, headline: 'Mattar Al Tayer backs the Al Ittihad Road upgrade', body: 'The Ministry of Energy and Infrastructure plans eight bridges near Al Nahda.' }]
  const businessYear = {
    id: 'visual-search-image-google-2-2',
    imageUrl: 'https://tbywordpress.s3.eu-west-2.amazonaws.com/wp-content/uploads/2022/08/06211822/2ac9fd85-10cd-4e6f-88c6-c8319bdb1c1f.jpg',
    sourceUrl: 'https://thebusinessyear.com/interview/mattar-al-tayer/?srsltid=AY6E960CzVAZwA5gecaRDRmFhrP0sknBO6xleYmLNG_yFp2Cjra-0LJB',
    sourceName: 'The Business Year',
    outlet: 'The Business Year',
    pageText: 'Mattar Al Tayer - The Business Year',
  }
  const requirement = (over: Record<string, unknown> = {}) => ({
    position: 2, kind: 'named_person' as const, reasonCodes: ['entity_not_corroborated_by_research', 'requires_named_person_photo', 'picture_brief_names_person'],
    personEntities: ['Mattar Al Tayer'], identityEntities: ['Mattar Al Tayer'], protectedEntities: ['Ministry', 'Energy', 'Al Nahda', 'Mattar Al Tayer'],
    storyEntities: ['Mattar Al Tayer'], requiresExactEvent: false, ...over,
  })

  it('is asked about, scored as a portrait and passed as one its page names: placement asks for a second site', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await matchCarouselImages(slides, [businessYear], [requirement()], { portraits: true })
    // 0.7×0.52 + 0×0.2 + 0.9×0.12 = 0.472, + 0.16 portrait.
    expect(result.scores[0]).toMatchObject({ namedPortrait: true, totalScore: 0.632 })
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: ['named_person_page_portrait'] })
    expect(visionMock).toHaveBeenCalledTimes(1)
    const [system] = visionMock.mock.calls[0]
    expect(system).toContain('you need not recognise them')
  })

  it.each([
    ['its page names someone else', { pageText: 'Suhail Al Mazrouei - The Business Year', sourceUrl: 'https://thebusinessyear.com/interview/suhail-al-mazrouei/' }],
    ['its page names his son', { pageText: 'Rashid bin Mattar Al Tayer - The Business Year' }],
    ['its page is of another occasion', { pageText: 'Mattar Al Tayer speaks at the World Government Summit' }],
    ['its page names no one', { pageText: undefined, sourceUrl: 'https://thebusinessyear.com/interview/', imageUrl: 'https://cdn/x.jpg' }],
  ])('never places it when %s', async (_, over) => {
    visionMock.mockResolvedValue(reply())
    expect((await matchCarouselImages(slides, [{ ...businessYear, ...over }], [requirement()], { portraits: true })).assignments).toEqual([])
  })

  it('the portrait\'s score is given only to a page portrait: a frame passed under another code keeps its own (review)', async () => {
    // An office photo (0.708, no one in it) and a back-of-head frame the matcher cannot call identifiable (0.602 plain,
    // named_portrait 0.9): the gate passes the second as `no_identity_claim_in_frame`, so it gets no bonus and loses.
    visionMock.mockResolvedValue(JSON.stringify({
      candidates: [
        {
          candidate_index: 0, visual_summary: 'The ministry office', subjects: ['office'], entities: [], depicts_identifiable_people: false,
          prominent_people: 0, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
          slide_scores: [{ slide_position: 2, semantic_relevance: 1, entity_match: 0.4, same_event: false, named_portrait: 0, rationale: 'The ministry.' }],
        },
        {
          candidate_index: 1, visual_summary: 'A man seen from behind', subjects: ['man'], entities: [], depicts_identifiable_people: false,
          prominent_people: 1, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
          slide_scores: [{ slide_position: 2, semantic_relevance: 0.95, entity_match: 0, same_event: false, named_portrait: 0.9, rationale: 'A man.' }],
        },
      ],
    }))
    const office = { id: 'office', imageUrl: 'https://cdn/office.jpg', sourceUrl: 'https://news/office', pageText: 'The Ministry of Energy and Infrastructure' }
    const result = await matchCarouselImages(slides, [office, businessYear], [requirement()], { portraits: true })
    const back = result.scores.find((entry) => entry.candidateId === businessYear.id)!
    expect(result.gateResults.find((entry) => entry.candidateId === businessYear.id)?.reasonCodes).toEqual(['no_identity_claim_in_frame'])
    expect(back.reasonCodes).not.toContain('named_person_page_portrait')
    expect(back.totalScore).toBe(0.602)
    expect(back).not.toHaveProperty('pagePortraitBonus')
    expect(result.assignments.map((entry) => entry.candidateId)).toEqual(['office'])
  })

  describe('ENG-2444 (Andre, 27 Nov) — a face nobody recognised needs a second site\'s photo of the same person', () => {
    const gulfNews = {
      id: 'visual-search-image-google-2-5',
      imageUrl: 'https://media.gulfnews.com/images/mattar-al-tayer.jpg',
      sourceUrl: 'https://gulfnews.com/uae/transport/mattar-al-tayer-profile',
      outlet: 'Gulf News',
      pageText: 'Mattar Al Tayer, Director-General of the RTA',
    }
    const khaleej = { id: 'visual-search-image-google-2-6', imageUrl: 'https://images.khaleejtimes.com/mattar-al-tayer.jpg', sourceUrl: 'https://www.khaleejtimes.com/uae/mattar-al-tayer', outlet: 'Khaleej Times', pageText: 'Mattar Al Tayer' }
    const national = { id: 'visual-search-image-google-2-7', imageUrl: 'https://images.thenationalnews.com/mattar-al-tayer.jpg', sourceUrl: 'https://www.thenationalnews.com/uae/mattar-al-tayer', outlet: 'The National', pageText: 'Mattar Al Tayer' }
    const portraits = (count: number) => JSON.stringify({
      candidates: Array.from({ length: count }, (_, candidate_index) => ({
        candidate_index, visual_summary: 'A man in a white kandura, a posed portrait', subjects: ['man', 'portrait'], entities: [],
        depicts_identifiable_people: true, prominent_people: 1, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
        slide_scores: [{ slide_position: 2, semantic_relevance: 0.7 - candidate_index * 0.05, entity_match: 0, same_event: false, named_portrait: 0.9, rationale: 'A plain portrait.' }],
      })),
    })
    const compare = (samePerson: 'yes' | 'no' | 'unsure', samePhoto = false) => JSON.stringify({ same_person: samePerson, same_photo: samePhoto, rationale: 'Compared.' })
    const passed = (match: Awaited<ReturnType<typeof matchCarouselImages>>) => {
      const open = new Set(match.gateResults.filter((gate) => gate.passed).map((gate) => `${gate.slidePosition}:${gate.candidateId}`))
      return match.scores.filter((score) => open.has(`${score.slidePosition}:${score.candidateId}`))
    }
    // The caller's whole deal over a match (the render's is the desk's): here, the matcher's own one-to-one deal.
    const dealer = (candidates: Array<{ id: string; imageUrl: string; sourceUrl: string }>, without: string[] = []) => (match: Awaited<ReturnType<typeof matchCarouselImages>>) =>
      assignCarouselImages(slides, candidates, passed(match).filter((score) => !without.includes(score.candidateId)))
    const settle = async (candidates: Array<{ id: string; imageUrl: string; sourceUrl: string }>, over: Partial<Parameters<typeof settlePagePortraits>[0]> = {}) => {
      const match = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
      const settled = await settlePagePortraits({ match, candidates, requirements: [requirement()], place: dealer(candidates), ...over })
      return { found: match, match: settled.match, checks: settled.checks, placed: dealer(candidates)(settled.match) }
    }

    it('the matcher never compares, in any round: two sites\' page portraits stay eligible, unconfirmed (review: no paid call in a time-boxed round)', async () => {
      visionMock.mockResolvedValueOnce(portraits(2))
      const first = await matchCarouselImages(slides, [businessYear, gulfNews], [requirement()], { portraits: true })
      expect(passed(first).map((score) => score.candidateId)).toEqual([businessYear.id, gulfNews.id])
      visionMock.mockResolvedValueOnce(reply({ visual_summary: 'A road', subjects: ['road'], depicts_identifiable_people: false, prominent_people: 0 }, { semantic_relevance: 0.2, named_portrait: 0 }))
      const again = await extendCarouselImageMatch({ slides, requirements: [requirement()], previous: first, previousCandidates: [businessYear, gulfNews], newCandidates: [{ id: 'road', imageUrl: 'https://cdn/road.jpg', sourceUrl: 'https://news/road' }], portraits: true })
      expect(visionMock).toHaveBeenCalledTimes(2)
      expect(passed(again).filter((score) => score.reasonCodes.includes('named_person_page_portrait'))).toHaveLength(2)
      expect(again.scores.find((score) => score.candidateId === businessYear.id)).toMatchObject({ totalScore: 0.632, pagePortraitBonus: 0.16 })
    })

    it('one site alone: refused at placement, nothing compared', async () => {
      visionMock.mockResolvedValueOnce(reply())
      const result = await settle([businessYear])
      expect(result.placed).toEqual([])
      expect(result.match.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['page_portrait_not_corroborated'] })
      expect(result.match.scores[0].totalScore).toBe(0.472)
      expect(visionMock).toHaveBeenCalledTimes(1)
    })

    it('two sites, the same face in two photos: placed, held, with the other site on record and noted', async () => {
      visionMock.mockResolvedValueOnce(portraits(2)).mockResolvedValueOnce(compare('yes'))
      const result = await settle([businessYear, gulfNews])
      expect(result.placed).toHaveLength(1)
      expect(result.placed[0]).toMatchObject({ candidateId: businessYear.id, corroboratedBy: { candidateId: gulfNews.id, site: 'gulfnews.com' } })
      expect(result.placed[0].reasonCodes).toEqual(expect.arrayContaining(['named_person_page_portrait', 'page_portrait_second_site']))
      expect(result.checks).toEqual([{ slidePosition: 2, candidateIds: [businessYear.id, gulfNews.id], sites: ['thebusinessyear.com', 'gulfnews.com'], verdict: 'same' }])
      const [system, images] = visionMock.mock.calls[1]
      expect(system).toContain('same_person')
      expect(images).toHaveLength(2)
    })

    it.each([
      ['judged different people', compare('no'), 'different'],
      ['unsure', compare('unsure'), 'unsure'],
      ['the very same photograph', compare('yes', true), 'same_photo'],
      ['an unreadable answer', 'not json', 'unavailable'],
    ])('refuses both when the only second is %s', async (_, answer, verdict) => {
      visionMock.mockResolvedValueOnce(portraits(2)).mockResolvedValueOnce(answer)
      const result = await settle([businessYear, gulfNews])
      expect(result.placed).toEqual([])
      expect(result.match.scores.every((score) => score.reasonCodes.includes('page_portrait_not_corroborated'))).toBe(true)
      expect(result.checks[0].verdict).toBe(verdict)
    })

    it('after a "no", asks the next other-site photo while calls are left (review)', async () => {
      visionMock.mockResolvedValueOnce(portraits(3)).mockResolvedValueOnce(compare('no')).mockResolvedValueOnce(compare('yes'))
      const result = await settle([businessYear, gulfNews, khaleej])
      expect(result.placed[0]).toMatchObject({ candidateId: businessYear.id, corroboratedBy: { candidateId: khaleej.id } })
      expect(result.checks.map((check) => check.verdict)).toEqual(['different', 'same'])
    })

    it('every call made counts toward the two per carousel, a failed one too (review)', async () => {
      visionMock.mockResolvedValueOnce(portraits(4)).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(compare('unsure')).mockResolvedValueOnce(compare('yes'))
      const result = await settle([businessYear, gulfNews, khaleej, national])
      expect(visionMock).toHaveBeenCalledTimes(3)
      expect(result.placed).toEqual([])
      expect(result.checks.map((check) => check.verdict)).toEqual(['unavailable', 'unsure'])
    })

    it('one photo on two outlets (one dHash group) is the same photograph, without asking (review)', async () => {
      visionMock.mockResolvedValueOnce(portraits(3)).mockResolvedValueOnce(compare('yes'))
      const result = await settle([businessYear, gulfNews, khaleej], { samePhoto: new Map([[gulfNews.id, businessYear.id], [businessYear.id, businessYear.id]]) })
      expect(result.checks.map((check) => [check.candidateIds[1], check.verdict])).toEqual([[gulfNews.id, 'same_photo'], [khaleej.id, 'same']])
      expect(visionMock).toHaveBeenCalledTimes(2)
    })

    it('an earlier "same" for the placed photo stands, whatever better second photo turns up (review)', async () => {
      visionMock.mockResolvedValueOnce(portraits(3))
      const earlier = [{ slidePosition: 2, candidateIds: [businessYear.id, khaleej.id] as [string, string], sites: ['thebusinessyear.com', 'khaleejtimes.com'] as [string, string], verdict: 'same' as const }]
      const result = await settle([businessYear, gulfNews, khaleej], { previousChecks: earlier })
      expect(visionMock).toHaveBeenCalledTimes(1)
      expect(result.placed[0]).toMatchObject({ candidateId: businessYear.id, corroboratedBy: { candidateId: khaleej.id } })
    })

    it('runs on the deal really placed: a slide whose ordinary photo the desk drops falls through to a confirmed portrait (review)', async () => {
      visionMock.mockResolvedValueOnce(JSON.stringify({
        candidates: [
          { candidate_index: 0, visual_summary: 'The RTA office', subjects: ['office'], entities: [], depicts_identifiable_people: false, prominent_people: 0, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
            slide_scores: [{ slide_position: 2, semantic_relevance: 1, entity_match: 0.4, same_event: false, named_portrait: 0, rationale: 'The office.' }] },
          ...JSON.parse(portraits(2)).candidates.map((row: { candidate_index: number }) => ({ ...row, candidate_index: row.candidate_index + 1 })),
        ],
      })).mockResolvedValueOnce(compare('yes'))
      const office = { id: 'office', imageUrl: 'https://cdn/office.jpg', sourceUrl: 'https://news/office', pageText: 'The RTA head office' }
      const candidates = [office, businessYear, gulfNews]
      const match = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
      expect(match.assignments.map((entry) => entry.candidateId)).toEqual(['office'])
      // The desk refuses the office photo (say, too blurred): the portrait is what is placed, so it is compared.
      const settled = await settlePagePortraits({ match, candidates, requirements: [requirement()], place: dealer(candidates, ['office']) })
      expect(dealer(candidates, ['office'])(settled.match)[0]).toMatchObject({ candidateId: businessYear.id, corroboratedBy: { candidateId: gulfNews.id } })
      // Where the desk keeps the office photo, nothing is compared and no portrait is left to place later.
      visionMock.mockClear()
      const kept = await settlePagePortraits({ match, candidates, requirements: [requirement()], place: dealer(candidates) })
      expect(visionMock).not.toHaveBeenCalled()
      expect(kept.match.scores.filter((score) => score.reasonCodes.includes('named_person_page_portrait'))).toEqual([])
    })

    it.each([
      ['the same site', { sourceUrl: 'https://www.thebusinessyear.com/interview/mattar-al-tayer-2/', imageUrl: 'https://media.gulfnews.com/x.jpg' }],
      ['the same outlet on another domain', { outlet: 'The Business Year', sourceUrl: 'https://tby.ae/mattar-al-tayer/' }],
      ['a file on the first site\'s image host', { imageUrl: 'https://tbywordpress.s3.eu-west-2.amazonaws.com/wp-content/uploads/2023/01/mattar.jpg' }],
    ])('a second photo from %s is not enough: refused, nothing compared', async (_, over) => {
      visionMock.mockResolvedValueOnce(portraits(2))
      const result = await settle([businessYear, { ...gulfNews, ...over }])
      expect(result.placed).toEqual([])
      expect(visionMock).toHaveBeenCalledTimes(1)
    })

    it('no comparison starts without the time for one: refused', async () => {
      visionMock.mockResolvedValueOnce(portraits(2))
      const result = await settle([businessYear, gulfNews], { timeoutMs: 1_000 })
      expect(result.placed).toEqual([])
      expect(visionMock).toHaveBeenCalledTimes(1)
    })

    it('compares only where the portrait will be shown: never the operator\'s pinned slide nor their chosen artwork (review)', async () => {
      const deck = [2, 3, 4].map((position) => ({ position, headline: `Mattar Al Tayer, slide ${position}`, body: 'The RTA head.' }))
      const pair = (position: number) => (['a', 'b'] as const).map((side) => ({
        id: `p${position}${side}`, imageUrl: `https://img.site${position}${side}.com/mattar-al-tayer.jpg`, sourceUrl: `https://site${position}${side}.com/mattar-al-tayer`,
        outlet: `Site ${position} ${side}`, pageText: 'Mattar Al Tayer',
      }))
      const candidates = [2, 3, 4].flatMap(pair)
      visionMock.mockResolvedValueOnce(JSON.stringify({
        candidates: candidates.map((candidate, candidate_index) => ({
          candidate_index, visual_summary: 'A posed portrait', subjects: ['man'], entities: [], depicts_identifiable_people: true, prominent_people: 1, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
          slide_scores: [{ slide_position: Number(candidate.id[1]), semantic_relevance: candidate.id.endsWith('a') ? 0.7 : 0.6, entity_match: 0, same_event: false, named_portrait: 0.9, rationale: 'A plain portrait.' }],
        })),
      })).mockResolvedValue(compare('yes'))
      const requirements = [2, 3, 4].map((position) => requirement({ position }))
      const match = await matchCarouselImages(deck, candidates, requirements, { portraits: true })
      const deal = (found: typeof match) => {
        const open = new Set(found.gateResults.filter((gate) => gate.passed).map((gate) => `${gate.slidePosition}:${gate.candidateId}`))
        return assignCarouselImages(deck, candidates, found.scores.filter((score) => open.has(`${score.slidePosition}:${score.candidateId}`)))
      }
      // Slide 2: the operator's own photo; slide 3: the operator chose artwork.
      const settled = await settlePagePortraits({ match, candidates, requirements, place: (found) => assignmentsShown(deal(found), new Set([2, 3])) })
      expect(visionMock).toHaveBeenCalledTimes(2)
      expect(settled.checks.map((check) => check.slidePosition)).toEqual([4])
      expect(assignmentsShown(deal(settled.match), new Set([2, 3])).map((entry) => entry.candidateId)).toEqual(['p4a'])
    })

    it('reads the clock before each comparison: a slow first one leaves too little, so the next is not started (review)', async () => {
      let clock = 0
      visionMock.mockResolvedValueOnce(portraits(3)).mockImplementationOnce(async () => { clock += 12_000; return compare('no') }).mockResolvedValue(compare('yes'))
      const result = await settle([businessYear, gulfNews, khaleej], { deadlineAt: 165_000, reserveMs: 150_000, now: () => clock })
      expect(visionMock).toHaveBeenCalledTimes(2)
      expect(result.checks.map((check) => check.verdict)).toEqual(['different'])
      expect(result.placed).toEqual([])
      // The first call was given what was left past the paint reserve (15 s), not a fixed 20 s.
      expect(visionMock.mock.calls[1][3]).toMatchObject({ timeout: 15_000 })
    })

    it('keeps the gate\'s other codes on a refusal (review)', async () => {
      visionMock.mockResolvedValueOnce(reply())
      const match = await matchCarouselImages(slides, [businessYear], [requirement()], { portraits: true })
      match.gateResults[0].reasonCodes.unshift('earlier_code')
      const settled = await settlePagePortraits({ match, candidates: [businessYear], requirements: [requirement()], place: dealer([businessYear]) })
      expect(settled.match.gateResults[0].reasonCodes).toEqual(['earlier_code', 'page_portrait_not_corroborated'])
    })

    it('downloads each photo once, and at most three for one slide (review)', async () => {
      visionMock.mockResolvedValueOnce(portraits(3)).mockResolvedValueOnce(compare('no')).mockResolvedValueOnce(compare('yes'))
      const fetchPhoto = vi.fn(async (candidate: { id: string; imageUrl: string }) => photoMock(candidate.imageUrl) as Promise<Buffer | null>)
      await settle([businessYear, gulfNews, khaleej], { fetchPhoto })
      expect(fetchPhoto.mock.calls.map(([candidate]) => candidate.id)).toEqual([businessYear.id, gulfNews.id, khaleej.id])
      // Two dead hosts: the third download is the slide's last, and no comparison is made.
      visionMock.mockReset()
      visionMock.mockResolvedValueOnce(portraits(4))
      const dead = vi.fn(async (candidate: { id: string; imageUrl: string }) => ([gulfNews.id, khaleej.id].includes(candidate.id) ? null : photoMock(candidate.imageUrl) as Promise<Buffer | null>))
      const result = await settle([businessYear, gulfNews, khaleej, national], { fetchPhoto: dead })
      expect(dead).toHaveBeenCalledTimes(3)
      expect(visionMock).toHaveBeenCalledTimes(1)
      expect(result.placed).toEqual([])
    })

    it('a face the matcher recognises needs one site, as before: placed unheld, nothing compared', async () => {
      visionMock.mockResolvedValueOnce(reply({ entities: ['Mattar Al Tayer'] }, { entity_match: 1 }))
      const result = await settle([businessYear])
      expect(result.placed).toHaveLength(1)
      expect(result.placed[0].reasonCodes).not.toContain('named_person_page_portrait')
      expect(visionMock).toHaveBeenCalledTimes(1)
    })
  })

  it('staging cdd9b9aa — the page\'s other interviewees, read as not him, are refused whatever the page says, their reading kept', async () => {
    // Google's large results for The Business Year's Mattar Al Tayer page on 27 Nov were other people's portraits
    // (a sidebar's screenshots); the matcher, asked, said each is not him (named_portrait 0). Read again offline the
    // same day through this path, with Serper's own title and addresses.
    visionMock.mockResolvedValue(reply({ visual_summary: 'Portrait of a man wearing clear-framed glasses, dark beard, suit, and EU-Libya flag lapel pin.' }, { semantic_relevance: 0.1, named_portrait: 0, rationale: 'This person is not Mattar Al Tayer.' }))
    const sidebar = {
      ...businessYear,
      imageUrl: 'https://tbywordpress.s3.eu-west-2.amazonaws.com/wp-content/uploads/2026/11/26140536/LY27_EC_EUROPE_Picture.png',
      sourceUrl: 'https://thebusinessyear.com/interview/mattar-al-tayer/?srsltid=AY6E962KRhAEndmAy_B40ClV1pqo_PdUK9V3uzxjbuVPUwZLgyRtuES8',
    }
    const result = await matchCarouselImages(slides, [sidebar], [requirement()], { portraits: true })
    expect(result.assignments).toEqual([])
    expect(result.scores[0]).toMatchObject({ namedPortraitReading: 0, rationale: 'This person is not Mattar Al Tayer.' })
    expect(result.scores[0]).not.toHaveProperty('namedPortrait')
    expect(result.gateResults[0].reasonCodes).toEqual(['identity_evidence_unavailable'])
  })

  it('a reel (no `portraits`) is never asked, and never takes it', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await matchCarouselImages(slides, [businessYear], [requirement()], {})
    expect(result.assignments).toEqual([])
    expect(result.scores[0].reasonCodes).toContain('identity_evidence_unavailable')
    expect(String(visionMock.mock.calls[0][0])).not.toContain('named_portrait')
  })

  it('on a slide that names an event, the same unnamed frame is still no photo', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await matchCarouselImages(slides, [businessYear], [requirement({ requiresExactEvent: true, eventLabel: 'visit' })], { portraits: true })
    expect(result.assignments).toEqual([])
    expect(result.scores[0].reasonCodes).toContain('exact_event_not_confirmed')
  })
})

describe('ENG-2403 — on a carousel slide about one event, a photo of another occasion is refused', () => {
  // Staging piece 5dd61d9c, painted render 58501de1 (26 Nov), as stored: the two slides' words, slide 2's requirement, and
  // the photo it placed (Commons' "Kanye West at the 2009 Tribeca Film Festival", 0.724: entity 1, semantic 0.8, not this event).
  const slides = [
    { position: 1, headline: 'Kanye West Abu Dhabi concert confirmed', body: 'Kanye West, also known as Ye, is planning a stadium concert in January 2027. The National reports that the show is part of the Ye Live Tour.' },
    { position: 2, headline: 'The date is January 2, 2027', body: 'The National reports that the concert is set to be West\'s first show of the year, opening his 2027 live schedule.' },
  ]
  const requirements = [
    { position: 1, kind: 'named_person' as const, eventLabel: 'tour', requiresExactEvent: true, reasonCodes: [], identityEntities: ['Kanye West'], protectedEntities: ['Kanye West', 'Abu Dhabi', 'Zayed Sports City Stadium'], storyEntities: ['Kanye West'] },
    { position: 2, kind: 'specific_event' as const, eventLabel: 'concert', requiresExactEvent: true, reasonCodes: [], identityEntities: [], protectedEntities: [], storyEntities: ['Kanye West'] },
  ]
  const tribeca = {
    id: 'visual-search-image-more-6',
    imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/10/Kanye_West_at_the_2009_Tribeca_Film_Festival_%28cropped%29.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail_unscaled',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Kanye_West_at_the_2009_Tribeca_Film_Festival_(cropped).jpg',
    sourceName: 'David Shankbone / Wikimedia Commons, Public domain',
  }
  // Layered render 735f0b52's slide 2 photo, from this page (its image address is not on the record).
  const yalla = { id: 'visual-search-image-4', imageUrl: 'https://cdn.example/kanye-on-stage.jpg', sourceUrl: 'https://yallaabudhabi.ae/things-to-do/kanye-west-abu-dhabi-concert/', sourceName: 'yallaabudhabi.ae' }
  const reply = (slide2: Record<string, unknown> = {}, count = 1) => JSON.stringify({
    candidates: Array.from({ length: count }, (_, candidate_index) => ({
      candidate_index, visual_summary: 'Kanye West', subjects: ['man'], entities: ['Kanye West'], depicts_identifiable_people: true, prominent_people: 1,
      text_density: 0, editorial_photo: true, crop_suitability: 0.9,
      slide_scores: [
        { slide_position: 1, semantic_relevance: 0.8, entity_match: 1, same_event: false, rationale: 'Him.' },
        { slide_position: 2, semantic_relevance: 0.8, entity_match: 1, same_event: false, rationale: 'Him.', ...slide2 },
      ],
    })),
  })
  const slide2Gate = (result: { gateResults: Array<{ slidePosition: number; candidateId: string; reasonCodes: string[] }> }, id?: string) =>
    result.gateResults.find((gate) => gate.slidePosition === 2 && (!id || gate.candidateId === id))

  it('asks a carousel about its event slides only, on those rows only, and never a deck that is not a carousel', async () => {
    visionMock.mockResolvedValue(reply())
    await matchCarouselImages(slides, [yalla], requirements, { portraits: true })
    const [system, , user] = visionMock.mock.calls[0]
    expect(system).toContain('other_occasion (only in the slide_scores rows of slide 1, 2; leave it out of every other row)')
    // The reply template carries no other_occasion: the other rows stay as short as before.
    expect(user).not.toContain('other_occasion')
    // A festival-like setting or the event's own branding is no other occasion.
    expect(system).toContain('this occurrence\'s own branding is\n  NOT another occasion')
    visionMock.mockClear()
    await matchCarouselImages(slides, [yalla], requirements, {})
    const [plain, , plainUser] = visionMock.mock.calls[0]
    expect(`${plain}${plainUser}`).not.toContain('other_occasion')
  })

  it('a slide about "his Abu Dhabi show" is asked; a slide about no event is not', async () => {
    visionMock.mockResolvedValue(reply())
    const show = [{ position: 1, headline: 'Kanye West plays his Abu Dhabi show', body: '' }, { position: 2, headline: 'Tickets cost AED 295', body: 'Prices are set by the venue.' }]
    await matchCarouselImages(show, [yalla], requirements, { portraits: true })
    expect(visionMock.mock.calls[0][0]).toContain('other_occasion (only in the slide_scores rows of slide 1;')
  })

  it('the Tribeca photo is refused on the date slide by its own file name, though the matcher did not flag it, and even when it says "same event"', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await matchCarouselImages(slides, [tribeca], requirements, { portraits: true })
    expect(slide2Gate(result)).toMatchObject({ passed: false, reasonCodes: ['photo_from_another_occasion'] })
    expect(result.scores.find((score) => score.slidePosition === 2)!.reasonCodes).toContain('photo_from_another_occasion')
    visionMock.mockResolvedValue(reply({ same_event: true }))
    expect(slide2Gate(await matchCarouselImages(slides, [tribeca], requirements, { portraits: true }))?.reasonCodes).toEqual(['photo_from_another_occasion'])
  })

  it('a photo the matcher sees is of another show is refused; one it cannot place stays merely unconfirmed; a photo of the event keeps its pass', async () => {
    visionMock.mockResolvedValue(reply({ other_occasion: true }))
    expect(slide2Gate(await matchCarouselImages(slides, [yalla], requirements, { portraits: true }))?.reasonCodes).toEqual(['photo_from_another_occasion'])
    visionMock.mockResolvedValue(reply({ other_occasion: false }))
    expect(slide2Gate(await matchCarouselImages(slides, [yalla], requirements, { portraits: true }))?.reasonCodes).toEqual(['exact_event_not_confirmed'])
    visionMock.mockResolvedValue(reply({ other_occasion: 'yes' }))
    expect(slide2Gate(await matchCarouselImages(slides, [yalla], requirements, { portraits: true }))?.reasonCodes).toEqual(['exact_event_not_confirmed'])
    visionMock.mockResolvedValue(reply({ same_event: true, other_occasion: true }))
    const result = await matchCarouselImages(slides, [yalla], requirements, { portraits: true })
    expect(result.scores.find((score) => score.slidePosition === 2)).not.toHaveProperty('otherOccasion')
    expect(slide2Gate(result)?.reasonCodes).not.toContain('photo_from_another_occasion')
  })

  it.each(['verified-source-image-1', 'operator-photo-1', 'video-still-1', 'brand-product-photo'])('never refuses the deck\'s own photo %s, by its source or by the matcher\'s eye', async (id) => {
    visionMock.mockResolvedValue(reply({ other_occasion: true }))
    const result = await matchCarouselImages(slides, [{ ...tribeca, id }], requirements, { portraits: true })
    expect(result.scores.find((score) => score.slidePosition === 2)).not.toHaveProperty('otherOccasion')
    expect(slide2Gate(result)?.reasonCodes).not.toContain('photo_from_another_occasion')
  })

  it('the extend path refuses it too, with portraits on; a deck that is not a carousel never runs the page check', async () => {
    visionMock.mockResolvedValue(reply({}, 0))
    const previous = await matchCarouselImages(slides, [], requirements, { portraits: true })
    visionMock.mockResolvedValue(reply())
    const extended = await extendCarouselImageMatch({ slides, previous, previousCandidates: [], newCandidates: [tribeca], requirements, portraits: true })
    expect(slide2Gate(extended, tribeca.id)?.reasonCodes).toEqual(['photo_from_another_occasion'])
    visionMock.mockResolvedValue(reply({ other_occasion: true }))
    const plain = await extendCarouselImageMatch({ slides, previous, previousCandidates: [], newCandidates: [tribeca], requirements })
    expect(slide2Gate(plain, tribeca.id)?.reasonCodes).toEqual(['exact_event_not_confirmed'])
    expect((await matchCarouselImages(slides, [tribeca], requirements, {})).gateResults.flatMap((gate) => gate.reasonCodes)).not.toContain('photo_from_another_occasion')
  })
})

describe('ENG-2444 (staging 90a9918c) — one unreadable row drops only its own photo, never the batch', () => {
  const row = (index: number, extra: Record<string, unknown> = {}) => ({
    candidate_index: index,
    visual_summary: `Photo ${index}`,
    subjects: ['road'],
    entities: [],
    depicts_identifiable_people: false,
    text_density: 0.02,
    editorial_photo: true,
    crop_suitability: 0.9,
    slide_scores: [{ slide_position: 1, semantic_relevance: 0.8, entity_match: 0.5, same_event: false, rationale: 'On topic.' }],
    ...extra,
  })
  const candidates = [0, 1, 2].map((index) => ({ id: `web-${index}`, imageUrl: `https://cdn/${index}.jpg`, sourceUrl: `https://news/${index}` }))
  const previous = { model: 'test', status: 'matched' as const, analyses: [], scores: [], gateResults: [], assignments: [] }

  it('clamps out-of-range scores and cuts over-long text; a row missing a field is dropped and named', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({
      candidates: [
        row(0, { crop_suitability: 1.2, visual_summary: 'x'.repeat(700), entities: Array.from({ length: 14 }, (_, n) => `Name ${n}`), embedded_text: 'y'.repeat(260) }),
        row(1, { text_density: undefined }),
        row(2, { slide_scores: [{ slide_position: 1, semantic_relevance: 1.4, entity_match: 0.5, same_event: false, rationale: 'r'.repeat(400) }, { slide_position: 1, semantic_relevance: 0.5 }] }),
      ],
    }))
    const result = await extendCarouselImageMatch({ slides: [{ position: 1, headline: 'Bridges planned' }], previous, previousCandidates: [], newCandidates: candidates, requirements: [] })
    expect(result.analyses.map((analysis) => analysis.candidateId)).toEqual(['web-0', 'web-2'])
    expect(result.analyses[0]).toMatchObject({ cropSuitability: 1, visualSummary: 'x'.repeat(600), embeddedText: 'y'.repeat(200) })
    expect(result.analyses[0].entities).toHaveLength(12)
    const score = result.scores.find((entry) => entry.candidateId === 'web-2')!
    expect(score).toMatchObject({ semanticRelevance: 1, rationale: 'r'.repeat(300) })
    expect(result.scores.filter((entry) => entry.candidateId === 'web-2')).toHaveLength(1)
    // Photos and scores counted apart; a photo is named by its own candidate_index.
    expect(result.webPhotoMatch?.error).toMatch(/^1 photo unread \(photo 1: text_density: .*\); 1 score unread \(photo 2, slide_scores\.1\.entity_match: /)
  })

  it('review — an identity reading out of range is never clamped into a match: named_portrait is no reading, entity_match drops its score', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({
      candidates: [row(0, { prominent_people: 1, slide_scores: [
        { slide_position: 1, semantic_relevance: 0.9, entity_match: 1.3, same_event: false, rationale: 'r' },
        { slide_position: 2, semantic_relevance: 0.9, entity_match: 0.9, same_event: false, named_portrait: 1.4, rationale: 'r' },
      ] })],
    }))
    const result = await extendCarouselImageMatch({
      slides: [{ position: 1, headline: 'Bridges planned' }, { position: 2, headline: 'Mattar Al Tayer leads the RTA' }],
      previous, previousCandidates: [], newCandidates: candidates.slice(0, 1), requirements: [], portraits: true,
    })
    expect(result.scores.map((score) => score.slidePosition)).toEqual([2])
    expect(result.scores[0].namedPortrait).toBeUndefined()
    expect(result.webPhotoMatch?.error).toMatch(/1 score unread \(photo 0, slide_scores\.0\.entity_match: /)
  })

  it('review — the cited photos\' own call names the photos its reply left unread', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: [row(0), row(1, { text_density: undefined })] }))
    const result = await matchCarouselImages([{ position: 1, headline: 'Bridges planned' }], candidates.slice(0, 3), [])
    expect(result.status).toBe('matched')
    expect(result.analyses).toHaveLength(1)
    expect(result.error).toMatch(/^2 photos unread \(photo 1: text_density: /)
  })

  it('reads the candidates object inside an array (staging, 2 and 21 Nov), and still fails a batch with no readable row', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify([{ candidates: [row(0), row(1)] }]))
    const wrapped = await extendCarouselImageMatch({ slides: [{ position: 1, headline: 'Bridges planned' }], previous, previousCandidates: [], newCandidates: candidates.slice(0, 2), requirements: [] })
    expect(wrapped.analyses).toHaveLength(2)
    expect(wrapped.webPhotoMatch?.error).toBeUndefined()

    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: [row(0, { editorial_photo: 'yes' })] }))
    const none = await matchCarouselImages([{ position: 1, headline: 'Bridges planned' }], candidates.slice(0, 1), [])
    expect(none.status).toBe('vision_unavailable')
    expect(none.error).toMatch(/invalid JSON — candidates\.0\.editorial_photo: .*reply began/)
  })
})

describe('ENG-2444 — a web-search photo tells the matcher only its site (staging 65c1c837)', () => {
  it('drops the page title and path that name the person searched for; a cited source is unchanged', () => {
    expect(provenanceForMatcher({ id: 'visual-search-image-google-2-5', sourceName: 'Mattar Al Tayer – The Business Year', sourceUrl: 'https://www.thebusinessyear.com/interview/mattar-al-tayer/?srsltid=x' }))
      .toEqual({ source_name: 'thebusinessyear.com', source_url: 'https://thebusinessyear.com/' })
    expect(provenanceForMatcher({ id: 'visual-search-image-social-2-1', sourceUrl: 'https://www.instagram.com/p/ABC/' })).toEqual({ source_name: 'instagram.com', source_url: 'https://instagram.com/' })
    expect(provenanceForMatcher({ id: 'visual-search-image-3', sourceUrl: 'not a url' })).toEqual({ source_name: undefined, source_url: '' })
    // Review — a reel's found photos (`web-…`, its library and stock photos) too; its cited sources and the deck's own keep theirs.
    expect(provenanceForMatcher({ id: 'web-1', sourceName: 'Mattar Al Tayer – The Business Year', sourceUrl: 'https://thebusinessyear.com/interview/mattar-al-tayer/' })).toEqual({ source_name: 'thebusinessyear.com', source_url: 'https://thebusinessyear.com/' })
    expect(provenanceForMatcher({ id: 'web-commons-2', sourceUrl: 'https://commons.wikimedia.org/wiki/File:Mattar_Al_Tayer.jpg' })).toEqual({ source_name: 'commons.wikimedia.org', source_url: 'https://commons.wikimedia.org/' })
    for (const id of ['verified-source-image-1', 'source-1', 'operator-photo-1', 'video-still-3']) {
      expect(provenanceForMatcher({ id, sourceName: 'Gulf News', sourceUrl: 'https://gulfnews.com/uae/mattar-al-tayer-rta' }))
        .toEqual({ source_name: 'Gulf News', source_url: 'https://gulfnews.com/uae/mattar-al-tayer-rta' })
    }
  })

  it('the prompt never carries the name from a web photo\'s page', async () => {
    visionMock.mockResolvedValue(JSON.stringify({ candidates: [] }))
    await matchCarouselImages(
      [{ position: 1, headline: 'RTA chief on the road plan', body: 'Mattar Al Tayer spoke.' }],
      [{ id: 'visual-search-image-google-1-1', imageUrl: 'https://cdn.example/x.png', sourceUrl: 'https://thebusinessyear.com/interview/mattar-al-tayer/', sourceName: 'Mattar Al Tayer – The Business Year' }],
      [],
    )
    const user = String(visionMock.mock.calls[0][2])
    expect(user).toContain('"source_url":"https://thebusinessyear.com/"')
    expect(user).not.toContain('interview/mattar-al-tayer')
    expect(user).not.toContain('Mattar Al Tayer – The Business Year')
  })
})

describe('ENG-2456 — a photo its page names only in part is placed only when a second site\'s photo naming them in full is the same face', () => {
  // Staging 067b6c43 (28 Nov), the Rupa Biswas Sen carousel: slide 1's requirement as stored, and Google's photos of her
  // (Serper's titles and addresses, read 28 Nov). The matcher "read" her in every one, though it is told only the site,
  // and the desk refused them all as `right_person`: Vogue's page calls her only "Rupa"; the Guardian's photo was blurred.
  const slides = [{ position: 1, headline: 'Rupa Biswas Sen recorded Disco Jazz in 1982', body: 'Her album sold almost nothing at the time.' }]
  const requirement = (over: Record<string, unknown> = {}) => ({
    position: 1, kind: 'named_person' as const, reasonCodes: ['entity_not_corroborated_by_research', 'requires_named_person_photo', 'picture_brief_names_person'],
    personEntities: ['Rupa Biswas Sen'], identityEntities: ['Rupa Biswas Sen'], protectedEntities: ['Rupa Biswas Sen', 'Aaj Shanibar', 'Worldwide FM', 'Disco Jazz'],
    storyEntities: ['Rupa Biswas Sen', 'Aaj Shanibar', 'Worldwide FM', 'Disco Jazz', 'Rockstar Games'],
    entityKinds: { 'rupa biswas sen': 'person' as const, 'aaj shanibar': 'other' as const, 'worldwide fm': 'organization' as const, 'disco jazz': 'other' as const, 'rockstar games': 'organization' as const },
    requiresExactEvent: false, ...over,
  })
  const vogue = {
    id: 'visual-search-image-google-3-2',
    imageUrl: 'https://assets.vogue.in/photos/rupa.jpg',
    sourceUrl: 'https://www.vogue.in/content/her-debut-album-bombed-42-years-ago-now-at-69-rupa-is-finally-getting-the-praise-she-deserves',
    outlet: 'Vogue India',
    pageText: 'Rupa\'s \'Aaj Shanibar\' bombed 44 years ago. Now, it\'s playing on GTA 6\'s radio stations | Vogue India',
  }
  const guardian = {
    id: 'visual-search-image-google-1-1',
    imageUrl: 'https://i.guim.co.uk/img/media/rupa/master/3000.jpg',
    sourceUrl: 'https://www.theguardian.com/music/2019/jun/21/from-bengal-to-boogie-rupa-biswas-indias-rediscovered-disco-diva',
    outlet: 'The Guardian',
    pageText: 'From Bengal to boogie: Rupa Biswas, India\'s rediscovered disco diva | Disco | The Guardian',
  }
  const jazzapedia = { id: 'visual-search-image-google-3-7', imageUrl: 'https://media.jazzapedia.com/rupa.jpg', sourceUrl: 'https://jazzapedia.com/artists/rupa', outlet: 'Jazzapedia', pageText: 'Rupa - Jazzapedia' }
  const readAsHer = (count: number) => JSON.stringify({
    candidates: Array.from({ length: count }, (_, candidate_index) => ({
      candidate_index, visual_summary: 'A woman singer, an archival portrait', subjects: ['woman', 'portrait'], entities: ['Rupa Biswas Sen'],
      depicts_identifiable_people: true, prominent_people: 1, text_density: 0, editorial_photo: true, crop_suitability: 0.9,
      slide_scores: [{ slide_position: 1, semantic_relevance: 0.8 - candidate_index * 0.05, entity_match: 1, same_event: false, named_portrait: 0.95, rationale: 'A portrait of her.' }],
    })),
  })
  const compare = (samePerson: 'yes' | 'no' | 'unsure') => JSON.stringify({ same_person: samePerson, same_photo: false, rationale: 'Compared.' })
  const passed = (match: Awaited<ReturnType<typeof matchCarouselImages>>) => {
    const open = new Set(match.gateResults.filter((gate) => gate.passed).map((gate) => `${gate.slidePosition}:${gate.candidateId}`))
    return match.scores.filter((score) => open.has(`${score.slidePosition}:${score.candidateId}`))
  }
  // The desk's deal: the photos it refuses for other reasons (the Guardian's blur) left out, and those whose page names her
  // only in part refused as `right_person` unless they are page portraits (`rightPersonCheck`).
  const inPartPages = new Set([vogue.id, jazzapedia.id])
  const dealer = (candidates: Array<{ id: string; imageUrl: string; sourceUrl: string }>, without: string[] = []) => (match: Awaited<ReturnType<typeof matchCarouselImages>>) =>
    assignCarouselImages(slides, candidates, passed(match).filter((score) => !without.includes(score.candidateId)
      && (!inPartPages.has(score.candidateId) || score.reasonCodes.includes('named_person_page_portrait'))))
  const settle = async (candidates: Array<{ id: string; imageUrl: string; sourceUrl: string }>, without: string[], req = requirement()) => {
    const match = await matchCarouselImages(slides, candidates, [req], { portraits: true })
    const settled = await settlePagePortraits({ match, candidates, requirements: [req], place: dealer(candidates, without) })
    return { found: match, match: settled.match, checks: settled.checks, placed: dealer(candidates, without)(settled.match) }
  }

  it('Vogue\'s "Rupa" photo, the same face as the Guardian\'s "Rupa Biswas" photo: placed, held, with the Guardian on record', async () => {
    visionMock.mockResolvedValueOnce(readAsHer(2)).mockResolvedValueOnce(compare('yes'))
    const result = await settle([vogue, guardian], [guardian.id])
    expect(result.found.gateResults.map((gate) => gate.reasonCodes)).toEqual([['named_entity_confirmed'], ['named_entity_confirmed']])
    expect(result.placed).toHaveLength(1)
    expect(result.placed[0]).toMatchObject({ candidateId: vogue.id, corroboratedBy: { candidateId: guardian.id, site: 'theguardian.com' } })
    expect(result.placed[0].reasonCodes).toEqual(expect.arrayContaining(['named_person_page_portrait', 'page_names_person_in_part', 'page_portrait_second_site']))
    expect(result.checks).toEqual([{ slidePosition: 1, candidateIds: [vogue.id, guardian.id], sites: ['vogue.in', 'theguardian.com'], verdict: 'same' }])
    // The Guardian's photo passed as itself: it is no page portrait, and gains no note.
    expect(result.match.scores.find((score) => score.candidateId === guardian.id)?.reasonCodes).not.toContain('page_portrait_second_site')
  })

  it('a portrait read as no one (refused as `identity_evidence_unavailable`) gets the same check (staging df982db7)', async () => {
    const rows = JSON.parse(readAsHer(2)).candidates
    rows[0] = { ...rows[0], entities: [], slide_scores: [{ ...rows[0].slide_scores[0], entity_match: 0, named_portrait: 0.9 }] }
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: rows })).mockResolvedValueOnce(compare('yes'))
    const result = await settle([vogue, guardian], [guardian.id])
    expect(result.found.gateResults.find((gate) => gate.candidateId === vogue.id)).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
    expect(result.placed[0]).toMatchObject({ candidateId: vogue.id, corroboratedBy: { candidateId: guardian.id } })
    expect(result.match.gateResults.find((gate) => gate.candidateId === vogue.id)).toMatchObject({ passed: true, reasonCodes: ['named_person_page_portrait', 'page_names_person_in_part'] })
    expect(result.placed[0].reasonCodes).not.toContain('identity_evidence_unavailable')
  })

  it.each([
    ['a reading that could be someone else\'s name ("Mita")', { entities: ['Mita'] }, {}],
    ['a page of another, named occasion', {}, { pageText: 'Rupa at the Filmfare Awards ceremony | Vogue India' }],
  ])('a face read as no one is never taken up with %s (review)', async (_, rowOver, pageOver) => {
    const rows = JSON.parse(readAsHer(2)).candidates
    rows[0] = { ...rows[0], entities: [], ...rowOver, slide_scores: [{ ...rows[0].slide_scores[0], entity_match: 0, named_portrait: 0.9 }] }
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: rows }))
    const req = requirement({ storyEntities: ['Rupa Biswas Sen', 'Mita Sen', 'Disco Jazz'], entityKinds: { 'rupa biswas sen': 'person', 'mita sen': 'person', 'disco jazz': 'other' } })
    const result = await settle([{ ...vogue, ...pageOver }, guardian], [guardian.id], req)
    expect(result.placed).toEqual([])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('a refused take-up keeps its gate\'s own reason on record (review)', async () => {
    const rows = JSON.parse(readAsHer(2)).candidates
    rows[0] = { ...rows[0], entities: [], slide_scores: [{ ...rows[0].slide_scores[0], entity_match: 0, named_portrait: 0.9 }] }
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: rows })).mockResolvedValueOnce(compare('no'))
    const result = await settle([vogue, guardian], [guardian.id])
    expect(result.match.gateResults.find((gate) => gate.candidateId === vogue.id)).toMatchObject({ passed: false })
    expect(result.match.gateResults.find((gate) => gate.candidateId === vogue.id)?.reasonCodes).toEqual(expect.arrayContaining(['identity_evidence_unavailable', 'page_portrait_not_corroborated']))
  })

  it('a face refused for anything else is never taken up', async () => {
    const rows = JSON.parse(readAsHer(2)).candidates
    rows[0] = { ...rows[0], entities: ['Mita Sen'], slide_scores: [{ ...rows[0].slide_scores[0], entity_match: 0 }] }
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: rows }))
    const result = await settle([vogue, guardian], [guardian.id])
    expect(result.placed).toEqual([])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it.each([['different people', 'no'], ['unsure', 'unsure']] as const)('refused when the faces are judged %s', async (_, answer) => {
    visionMock.mockResolvedValueOnce(readAsHer(2)).mockResolvedValueOnce(compare(answer))
    const result = await settle([vogue, guardian], [guardian.id])
    expect(result.placed).toEqual([])
    expect(result.match.gateResults.find((gate) => gate.candidateId === vogue.id)).toMatchObject({ passed: false })
    expect(result.match.gateResults.find((gate) => gate.candidateId === vogue.id)?.reasonCodes).toContain('page_portrait_not_corroborated')
  })

  it('two pages that each call her only "Rupa" never confirm each other: refused, nothing compared', async () => {
    visionMock.mockResolvedValueOnce(readAsHer(2))
    const result = await settle([vogue, jazzapedia], [])
    expect(result.placed).toEqual([])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('a page that names her in full is judged as before: no page portrait, nothing compared', async () => {
    visionMock.mockResolvedValueOnce(readAsHer(1))
    const result = await settle([guardian], [])
    expect(result.placed.map((entry) => entry.candidateId)).toEqual([guardian.id])
    expect(result.placed[0].reasonCodes).not.toContain('named_person_page_portrait')
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('never instead of a photo the desk places outright: a page naming her in full wins, nothing compared (review)', async () => {
    const fullName = { id: 'visual-search-image-google-1-3', imageUrl: 'https://c.ndtvimg.com/rupa.jpg', sourceUrl: 'https://www.ndtv.com/rupa-biswas-sen-on-aaj-shanibar', outlet: 'NDTV', pageText: 'Rupa Biswas Sen On Her Song Aaj Shanibar' }
    visionMock.mockResolvedValueOnce(readAsHer(2))
    const result = await settle([vogue, fullName], [])
    expect(result.placed.map((entry) => entry.candidateId)).toEqual([fullName.id])
    expect(result.match.scores.flatMap((score) => score.reasonCodes)).not.toContain('page_names_person_in_part')
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('confirms no one itself: a page portrait that confirmed it still needs its own second site (review)', async () => {
    // Worldwide FM's portrait: no name read off it, its page names her in full (an ENG-2444 page portrait).
    const worldwide = { id: 'visual-search-image-google-1-5', imageUrl: 'https://cdn.worldwidefm.net/rupa.jpg', sourceUrl: 'https://www.worldwidefm.net/episode/rupa-biswas-sen', outlet: 'Worldwide FM', pageText: 'Rupa Biswas Sen | Worldwide FM' }
    const rows = JSON.parse(readAsHer(2)).candidates
    rows[1] = { ...rows[1], entities: [], slide_scores: [{ ...rows[1].slide_scores[0], entity_match: 0 }] }
    visionMock.mockResolvedValueOnce(JSON.stringify({ candidates: rows })).mockResolvedValueOnce(compare('yes'))
    const candidates = [vogue, worldwide]
    const match = await matchCarouselImages(slides, candidates, [requirement()], { portraits: true })
    expect(match.gateResults.find((gate) => gate.candidateId === worldwide.id)?.reasonCodes).toEqual(['named_person_page_portrait'])
    // The deal places Vogue (Worldwide FM's photo is refused for something else): Worldwide FM confirms it.
    const settled = await settlePagePortraits({ match, candidates, requirements: [requirement()], place: dealer(candidates, [worldwide.id]) })
    expect(dealer(candidates, [worldwide.id])(settled.match)[0]).toMatchObject({ candidateId: vogue.id, corroboratedBy: { candidateId: worldwide.id } })
    const theirs = settled.match.scores.find((score) => score.candidateId === worldwide.id)!
    expect(theirs.reasonCodes).not.toContain('page_portrait_second_site')
    expect(theirs.reasonCodes).toContain('page_portrait_not_corroborated')
  })

  it('a photo any slide\'s gate found shows someone else never confirms it (review)', async () => {
    visionMock.mockResolvedValueOnce(readAsHer(2))
    const match = await matchCarouselImages(slides, [vogue, guardian], [requirement()], { portraits: true })
    const marked = { ...match, gateResults: [...match.gateResults, { slidePosition: 2, candidateId: guardian.id, kind: 'named_person' as const, passed: false, reasonCodes: ['depicts_different_person_than_named'] }] }
    const settled = await settlePagePortraits({ match: marked, candidates: [vogue, guardian], requirements: [requirement()], place: dealer([vogue, guardian], [guardian.id]) })
    expect(dealer([vogue, guardian], [guardian.id])(settled.match)).toEqual([])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a slide about one event (its photo must be of it)', { requiresExactEvent: true }],
    ['a slide naming two people', { identityEntities: ['Rupa Biswas Sen', 'Mita Sen'], storyEntities: ['Rupa Biswas Sen', 'Mita Sen'], entityKinds: { 'rupa biswas sen': 'person', 'mita sen': 'person' } }],
  ])('never on %s', async (_, over) => {
    visionMock.mockResolvedValueOnce(readAsHer(2))
    const result = await settle([vogue, guardian], [guardian.id], requirement(over))
    expect(result.match.scores.flatMap((score) => score.reasonCodes)).not.toContain('page_names_person_in_part')
  })
})
