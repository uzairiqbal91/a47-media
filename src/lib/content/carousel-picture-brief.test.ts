import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (original) => ({
  ...(await original<typeof import('@/lib/ai/openrouter')>()),
  callOpenRouterWithFinishReason: (...args: unknown[]) => mocks.call(...args),
}))

import {
  applyPictureBriefs,
  CAROUSEL_PICTURE_BRIEF_TAG,
  cleanBriefQuery,
  PICTURE_BRIEF_NAMES_PERSON_CODE,
  nameInStory,
  planCarouselPictureBriefs,
  readPictureBriefs,
  samePerson,
  storySpelling,
  type PictureBrief,
} from '@/lib/content/carousel-picture-brief'
import { evaluateCarouselSubjectGate, takesPortraitForEvent, type CarouselSubjectRequirement } from '@/lib/content/carousel-subject-requirement'
import { checkPictureBrief } from '@/lib/content/carousel-picture-eval'

const slides = [
  { position: 1, headline: 'A 44-year-old Bengali disco song finds new listeners in GTA 6', body: "Rupa Biswas Sen's Aaj Shanibar is playing inside the game." },
  { position: 2, headline: 'Disco meets the sarod', body: 'The track brings disco and funk together with the sarod.' },
  { position: 3, headline: 'Sen welcomes a younger audience', body: 'Sen said the response was overwhelming.' },
  { position: 4, headline: 'Your turn to pick the soundtrack', body: 'Tell us below' },
]
const story = slides.map((slide) => `${slide.headline} ${slide.body}`).join(' ')

