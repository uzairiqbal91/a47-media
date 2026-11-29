import { beforeEach, describe, expect, it, vi } from 'vitest'

const visionMock = vi.fn()
const photoMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVisionWithFinishReason: async (...args: unknown[]) => ({ content: await visionMock(...args), finishReason: 'stop', model: 'stub' }),
  }
})
vi.mock('@/lib/content/source-photo-validation', () => ({
  fetchUsableSourcePhoto: (...args: unknown[]) => photoMock(...args),
}))

import { deskPick, STORY_PHOTO_ID } from '@/lib/clip-reel/styled-photo'
import { MIN_IMAGE_MATCH_SCORE, matchCarouselImages, type CarouselImageCandidate } from './carousel-image-matcher'
import { rightPersonCheck, type MeasuredCandidate } from './carousel-photo-desk'
import { ARTICLE_PAGE_NAMES_PERSON, deriveCarouselSubjectRequirements, NAME_ONLY_ON_OBJECT_IN_FRAME, PERSON_NAMED_BY_SHORT_NAME } from './carousel-subject-requirement'
import { PERSON_CHECK_CODES } from './no-photo-picture-subject'
import { primarySourcePhotoRow } from './source-image'

beforeEach(() => {
  visionMock.mockReset()
  photoMock.mockReset()
  photoMock.mockResolvedValue(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="810"><rect width="1440" height="810" fill="#777"/></svg>'))
})

// Production reel 4b2dd356 (30 Nov): the Tua Tagovailoa styled Reel, its page and the article's own photo as the reel builds them.
const slide = { position: 1, headline: 'Falcons Release Tua Tagovailoa', body: 'Atlanta released Tua Tagovailoa after talks with his representatives. He made one regular-season appearance after an oblique injury.' }
// The reel's four cited sources, and the classifier's real answer for their names (30 Nov). With no classifier, "Atlanta
// Falcons" reads as one of the story's people.
const SOURCE_TITLES = ['3 best landing spots for Tua Tagovailoa to resurrect his NFL career', 'Falcons release QB Tua Tagovailoa after agreeing to part ways | Latest NFL News, Analysis & Updates | NFL.com', 'Falcons release veteran QB Tua Tagovailoa - ESPN', 'Atlanta Falcons release QB Tua Tagovailoa']
const KINDS = { 'tua tagovailoa': 'person', 'falcons release tua tagovailoa': 'other', 'qb tua tagovailoa': 'person', 'latest nfl news': 'other', 'atlanta falcons': 'organization' } as const
const reelInput = { articleTitle: slide.headline, articleSummary: slide.body, slides: [slide], verifiedSources: SOURCE_TITLES.map((title) => ({ title })) }
const requirements = deriveCarouselSubjectRequirements({ ...reelInput, entityKinds: KINDS })
const unclassified = deriveCarouselSubjectRequirements(reelInput)
const NFLSPINZONE_WORDS = '3 best landing spots for Tua Tagovailoa to resurrect his NFL career — Where might Tua Tagovailoa land after his recent release from the Atlanta Falcons? Are the Steelers a fit?'
const IMAGE = 'https://images2.minutemediacdn.com/image/upload/c_fill,w_1440/images/ReutersImages/mmsport/136/01m8jf2e1awnv7bfgc3s.jpg'
const PAGE = 'https://nflspinzone.com/3-best-landing-spots-for-tua-tagovailoa-to-resurrect-his-nfl-career-01m8jevf8f2f'

const storyPhoto = (pageText: string | undefined = NFLSPINZONE_WORDS, id = STORY_PHOTO_ID): CarouselImageCandidate => ({
  ...primarySourcePhotoRow(IMAGE, { url: PAGE, title: '3 best landing spots for Tua Tagovailoa', source_name: 'nflspinzone.com' }, pageText ? [{ sourceUrl: PAGE, imageUrl: IMAGE, pageText }] : []),
  id,
})

/** The matcher's reading in production: a sharp portrait, the face guessed as Marcus Mariota, scored low for it. */
const reply = (row: Record<string, unknown> = {}) => JSON.stringify({
  candidates: [{
    candidate_index: 0,
    visual_summary: 'Close-up of Marcus Mariota smiling in a white Atlanta Falcons jersey with Hard Rock Stadium illuminated in the background.',
    subjects: ['quarterback smiling'],
    entities: ['Marcus Mariota', 'Atlanta Falcons', 'Hard Rock Stadium'],
    object_text: ['Atlanta Falcons', 'Hard Rock Stadium'],
    depicts_identifiable_people: true,
    prominent_people: 1,
    text_density: 0.02,
    editorial_photo: true,
    crop_suitability: 0.85,
    slide_scores: [{ slide_position: 1, semantic_relevance: 0.38, entity_match: 0, same_event: false, rationale: 'Shows Marcus Mariota, not Tua Tagovailoa.' }],
    ...row,
  }],
})

const run = (candidate: CarouselImageCandidate, reqs = requirements, slides = [slide]) => matchCarouselImages(slides, [candidate], reqs)

describe('ENG-2478 — the story\'s own article page names the person in full: the page wins over the face guess', () => {
  it('the reel\'s page names Tua Tagovailoa', () => {
    expect(requirements[0].kind).toBe('named_person')
    expect(requirements[0].identityEntities).toEqual(['Tua Tagovailoa'])
  })

  it('marks the story\'s own scraped photo as the article photo, and the reel reads "Atlanta Falcons" as a story person', () => {
    expect(storyPhoto().storyPhoto).toBe(true)
    expect(unclassified[0].storyEntities).toContain('Atlanta Falcons')
  })

  it('passes it when the only names read are lettering in the frame (the jersey, the stadium sign)', async () => {
    visionMock.mockResolvedValue(reply({ entities: ['Hard Rock Stadium', 'Atlanta Falcons'], object_text: ['Hard Rock Stadium', 'Atlanta Falcons'] }))
    const result = await run(storyPhoto())
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
  })

  it('passes the nflspinzone Reuters portrait though the matcher read "Marcus Mariota", raised to the bar', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await run(storyPhoto())
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
    expect(result.scores[0].totalScore).toBe(MIN_IMAGE_MATCH_SCORE)
    expect(result.scores[0].reasonCodes).toContain(ARTICLE_PAGE_NAMES_PERSON)
    expect(result.assignments).toHaveLength(1)
  })

  it('the reel\'s desk picks it, unheld (the right-person check agrees)', async () => {
    visionMock.mockResolvedValue(reply())
    const candidate = storyPhoto()
    const match = await run(candidate)
    const measured = new Map<string, MeasuredCandidate>([[candidate.id, { bytes: Buffer.alloc(0), measurement: { width: 1440, height: 810, dhash: 'edefcc9e96161f16/fffebfffffffffff', sharpness: 260, sharpnessByWindow: { '1080x720': 260 }, window: { width: 1080, height: 720 }, coverScale: 0.89 } }]])
    const picked = deskPick({ slide, match, candidates: [candidate], measured, requirements })
    expect(picked?.candidateId).toBe(STORY_PHOTO_ID)
    expect(PERSON_CHECK_CODES).not.toContain(ARTICLE_PAGE_NAMES_PERSON)
  })

  it('passes it too when the matcher reads no name off the face (the 30 Nov re-run), unheld', async () => {
    visionMock.mockResolvedValue(reply({ entities: ['Hard Rock Stadium'], slide_scores: [{ slide_position: 1, semantic_relevance: 0.9, entity_match: 0.8, same_event: false, rationale: 'A portrait.' }] }))
    const result = await run(storyPhoto())
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
    expect(result.scores[0].articlePageLift).toBeUndefined()
    expect(result.assignments).toHaveLength(1)
  })

  it('a found photo read as no one is still refused (ENG-2444 page portraits keep their own rules)', async () => {
    visionMock.mockResolvedValue(reply({ entities: [] }))
    const result = await run({ ...storyPhoto(), id: 'web-1' })
    expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
  })

  it('a carousel\'s own article photo (verified-source-image-1) gets the same rule', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await run(storyPhoto(undefined, 'verified-source-image-1'))
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
  })

  it('a carousel\'s page naming another person the classifier placed is refused; a team it placed is not', async () => {
    const kinds = { 'tua tagovailoa': 'person', 'kirk cousins': 'person', 'atlanta falcons': 'organization' } as const
    const both = { ...slide, body: `${slide.body} Kirk Cousins stays the starter for the Atlanta Falcons.` }
    const reqs = deriveCarouselSubjectRequirements({ articleTitle: both.headline, articleSummary: both.body, slides: [both], verifiedSources: [], entityKinds: kinds })
    visionMock.mockResolvedValue(reply())
    expect((await run(storyPhoto(), reqs, [both])).gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
    visionMock.mockResolvedValue(reply())
    expect((await run(storyPhoto(`${NFLSPINZONE_WORDS} Kirk Cousins stays the starter.`), reqs, [both])).gateResults[0].passed).toBe(false)
  })

  it('a title-case headline still names him in full ("… Tua Tagovailoa After …")', async () => {
    visionMock.mockResolvedValue(reply())
    const result = await run(storyPhoto('Best Landing Spots for Tua Tagovailoa After His Release From Atlanta'))
    expect(result.gateResults[0]).toMatchObject({ passed: true, reasonCodes: [ARTICLE_PAGE_NAMES_PERSON] })
  })

  describe('unchanged', () => {
    it('a cited source\'s other photo, and a web photo, still need the matcher to confirm the person', async () => {
      for (const candidate of [
        { ...storyPhoto(), storyPhoto: undefined, id: 'source-2' },
        { ...storyPhoto(), id: 'web-1' },
      ]) {
        visionMock.mockResolvedValue(reply())
        const result = await run(candidate)
        expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
        expect(result.scores[0].totalScore).toBeLessThan(MIN_IMAGE_MATCH_SCORE)
      }
    })

    it('a page naming him only in part, or not at all, is refused as before', async () => {
      for (const words of ['Where might Tua land after his release from the Atlanta Falcons?', 'Falcons release their veteran quarterback']) {
        visionMock.mockResolvedValue(reply())
        const result = await run(storyPhoto(words))
        expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
      }
    })

    it('a page naming a longer name, a "Jr" or his father is no page naming him', async () => {
      for (const words of ['Tua Tagovailoa Smith signs with Atlanta', 'Tua Tagovailoa Jr. signs with Atlanta', 'Tua Tagovailoa de Souza signs with Atlanta']) {
        visionMock.mockResolvedValue(reply())
        const result = await run(storyPhoto(words))
        expect(result.gateResults[0].passed).toBe(false)
      }
    })

    it('a face guess of another of the story\'s own people is still refused', async () => {
      const both = { ...slide, body: `${slide.body} Marcus Mariota started in his place.` }
      const reqs = deriveCarouselSubjectRequirements({ articleTitle: both.headline, articleSummary: both.body, slides: [both], verifiedSources: [] })
      visionMock.mockResolvedValue(reply())
      const result = await run(storyPhoto(), reqs, [both])
      expect(result.gateResults[0].passed).toBe(false)
      expect(result.gateResults[0].reasonCodes).not.toContain(ARTICLE_PAGE_NAMES_PERSON)
    })

    it('a page that also names another of the story\'s people is refused', async () => {
      const both = { ...slide, body: `${slide.body} Kirk Cousins stays the starter.` }
      const reqs = deriveCarouselSubjectRequirements({ articleTitle: both.headline, articleSummary: both.body, slides: [both], verifiedSources: [] })
      visionMock.mockResolvedValue(reply())
      const result = await run(storyPhoto(`${NFLSPINZONE_WORDS} Kirk Cousins stays the starter.`), reqs, [both])
      expect(result.gateResults[0].reasonCodes).not.toContain(ARTICLE_PAGE_NAMES_PERSON)
    })

    it('without a classifier, the team\'s name on the page reads as another person\'s and refuses: the safe side', async () => {
      visionMock.mockResolvedValue(reply())
      expect((await run(storyPhoto(), unclassified)).gateResults[0].passed).toBe(false)
    })

    it('a caption board\'s full name the page also gives refuses (review)', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Marcus Mariota'], object_text: ['MARCUS MARIOTA'] }))
      const result = await run(storyPhoto(`${NFLSPINZONE_WORDS} Marcus Mariota will start.`))
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
    })

    it('a page naming another of the story\'s people the classifier never placed refuses (review)', async () => {
      const both = { ...slide, body: `${slide.body} Kirk Cousins stays the starter.` }
      const reqs = deriveCarouselSubjectRequirements({ articleTitle: both.headline, articleSummary: both.body, slides: [both], verifiedSources: [], entityKinds: KINDS })
      visionMock.mockResolvedValue(reply())
      expect((await run(storyPhoto(`${NFLSPINZONE_WORDS} Kirk Cousins stays the starter.`), reqs, [both])).gateResults[0].passed).toBe(false)
    })

    it('a frame of two people is refused, with a face guess or none', async () => {
      visionMock.mockResolvedValue(reply({ prominent_people: 2 }))
      expect((await run(storyPhoto())).gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
      visionMock.mockResolvedValue(reply({ prominent_people: 2, entities: [] }))
      expect((await run(storyPhoto())).gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
    })

    it('a page that also names the face guessed is refused (review)', async () => {
      visionMock.mockResolvedValue(reply())
      const result = await run(storyPhoto(`${NFLSPINZONE_WORDS} Marcus Mariota will start.`))
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
    })

    it('words from the title alone, or another photo\'s page, are no article page', async () => {
      visionMock.mockResolvedValue(reply())
      const titleOnly = { ...primarySourcePhotoRow(IMAGE, { url: PAGE, title: 'Tua Tagovailoa released', source_name: 'nflspinzone.com' }, []), id: STORY_PHOTO_ID }
      expect((await run(titleOnly)).gateResults[0].passed).toBe(false)
    })

    it('lettering alone on a found photo is still refused under its own code (ENG-2471)', async () => {
      visionMock.mockResolvedValue(reply({ entities: ['Marcus Mariota'], object_text: ['MARCUS MARIOTA'] }))
      const result = await run({ ...storyPhoto(), id: 'web-1' })
      expect(result.gateResults[0]).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
    })

    it('a not-a-photo graphic is not raised to the bar', async () => {
      visionMock.mockResolvedValue(reply({ editorial_photo: false }))
      const result = await run(storyPhoto())
      expect(result.scores[0].totalScore).toBeLessThan(MIN_IMAGE_MATCH_SCORE)
      expect(result.assignments).toEqual([])
    })
  })
})

describe('ENG-2478 — the desk\'s right-person check', () => {
  const requirement = requirements[0]
  const analysis = { entities: ['Marcus Mariota'], depictsIdentifiablePeople: true }
  it('passes the article photo the gate passed by its page, not held', () => {
    expect(rightPersonCheck({ requirement, analysis, entityMatch: 0, pageText: NFLSPINZONE_WORDS, articlePageNamesPerson: true })).toEqual({ pass: true, code: ARTICLE_PAGE_NAMES_PERSON })
  })
  it('refuses the same photo without it, as before', () => {
    expect(rightPersonCheck({ requirement, analysis, entityMatch: 0, pageText: NFLSPINZONE_WORDS })).toEqual({ pass: false, code: 'matcher_does_not_confirm_person' })
  })
  it('still needs its page to name the person', () => {
    expect(rightPersonCheck({ requirement, analysis, entityMatch: 0, pageText: 'Falcons release their quarterback', articlePageNamesPerson: true })).toEqual({ pass: false, code: 'page_text_does_not_name_person' })
  })
  it('a short-name match is still held (ENG-2402)', () => {
    expect(PERSON_CHECK_CODES).toContain(PERSON_NAMED_BY_SHORT_NAME)
  })
})