describe('ENG-2443 — a picture brief for every slide', () => {
  it('keeps only people the story names: the whole name, or every telling word of it', () => {
    expect(nameInStory('Rupa Biswas Sen', story)).toBe(true)
    expect(nameInStory('MS Dhoni', 'Watching Dhoni bat in Bangladesh')).toBe(true)
    expect(nameInStory('Sultan Al Qasimi', 'Sheikh Dr Sultan bin Mohammed Al Qasimi directed the payment')).toBe(true)
    expect(nameInStory('Aashish Khan', story)).toBe(false)
    expect(nameInStory('Amartya Sen', story)).toBe(false)
    // Review: a relative, or another ruler who shares one word, is not the story's person.
    expect(nameInStory('Arjun Tendulkar', 'Sachin Tendulkar paid tribute to MS Dhoni')).toBe(false)
    expect(nameInStory('Sakshi Dhoni', 'Sachin Tendulkar paid tribute to MS Dhoni')).toBe(false)
    expect(nameInStory('Sheikh Mohammed', 'Sheikh Dr Sultan bin Mohammed Al Qasimi directed the payment')).toBe(false)
  })

  it('tells the same person from a namesake', () => {
    expect(samePerson('Sultan bin Mohammed Al Qasimi', 'Sheikh Dr Sultan bin Mohammed Al Qasimi')).toBe(true)
    expect(samePerson('Sourav Ganguly', 'Sourav Ganguly')).toBe(true)
    expect(samePerson('Arjun Tendulkar', 'Sachin Tendulkar')).toBe(false)
  })

  it('takes a dropped person out of the subject and the searches, keeping searches for the story\'s own people', () => {
    const sharjah = [{ position: 1, headline: 'Payment ordered', body: 'Sheikh Dr Sultan bin Mohammed Al Qasimi directed the payment.' }]
    const [brief] = readPictureBriefs([{
      position: 1,
      kind: 'person',
      subject: 'Sheikh Mohammed and Sheikh Dr Sultan bin Mohammed Al Qasimi',
      people: ['Sheikh Mohammed', 'Sheikh Dr Sultan bin Mohammed Al Qasimi'],
      queries: ['Sultan bin Mohammed Al Qasimi', 'Sheikh Mohammed bin Rashid', 'sultan bin mohammed al qasimi'],
    }], sharjah, sharjah[0].body)
    expect(brief.people).toEqual(['Sheikh Dr Sultan bin Mohammed Al Qasimi'])
    expect(brief.subject).toBe('someone and Sheikh Dr Sultan bin Mohammed Al Qasimi')
    // The search for the dropped man goes; the repeat in other letter case is one search.
    expect(brief.queries).toEqual(['Sultan bin Mohammed Al Qasimi'])
  })

  it('cleans searches to 2–8 plain words', () => {
    expect(cleanBriefQuery('  "GTA 6" gameplay screenshot! ')).toBe('GTA 6 gameplay screenshot')
    expect(cleanBriefQuery('Dhoni')).toBeNull()
    expect(cleanBriefQuery('one two three four five six seven eight nine')).toBeNull()
  })

  it('reads a reply: unknown slides dropped, outside names removed, end cards emptied, repeats marked, a bare list accepted', () => {
    const briefs = readPictureBriefs([
      { position: 1, kind: 'PERSON', subject: 'Rupa Biswas Sen', people: ['Rupa Biswas Sen'], occasion: null, occasionRequired: true, queries: ['Rupa Biswas Sen portrait', 'x'] },
      { position: 2, kind: 'person', subject: 'Aashish Khan playing the sarod', people: ['Aashish Khan'], queries: ['Aashish Khan sarod'] },
      { position: 3, kind: 'person', subject: 'rupa biswas sen', people: ['Rupa Biswas Sen'], occasion: 'this week', occasionRequired: true, queries: [] },
      { position: 4, kind: 'none', subject: null, people: ['Rupa Biswas Sen'], queries: ['follow us'] },
      { position: 9, kind: 'person', subject: 'not asked' },
    ], slides, story)
    expect(briefs.map((brief) => brief.position)).toEqual([1, 2, 3, 4])
    expect(briefs[0]).toMatchObject({ kind: 'person', people: ['Rupa Biswas Sen'], occasion: null, occasionRequired: false, queries: ['Rupa Biswas Sen portrait'] })
    // The model's own musician is not the story's: the slide is a scene of the sarod being played, searched without him.
    expect(briefs[1]).toMatchObject({ kind: 'scene', people: [], subject: 'someone playing the sarod', queries: [] })
    expect(briefs[2]).toMatchObject({ occasion: 'this week', occasionRequired: true, repeatOf: 1 })
    expect(briefs[3]).toMatchObject({ kind: 'none', subject: '', people: [], queries: [], occasion: null })
  })

  it('says which field was wrong when the reply is not a brief, and says so plainly when it is empty', () => {
    expect(() => readPictureBriefs({ slides: [{ position: 'one' }] }, slides, story)).toThrow(/slides\.0\.position/)
    expect(() => readPictureBriefs(null, slides, story)).toThrow('brief reply was empty')
  })

  it('checks a brief against the test set the way the eval script does', () => {
    const [brief] = readPictureBriefs([{ position: 2, kind: 'object', subject: 'a phone mast', queries: ['radio tower'] }], slides, story)
    expect(checkPictureBrief(brief, { kinds: ['scene'], subjectHasAny: ['sarod'], subjectHasNone: ['mast'] })).toEqual([
      'kind "object", expected scene',
      'subject mentions none of sarod',
      'subject is a stand-in ("mast")',
    ])
    expect(checkPictureBrief(undefined, {})).toEqual(['no brief for this slide'])
    // Review: a namesake is not a forbidden person.
    const dhoni = [{ position: 1, headline: 'Sachin Tendulkar pays tribute to MS Dhoni', body: '' }]
    const [both] = readPictureBriefs([{ position: 1, kind: 'person', subject: 'Sachin Tendulkar and MS Dhoni', people: ['Sachin Tendulkar', 'MS Dhoni'] }], dhoni, dhoni[0].headline)
    expect(checkPictureBrief(both, { mustNotName: ['Arjun Tendulkar'], mustName: ['Dhoni'] })).toEqual([])
    expect(checkPictureBrief(both, { mustNotName: ['Sachin Tendulkar'] })).toEqual(['names Sachin Tendulkar'])
  })

  describe('the model call', () => {
    const key = process.env.OPENROUTER_API_KEY
    beforeEach(() => {
      vi.clearAllMocks()
      process.env.OPENROUTER_API_KEY = 'test'
    })
    afterEach(() => {
      if (key === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = key
    })

    it('sends the story, its sources and every slide in one tagged call', async () => {
      mocks.call.mockResolvedValueOnce({ finishReason: 'stop', content: JSON.stringify({ slides: [{ position: 1, kind: 'person', subject: 'Rupa Biswas Sen', people: ['Rupa Biswas Sen'], queries: ['Rupa Biswas Sen portrait'] }] }) })
      const result = await planCarouselPictureBriefs({ articleTitle: 'Bengali disco hit in GTA 6', slides, sources: [{ title: 'Gulf News story', url: 'https://gulfnews.com/x' }] })
      expect(result.status).toBe('completed')
      expect(result.briefs).toHaveLength(1)
      const [, prompt, options] = mocks.call.mock.calls[0] as [string, string, { tag: string }]
      expect(options.tag).toBe(CAROUSEL_PICTURE_BRIEF_TAG)
      expect(prompt).toContain('Gulf News story (https://gulfnews.com/x)')
      expect(prompt).toContain('Disco meets the sarod')
    })

    it('fails open: no key, a cut-off reply or an unreadable one give no briefs', async () => {
      delete process.env.OPENROUTER_API_KEY
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'skipped', briefs: [] })
      process.env.OPENROUTER_API_KEY = 'test'
      mocks.call.mockResolvedValueOnce({ finishReason: 'length', content: '{' })
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', briefs: [] })
      mocks.call.mockRejectedValueOnce(new Error('timeout'))
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides })).toMatchObject({ status: 'failed', error: 'timeout' })
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides: [] })).toMatchObject({ status: 'skipped' })
    })

    it('ENG-2444 — is not asked near the render\'s deadline', async () => {
      mocks.call.mockClear()
      expect(await planCarouselPictureBriefs({ articleTitle: 't', slides, deadlineAt: Date.now() + 60_000 })).toMatchObject({ status: 'skipped', briefs: [] })
      expect(mocks.call).not.toHaveBeenCalled()
    })
  })
})

describe('ENG-2444 — a person brief decides who a slide\'s photo shows', () => {
  const storyEntities = ['MS Dhoni', 'Sachin Tendulkar', 'Sourav Ganguly', 'Bangladesh']
  // Production Dhoni carousel, slide 2: the words read as Ganguly, with the tour's own photo required.
  const slide2: CarouselSubjectRequirement = {
    position: 2,
    kind: 'named_person',
    protectedEntities: ['Sourav Ganguly', 'Bangladesh'],
    personEntities: ['Sourav Ganguly'],
    identityEntities: ['Sourav Ganguly'],
    wordsPersonNames: ['Sourav Ganguly'],
    storyEntities,
    requiresExactEvent: true,
    eventLabel: 'tour',
    reasonCodes: ['requires_named_person_photo', 'requires_exact_event_photo'],
  }
  // Slide 3: read as generic (a notebook came of it).
  const slide3: CarouselSubjectRequirement = {
    position: 3,
    kind: 'generic',
    protectedEntities: [],
    personEntities: [],
    identityEntities: [],
    storyEntities,
    requiresExactEvent: false,
    reasonCodes: ['entity_not_corroborated_by_research', 'generic_imagery_permitted'],
  }
  const brief = (position: number, extra: Partial<PictureBrief> = {}): PictureBrief => ({
    position,
    kind: 'person',
    subject: 'young MS Dhoni batting for India',
    people: ['MS Dhoni'],
    because: 'the power-hitting Sachin spotted',
    occasion: "India's 2004 tour of Bangladesh",
    occasionRequired: false,
    queries: ['MS Dhoni batting India 2004'],
    ...extra,
  })
  const none = { notedPositions: new Set<number>() }
  const photoOf = (name: string) => ({
    candidateId: 'web-1',
    analysis: { entities: [name], subjects: ['a batsman playing a shot'], depictsIdentifiablePeople: true, prominentPeople: 1 },
    score: { entityMatch: 0.9, sameEvent: false },
  })

  it('review: a brief only lifts the need for the occasion\'s own photo, never adds one the desk was not told about', () => {
    const [lifted] = applyPictureBriefs([slide2], new Map([[2, brief(2, { occasionRequired: false })]]), none)
    expect(lifted.requiresExactEvent).toBe(false)
    const [notAdded] = applyPictureBriefs([slide3], new Map([[3, brief(3, { occasionRequired: true })]]), none)
    expect(notAdded.requiresExactEvent).toBe(false)
    expect(notAdded.reasonCodes).not.toContain('requires_exact_event_photo')
  })

  it('review: one name per person, the slide\'s own fullest spelling of them', () => {
    const words: CarouselSubjectRequirement = { ...slide3, kind: 'named_person', personEntities: ['Dhoni'], identityEntities: ['Dhoni'], wordsPersonNames: ['Dhoni'] }
    const [requirement] = applyPictureBriefs([words], new Map([[3, brief(3, { people: ['MS Dhoni'] })]]), none)
    expect(requirement.personEntities).toEqual(['Dhoni'])
    expect(requirement.identityEntities).toEqual(['Dhoni'])
    const ruler: CarouselSubjectRequirement = { ...slide3, kind: 'named_person', personEntities: ['Sheikh Dr Sultan bin Mohammed Al Qasimi'], identityEntities: ['Sheikh Dr Sultan bin Mohammed Al Qasimi'] }
    const [sharjah] = applyPictureBriefs([ruler], new Map([[3, brief(3, { people: ['Sultan Al Qasimi'] })]]), none)
    expect(sharjah.personEntities).toEqual(['Sheikh Dr Sultan bin Mohammed Al Qasimi'])
  })

  it('Dhoni slide 2: Ganguly and the exact tour give way to Dhoni from any occasion', () => {
    const [requirement] = applyPictureBriefs([slide2], new Map([[2, brief(2)]]), none)
    expect(requirement).toMatchObject({
      kind: 'named_person',
      personEntities: ['MS Dhoni'],
      identityEntities: ['MS Dhoni'],
      protectedEntities: ['Bangladesh', 'MS Dhoni'],
      requiresExactEvent: false,
      eventLabel: undefined,
    })
    expect(requirement.wordsPersonNames).toBeUndefined()
    expect(requirement.storyEntities).toEqual(storyEntities)
    expect(requirement.reasonCodes).toEqual(['requires_named_person_photo', PICTURE_BRIEF_NAMES_PERSON_CODE])
    expect(takesPortraitForEvent(requirement)).toBe(false)
    // A photo of Dhoni from another day passes; one of Ganguly is now someone else.
    expect(evaluateCarouselSubjectGate({ requirement, ...photoOf('MS Dhoni') })).toMatchObject({ passed: true })
    expect(evaluateCarouselSubjectGate({ requirement, ...photoOf('Sourav Ganguly') })).toMatchObject({ passed: false })
    expect(evaluateCarouselSubjectGate({ requirement: slide2, ...photoOf('MS Dhoni') })).toMatchObject({ passed: false })
  })

  it('a brief that needs the occasion keeps the exact-event photo', () => {
    const [requirement] = applyPictureBriefs([slide2], new Map([[2, brief(2, { occasionRequired: true })]]), none)
    expect(requirement).toMatchObject({ personEntities: ['MS Dhoni'], requiresExactEvent: true, eventLabel: 'tour' })
    expect(requirement.reasonCodes).toEqual(['requires_named_person_photo', 'requires_exact_event_photo', PICTURE_BRIEF_NAMES_PERSON_CODE])
  })

  it('a generic slide becomes a named-person slide for the brief\'s person', () => {
    const [requirement] = applyPictureBriefs([slide3], new Map([[3, brief(3, { people: ['MS Dhoni', 'Sachin Tendulkar'] })]]), none)
    expect(requirement).toMatchObject({
      kind: 'named_person',
      personEntities: ['MS Dhoni', 'Sachin Tendulkar'],
      identityEntities: ['MS Dhoni', 'Sachin Tendulkar'],
      protectedEntities: ['MS Dhoni', 'Sachin Tendulkar'],
      requiresExactEvent: false,
    })
    expect(requirement.reasonCodes).toEqual(['entity_not_corroborated_by_research', 'requires_named_person_photo', PICTURE_BRIEF_NAMES_PERSON_CODE])
  })

  it('never a slide the operator asked about, never another kind of brief, never with no briefs', () => {
    const requirements = [slide2, slide3]
    expect(applyPictureBriefs(requirements, new Map([[2, brief(2)]]), { notedPositions: new Set([2]) })).toEqual(requirements)
    for (const kind of ['work', 'object', 'place', 'event', 'scene', 'abstract', 'none'] as const) {
      expect(applyPictureBriefs(requirements, new Map([[2, brief(2, { kind })], [3, brief(3, { kind })]]), none)).toEqual(requirements)
    }
    expect(applyPictureBriefs(requirements, new Map([[3, brief(3, { people: [] })]]), none)).toEqual(requirements)
    // A failed or skipped brief gives no briefs: every requirement as derived.
    const same = applyPictureBriefs(requirements, new Map(), none)
    expect(same[0]).toBe(slide2)
    expect(same[1]).toBe(slide3)
  })
})

describe('ENG-2444 review — the story\'s own spelling of a briefed name', () => {
  it('keeps the story\'s form when the brief only adds titles, never pairs a different person', () => {
    const known = ['Sultan bin Mohammed Al Qasimi', 'Mohammed bin Rashid']
    expect(storySpelling('Sheikh Dr Sultan bin Mohammed Al Qasimi', known)).toBe('Sultan bin Mohammed Al Qasimi')
    expect(storySpelling('Hamdan bin Mohammed bin Rashid', known)).toBe('Hamdan bin Mohammed bin Rashid')
    expect(storySpelling('MS Dhoni', known)).toBe('MS Dhoni')
  })
})
