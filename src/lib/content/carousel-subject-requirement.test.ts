import { describe, expect, it } from 'vitest'
import {
  carouselEntityKey,
  carouselSubjectCandidatePhrases,
  deriveCarouselSubjectRequirements,
  entityNamesAlign,
  evaluateCarouselSubjectGate,
  eventIsPastBackground,
  PAST_EVENT_BACKGROUND,
  foldPersonAliases,
  identityNames,
  isSourceVideoStillCandidate,
  isTitleCaseCopy,
  NAMED_PERSON_PAGE_PORTRAIT,
  NAME_ONLY_ON_OBJECT_IN_FRAME,
  NAMED_PERSON_PORTRAIT,
  properNounPhrases,
  redactProtectedPersonNames,
  textNamesPerson,
  pageAndReadingName,
  readsAsPerson,
  sourceIsAnotherOccasion,
  takesPagePortrait,
  takesPortrait,
  takesPortraitForEvent,
  sourceNamesAnotherOccasion,
  occasionInSource,
  isOccasionSlide,
  PHOTO_FROM_ANOTHER_OCCASION,
  wordsLikenessNames,
  PHOTO_CONTRADICTS_SLIDE,
  PHOTO_SHOWS_WRONG_PLACE,
  QUOTED_SPEAKER_AT_THIS_MOMENT,
  SOURCE_VIDEO_FRAME_UNCONFIRMED,
  SOURCE_VIDEO_FRAME_ON_STORY_SLIDE,
  UNNAMED_PERSON_IN_FRAME,
  withPictureNotePeople,
  PICTURE_NOTE_NAMES_PERSON_CODE,
  type CarouselEntityKind,
  type CarouselSubjectRequirement,
} from './carousel-subject-requirement'

const LOKE_ARTICLE = {
  articleTitle: 'Anthony Loke opens the Penang Sentral transport hub',
  articleSummary:
    'Transport Minister Anthony Loke launched the Penang Sentral terminal on Tuesday, calling it the largest integrated transport hub in northern Malaysia.',
  verifiedSources: [
    {
      title: 'Anthony Loke launches Penang Sentral',
      excerpt: 'Anthony Loke cut the ribbon at the Penang Sentral launch ceremony.',
    },
  ],
}

const requirementFor = (
  overrides: Partial<CarouselSubjectRequirement> = {},
): CarouselSubjectRequirement => ({
  position: 1,
  kind: 'named_person',
  protectedEntities: ['Anthony Loke'],
  storyEntities: ['Anthony Loke', 'Penang Sentral'],
  requiresExactEvent: false,
  reasonCodes: [],
  ...overrides,
})

describe('deriveCarouselSubjectRequirements', () => {
  it('requires a named person when the slide names one the research corroborates', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      ...LOKE_ARTICLE,
      slides: [{ position: 1, headline: 'Anthony Loke opens Penang Sentral' }],
    })
    expect(requirement.kind).toBe('named_person')
    expect(requirement.protectedEntities).toContain('Anthony Loke')
  })

  it('does not protect a name that appears only in slide copy and in no verified source', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Transport hub opens in Penang',
      articleSummary: 'A new integrated terminal began operating this week.',
      verifiedSources: [{ title: 'Penang terminal opens', excerpt: 'The terminal opened Tuesday.' }],
      slides: [{ position: 1, headline: 'Rafizi Ramli opens the terminal' }],
    })
    expect(requirement.protectedEntities).not.toContain('Rafizi Ramli')
    expect(requirement.reasonCodes).toContain('entity_not_corroborated_by_research')
  })

  it('requires an exact event when the copy names an occurrence', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      ...LOKE_ARTICLE,
      slides: [{ position: 2, headline: 'The launch ceremony drew regional operators' }],
    })
    expect(requirement.requiresExactEvent).toBe(true)
    expect(requirement.eventLabel).toBe('ceremony')
    expect(requirement.reasonCodes).toContain('requires_exact_event_photo')
  })

  it('permits generic imagery for a non-person, non-event slide', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Why commuter rail funding keeps slipping',
      articleSummary: 'Analysts say cost inflation outpaces budgeted allocations.',
      slides: [{ position: 3, headline: 'Costs keep outrunning budgets' }],
    })
    expect(requirement.kind).toBe('generic')
    expect(requirement.requiresExactEvent).toBe(false)
    expect(requirement.reasonCodes).toContain('generic_imagery_permitted')
  })

  it('classifies an organization by its marker rather than as a person', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Transport Ministry raises the terminal budget',
      articleSummary: 'The Transport Ministry approved an additional allocation.',
      slides: [{ position: 2, headline: 'Transport Ministry approves the allocation' }],
    })
    expect(requirement.kind).toBe('named_organization_or_place')
    expect(requirement.protectedEntities).toContain('Transport Ministry')
  })

  it('carries the story subject onto the cover even when the cover copy is a teaser', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      ...LOKE_ARTICLE,
      slides: [{ position: 1, headline: 'A new northern gateway opens' }],
    })
    expect(requirement.kind).toBe('named_person')
    expect(requirement.protectedEntities).toContain('Anthony Loke')
  })

  it('does not treat the calendar month March as an exact event', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Budget talks resume in March after the recess',
      articleSummary: 'Lawmakers return in March to debate the allocation.',
      slides: [{ position: 2, headline: 'Talks resume in March' }],
    })
    expect(requirement.requiresExactEvent).toBe(false)
    expect(requirement.eventLabel).toBeUndefined()
  })

  it('does not copy an event noun from the article title onto later generic slides', () => {
    const requirements = deriveCarouselSubjectRequirements({
      articleTitle: 'Jensen Huang keynote at GTC outlines new chips',
      articleSummary: 'NVIDIA CEO Jensen Huang described the next architecture.',
      verifiedSources: [{
        title: 'Huang keynote sets NVIDIA roadmap',
        excerpt: 'Jensen Huang spoke for two hours.',
      }],
      slides: [
        { position: 1, headline: 'Jensen Huang outlines the next chip' },
        { position: 3, headline: 'Costs keep outrunning budgets' },
      ],
    })
    expect(requirements[1].kind).toBe('generic')
    expect(requirements[1].requiresExactEvent).toBe(false)
  })

  it('does not treat this March as a protest march', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Budget talks resume this March after the recess',
      articleSummary: 'Lawmakers return this March to debate the allocation.',
      slides: [{ position: 2, headline: 'Talks resume this March' }],
    })
    expect(requirement.requiresExactEvent).toBe(false)
    expect(requirement.eventLabel).toBeUndefined()
  })

  it('classifies unmarked landmark names as places, not people', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Floods hit Kuala Lumpur overnight',
      articleSummary: 'Kuala Lumpur recorded overnight rainfall.',
      slides: [{ position: 1, headline: 'Kuala Lumpur records overnight rain' }],
    })
    expect(requirement.kind).toBe('named_organization_or_place')
    expect(requirement.protectedEntities).toContain('Kuala Lumpur')
  })

  it('includes excerpt-only names in the story entity set', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Chipmaker lifts the annual forecast',
      articleSummary: 'The company raised its outlook after strong data-center sales.',
      verifiedSources: [{
        title: 'Chipmaker lifts forecast',
        excerpt: 'Chief executive Jensen Huang said demand remains ahead of supply.',
      }],
      slides: [{ position: 2, headline: 'Demand remains ahead of supply' }],
    })
    expect(requirement.storyEntities.some((entity) => /jensen|huang/i.test(entity))).toBe(true)
  })
})

describe('ENG-889 — two readings of a name: the photo gate reads wide, the figure ban reads confirmed', () => {
  // Prod, 20–28 Sep: 200 of 205 carousels had a `named_person` slide. These are phrases prod
  // protected as PEOPLE, each of which banned every human figure from its piece's pictures.
  const FALSE_PEOPLE: Array<[string, CarouselEntityKind]> = [
    ['WhatsApp Share', 'other'],
    ['Google Copy Link Share', 'other'],
    ['Prayer Times', 'other'],
    ['UAE Cabinet', 'organization'],
    ['Abu Dhabi', 'place'],
    ['Saudi Arabia', 'place'],
    ['MENA Fintech Funding', 'other'],
    ['Anthropic Revenue Run-Rate Approaching', 'other'],
    ['Al Yalayis', 'place'],
    ['Jumeirah Golf Estates', 'place'],
    ['Mohamed Bin Zayed City', 'place'],
    ['Passenger Launch Expands', 'other'],
  ]
  /** Nothing about these phrases says "place" to a word list; only the classifier knows. */
  const ONLY_THE_MODEL_KNOWS = new Set(['Anthropic Revenue Run-Rate Approaching', 'Al Yalayis', 'Passenger Launch Expands'])
  // The review's misses: real people a strict word list does not know.
  const REAL_PEOPLE: Array<[string, string]> = [
    ['Shaheen Afridi', 'Shaheen Afridi takes five wickets in the final.'],
    ['Jacinda Ardern', 'Jacinda Ardern spoke to reporters.'],
    ['Taylor Swift', 'Taylor Swift announced new tour dates.'],
    ['Recep Tayyip Erdogan', 'Recep Tayyip Erdogan met the delegation.'],
    ['Jane Fraser', 'Managing Director Jane Fraser said profits rose.'],
    ['Anwar Ibrahim', 'Prime Minister of Malaysia Anwar Ibrahim opened the terminal.'],
    ['Sheikh Tamim', 'Emir of Qatar Sheikh Tamim welcomed the team.'],
  ]
  const derive = (body: string, entityKinds?: Record<string, CarouselEntityKind>) => deriveCarouselSubjectRequirements({
    articleTitle: 'Regional update from the newsroom',
    articleSummary: `Reporting this week: ${body}`,
    slides: [{ position: 2, headline: 'What changed this week', body }],
    ...(entityKinds ? { entityKinds } : {}),
  })[0]

  it.each(FALSE_PEOPLE)('classified: "%s" (%s) is no one to protect, on the photo side or the figure side', (phrase, kind) => {
    const requirement = derive(`Officials said ${phrase} moved on Tuesday.`, { [carouselEntityKey(phrase)]: kind })
    expect(requirement.identityEntities).toEqual([])
    expect(requirement.personEntities).toEqual([])
    expect(requirement.kind).not.toBe('named_person')
  })

  it.each(FALSE_PEOPLE)('classifier down: "%s" never earns a figure ban; a place word keeps it off the photo side too', (phrase) => {
    const requirement = derive(`Officials said ${phrase} moved on Tuesday.`)
    expect(requirement.personEntities).not.toContain(phrase)
    // The inclusive fallback keeps a name nothing marks as a place: the wrong face is the costlier miss.
    if (!ONLY_THE_MODEL_KNOWS.has(phrase)) expect(requirement.identityEntities).not.toContain(phrase)
  })

  it.each(REAL_PEOPLE)('classified: %s is a person on both sides', (name, body) => {
    const requirement = derive(body, { [carouselEntityKey(name)]: 'person' })
    expect(requirement.personEntities).toContain(name)
    expect(requirement.identityEntities).toContain(name)
    expect(requirement.kind).toBe('named_person')
  })

  it.each(REAL_PEOPLE)('classifier down: %s is still a face to verify and still bans a figure', (name, body) => {
    const requirement = derive(body)
    expect(requirement.identityEntities).toContain(name)
    expect(requirement.personEntities).toContain(name)
  })

  it('"unsure" is a face to verify but not a figure ban', () => {
    const requirement = derive('Recep Tayyip Erdogan met the delegation.', { [carouselEntityKey('Recep Tayyip Erdogan')]: 'unsure' })
    expect(requirement.identityEntities).toEqual(['Recep Tayyip Erdogan'])
    expect(requirement.personEntities).toEqual([])
    expect(requirement.kind).toBe('named_person')
  })

  it('a title is read before a place word, except in a name that ends in one', () => {
    expect(derive('Prime Minister of Malaysia Anwar Ibrahim opened the terminal.').protectedEntities).toEqual(['Malaysia', 'Anwar Ibrahim'])
    const road = derive('Traffic slowed on Sheikh Zayed Road and near King Salman Park.')
    expect(road.personEntities).toEqual([])
    expect(road.identityEntities).toEqual([])
  })

  it.each([
    ['Park Geun-hye', 'Park Geun-hye spoke to reporters on Tuesday.'],
    ['Marina Hyde', 'Marina Hyde wrote about the verdict.'],
    ['Asia Argento', 'Asia Argento arrived at the screening.'],
    ['London Breed', 'London Breed announced the budget.'],
  ])('classifier down: a name-like place word leading a name keeps %s a face to verify', (name, body) => {
    const requirement = derive(body)
    expect(requirement.identityEntities).toContain(name)
    expect(requirement.kind).toBe('named_person')
  })

  it.each([
    ['Margaret Court', 'Margaret Court criticised the ruling.'],
    ['Emily Post', 'Emily Post wrote the guide.'],
    ['Jack London', 'Jack London wrote the novel in 1903.'],
  ])('classifier down: a surname that is a place word keeps %s a face to verify', (name, body) => {
    expect(derive(body).identityEntities).toContain(name)
  })

  it('round 3 — only the name after a title inside a "<title> of <place>" holder is titled', () => {
    const requirement = derive('Deputy Minister of Malaysia Khazanah Nasional Chairman Amirul Feisal spoke on Tuesday.')
    expect(requirement.protectedEntities).toEqual(expect.arrayContaining(['Malaysia', 'Khazanah Nasional', 'Amirul Feisal']))
    // The firm before the inner title is not "titled", so it bans no figure; the chairman does.
    expect(requirement.personEntities).toEqual(['Amirul Feisal'])
  })

  it('round 3 — a possessive between a name\'s comma and a role gives the role to someone else', () => {
    const palace = derive('Crystal Palace, whose manager Oliver Glasner signed a new deal, won again.')
    expect(palace.personEntities).not.toContain('Crystal Palace')
    expect(palace.identityEntities).not.toContain('Crystal Palace')
    const villa = derive('Aston Villa, whose manager Unai Emery spoke on Friday, won again.')
    expect(villa.personEntities).not.toContain('Aston Villa')
  })

  it('round 3 — a shorter name inside a LONGER classified name of another kind is unsure, never that thing', () => {
    const kinds = { [carouselEntityKey('Mohammed Bin Rashid Space Centre')]: 'organization' as const }
    // An exact key wins; the shorter honorific name read off a photo is a face to verify.
    expect(identityNames(['Mohammed Bin Rashid Space Centre'], kinds)).toEqual([])
    expect(identityNames(['Sheikh Mohammed'], kinds)).toEqual(['Sheikh Mohammed'])
    // A shorter name inside a longer PERSON name is that person.
    expect(identityNames(['Erdogan'], { [carouselEntityKey('Recep Tayyip Erdogan')]: 'person' })).toEqual(['Erdogan'])

    const requirement = derive('Sheikh Hamdan opened the space centre on Tuesday.', {
      [carouselEntityKey('Sheikh Hamdan')]: 'person',
      ...kinds,
    })
    const gate = evaluateCarouselSubjectGate({
      requirement,
      candidateId: 'chyron',
      analysis: { entities: ['Sheikh Mohammed'], subjects: ['a man at a lectern'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(gate).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
  })

  it('classifier down: a name-like place word still makes a place-shaped phrase a place', () => {
    const requirement = derive('Crowds filled Central Park, Business Bay and Marina Mall on Friday.')
    expect(requirement.protectedEntities).toEqual(expect.arrayContaining(['Central Park', 'Business Bay', 'Marina Mall']))
    expect(requirement.identityEntities).toEqual([])
  })

  it.each([
    ['Captain Marvel', 'Captain Marvel sequel delayed again.', 'other'],
    ['King Price', 'King Price raised its premiums this week.', 'organization'],
    ['Queen Mary', 'The Queen Mary 2 docked in Southampton.', 'other'],
  ] as Array<[string, string, CarouselEntityKind]>)('when the classifier answered, its label beats the title in "%s"', (phrase, body, kind) => {
    const classified = derive(body, { [carouselEntityKey(phrase)]: kind })
    expect(classified.protectedEntities).toContain(phrase)
    expect(classified.identityEntities).toEqual([])
    expect(classified.personEntities).toEqual([])
    // Only with no answer does the title count, and then on both sides.
    const fallback = derive(body)
    expect(fallback.identityEntities).toContain(phrase)
    expect(fallback.personEntities).toContain(phrase)
  })

  it('names read off a photo go through the same classification', () => {
    const requirement = derive('The first departures leave Al Yalayis at 6:14am.', { [carouselEntityKey('Al Yalayis')]: 'place' })
    const station = evaluateCarouselSubjectGate({
      requirement,
      candidateId: 'station-sign',
      analysis: { entities: ['Al Yalayis'], subjects: ['railway platform'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0.4, sameEvent: false },
    })
    expect(station).toMatchObject({ passed: true, reasonCodes: ['no_identity_claim_in_frame'] })
    // A surname read off a chyron inherits the classified full name's kind.
    const erdogan = derive('Recep Tayyip Erdogan met the delegation.', { [carouselEntityKey('Recep Tayyip Erdogan')]: 'person' })
    expect(identityNames(['Erdogan', 'Ankara Palace'], erdogan.entityKinds)).toEqual(['Erdogan'])
  })

  it('n=29: share buttons and a dateline in a scraped excerpt do not make a teacher-training cover "about a named person"', () => {
    const requirements = deriveCarouselSubjectRequirements({
      articleTitle: 'UAE plans to train 22,000 educators for its new AI curriculum',
      articleSummary: 'The curriculum builds from kindergarten through Grade 12 and covers data, algorithms and AI ethics.',
      verifiedSources: [{
        title: 'UAE to train 22,000 teachers in AI',
        excerpt: 'Abu Dhabi WhatsApp Share Google Copy Link Share Prayer Times The UAE Cabinet approved training for 22,000 educators.',
      }],
      slides: [
        { position: 1, headline: 'UAE plans to train 22,000 educators' },
        { position: 2, headline: 'What pupils will learn', body: 'The curriculum builds from kindergarten through Grade 12.' },
        { position: 3, headline: 'Different ages, different approaches', body: 'Younger pupils learn through play, stories and discussion.' },
      ],
    })
    expect(requirements.map((requirement) => requirement.kind)).not.toContain('named_person')
    expect(requirements[0].protectedEntities).not.toContain('Abu Dhabi')
    const story = requirements[0].storyEntities.join(' | ')
    expect(story).not.toMatch(/WhatsApp|Copy Link|Share|Prayer Times/)
  })

  it('n=33: Etihad Rail\'s stations and districts are places, and the station photo is not "a different person"', () => {
    const story = {
      articleTitle: 'Etihad Rail passenger service opens with new stations',
      articleSummary: 'Passenger trains between Dubai and Abu Dhabi start on September 30, stopping at Al Yalayis and Mohamed Bin Zayed City.',
      verifiedSources: [{ title: 'Etihad Rail sets launch date', excerpt: 'The Jumeirah Golf Estates station opens later. Passenger Launch Expands the network.' }],
      slides: [
        { position: 2, headline: 'Network expands', body: 'Etihad Rail\'s launch adds Dubai and Al Dhaid stations to the existing Abu Dhabi service.' },
        { position: 3, headline: 'Opening day schedule', body: 'The first departures from Al Yalayis station are scheduled for 6:14am.' },
        { position: 4, headline: 'Before booking', body: 'Getting to Al Yalayis and onward from Mohamed Bin Zayed City is part of your trip. Jumeirah Golf Estates follows.' },
      ],
    }
    // With the classifier down no slide earns a figure ban.
    for (const requirement of deriveCarouselSubjectRequirements(story)) expect(requirement.personEntities).toEqual([])
    const entityKinds = Object.fromEntries(carouselSubjectCandidatePhrases(story).map((phrase) => [carouselEntityKey(phrase), 'place' as const]))
    const requirements = deriveCarouselSubjectRequirements({ ...story, entityKinds })
    for (const requirement of requirements) {
      expect(requirement.kind).toBe('named_organization_or_place')
      expect(requirement.personEntities).toEqual([])
    }
    // Prod slide 2 lost its station photo to `depicts_different_person_than_named` (then text-only).
    // A place slide can no longer refuse a photo as "a different person than named".
    const station = evaluateCarouselSubjectGate({
      requirement: requirements[1],
      candidateId: 'station',
      analysis: { entities: ['Al Yalayis'], subjects: ['railway platform'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0.86, sameEvent: false },
    })
    expect(station.reasonCodes).not.toContain('depicts_different_person_than_named')
    expect(station.passed).toBe(true)
  })

  it('a name with a role beside it is a person, and the firm beside the name is not', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Grant Thornton UAE reports growth across its offices',
      articleSummary: 'Hisham Farouk, CEO of Grant Thornton UAE, said the firm grew across the country.',
      slides: [{ position: 2, headline: 'Growth across the UAE', body: 'Hisham Farouk, CEO of Grant Thornton UAE, says the firm has grown for a decade.' }],
    })
    expect(requirement.kind).toBe('named_person')
    expect(requirement.personEntities).toEqual(['Hisham Farouk'])
    expect(requirement.protectedEntities).toContain('Grant Thornton UAE')
  })

  it('cricket captains are people: a known given name, or a role right beside the name', () => {
    const [stokes, bavuma, conrad] = deriveCarouselSubjectRequirements({
      articleTitle: 'England and South Africa draw the series',
      articleSummary: 'Ben Stokes led England. South Africa captain Temba Bavuma scored 80 and coach Shukri Conrad praised the chase.',
      slides: [
        { position: 2, headline: 'Stokes stands firm', body: 'Ben Stokes batted through the final session.' },
        { position: 3, headline: 'A captain\'s knock', body: 'Temba Bavuma scored 80 to level the series.' },
        { position: 4, headline: 'The coach\'s view', body: 'Shukri Conrad praised the chase.' },
      ],
    })
    expect(stokes.personEntities).toEqual(['Ben Stokes'])
    expect(bavuma.personEntities).toEqual(['Temba Bavuma'])
    // "Shukri" is not on the given-name list: the summary's "coach Shukri Conrad" is the evidence.
    expect(conrad.personEntities).toEqual(['Shukri Conrad'])
    expect([stokes.kind, bavuma.kind, conrad.kind]).toEqual(['named_person', 'named_person', 'named_person'])
  })

  it('a title inside a capital run splits the portfolio from the person', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Budget talks resume after the recess',
      articleSummary: 'Transport Minister Anthony Loke said the budget talks would resume.',
      slides: [{ position: 2, headline: 'Talks resume', body: 'Transport Minister Anthony Loke said the talks would resume.' }],
    })
    expect(requirement.personEntities).toEqual(['Anthony Loke'])
    expect(requirement.protectedEntities).not.toContain('Transport Minister Anthony Loke')
  })

  it('a firm\'s name read off a sign does not confirm the named person\'s face', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        protectedEntities: ['Hisham Farouk', 'Grant Thornton'],
        identityEntities: ['Hisham Farouk'],
        storyEntities: ['Hisham Farouk', 'Grant Thornton'],
      }),
      candidateId: 'lobby-sign',
      analysis: { entities: ['Grant Thornton'], subjects: ['man in an office lobby'], depictsIdentifiablePeople: true },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).not.toContain('named_entity_confirmed')
  })
})

describe('isTitleCaseCopy', () => {
  it('detects a fully capitalised news headline', () => {
    expect(
      isTitleCaseCopy('Spider-Man: Brand New Day Dominates Box Office as Fourth MCU Film'),
    ).toBe(true)
  })

  it('does not treat a sentence-case lead as title case', () => {
    expect(isTitleCaseCopy('Anthony Loke opens the Penang Sentral transport hub')).toBe(false)
    expect(isTitleCaseCopy('Anthony Loke opens Penang Sentral')).toBe(false)
  })

  it('does not treat a two-word name as title case', () => {
    expect(isTitleCaseCopy('Anthony Loke')).toBe(false)
  })
})

describe('ENG-512 title-case headlines are not person names', () => {
  const SPIDER_HEADLINE = 'Spider-Man: Brand New Day Dominates Box Office as Fourth MCU Film'

  it('does not invent people from a title-case film headline', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: SPIDER_HEADLINE,
      articleSummary: 'The next film in the series is heading to theatres this year.',
      verifiedSources: [{
        title: SPIDER_HEADLINE,
        excerpt: 'The studio confirmed a 2026 release window.',
      }],
      slides: [{ position: 1, headline: SPIDER_HEADLINE }],
    })
    expect(requirement.kind).not.toBe('named_person')
    expect(requirement.protectedEntities.join(' ')).not.toMatch(/day dominates box office/i)
    expect(requirement.protectedEntities.join(' ')).not.toMatch(/fourth mcu film/i)
    expect(requirement.protectedEntities.join(' ')).not.toMatch(/spider-man brand/i)
    expect(requirement.storyEntities.join(' ')).not.toMatch(/day dominates box office/i)
    expect(requirement.storyEntities.join(' ')).not.toMatch(/fourth mcu film/i)
  })

  it('does not invent a person from a title-case later-slide headline', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Studios line up the next comic-book release',
      articleSummary: 'Several films are scheduled for the coming year.',
      slides: [{ position: 2, headline: 'Day Dominates Box Office As Fourth MCU Film' }],
    })
    expect(requirement.kind).not.toBe('named_person')
    expect(requirement.protectedEntities).not.toContain('Day Dominates Box Office')
    expect(requirement.protectedEntities).not.toContain('Fourth MCU Film')
  })

  it('still takes a real name from sentence-case research when the title is title-case', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Anthony Loke Opens Penang Sentral Transport Hub After Delay',
      articleSummary:
        'Transport Minister Anthony Loke launched the Penang Sentral terminal on Tuesday.',
      verifiedSources: [{
        title: 'Anthony Loke launches Penang Sentral',
        excerpt: 'Anthony Loke cut the ribbon at the Penang Sentral launch ceremony.',
      }],
      slides: [{ position: 1, headline: 'A new northern gateway opens' }],
    })
    expect(requirement.kind).toBe('named_person')
    expect(requirement.protectedEntities).toContain('Anthony Loke')
  })

  it('does not unlock title-case headline fragments via a sentence-case body', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Studios line up the next comic-book release',
      articleSummary: 'Several films are scheduled for the coming year.',
      slides: [{
        position: 2,
        headline: 'Day Dominates Box Office As Fourth MCU Film',
        body: 'Ticket sales were stronger than last summer.',
      }],
    })
    expect(requirement.kind).not.toBe('named_person')
    expect(requirement.protectedEntities).not.toContain('Day Dominates Box Office')
  })
})

describe('ENG-1973 — a number in a title-case title does not glue a verb onto the cover\'s name', () => {
  // Production, 8 Nov (variant 884fe8dc): the cover protected "Cristiano Ronaldo Ends" and
  // "Portugal Career", so every real photo of Ronaldo failed the identity check.
  const RONALDO = {
    articleTitle: 'Cristiano Ronaldo Ends 23-Year Portugal Career',
    articleSummary:
      'Cristiano Ronaldo announced on November 5, 2026, that he had retired from international football, ending a Portugal career that began in August 2003. [Associated Press via ABC7 News] His departure leaves Portugal without its record appearance-maker and goalscorer.',
    verifiedSources: [{
      title: "Portugal's Ronaldo announces international retirement",
      excerpt: 'Cristiano Ronaldo said on Wednesday he was retiring from international football.',
    }],
    slides: [{
      position: 1,
      headline: "Ronaldo hands back Portugal's No. 7",
      body: "He's retiring from international football, ending his time in the Portugal shirt.",
    }],
  }

  it('reads a title with a number in it as title case', () => {
    expect(isTitleCaseCopy('Cristiano Ronaldo Ends 23-Year Portugal Career')).toBe(true)
    expect(isTitleCaseCopy('Apple Unveils 2026 iPad Lineup')).toBe(false)
    expect(isTitleCaseCopy('Anthony Loke opens 3 new terminals')).toBe(false)
  })

  it('protects the real name on the cover, not the name with the verb glued on', () => {
    const [cover] = deriveCarouselSubjectRequirements(RONALDO)
    expect(cover.kind).toBe('named_person')
    expect(cover.protectedEntities).toEqual(['Cristiano Ronaldo'])
    expect(cover.identityEntities).toEqual(['Cristiano Ronaldo'])
  })

  it('does not protect the summary\'s bracketed source credit on the cover', () => {
    const [cover] = deriveCarouselSubjectRequirements(RONALDO)
    expect(cover.protectedEntities).not.toContain('Associated Press')
    expect(cover.protectedEntities).not.toContain('ABC7 News')
    expect(carouselSubjectCandidatePhrases(RONALDO)).not.toContain('Associated Press')
  })

  it('lets a real photo of Ronaldo through the cover\'s gate', () => {
    const [cover] = deriveCarouselSubjectRequirements(RONALDO)
    const result = evaluateCarouselSubjectGate({
      requirement: cover,
      candidateId: 'verified-source-image-2',
      analysis: { entities: ['Cristiano Ronaldo'], subjects: ['footballer'], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result.passed).toBe(true)
  })
})

describe('entityNamesAlign', () => {
  it('aligns a fuller reading of the same name', () => {
    expect(entityNamesAlign('Anthony Loke', ['Anthony Loke Siew Fook'])).toBe(true)
    expect(entityNamesAlign('Anthony Loke', ['Loke'])).toBe(true)
  })

  it('does not align a different person', () => {
    expect(entityNamesAlign('Anthony Loke', ['Rafizi Ramli'])).toBe(false)
  })

  it('does not align two people who only share a surname or given-name token', () => {
    expect(entityNamesAlign('Lee Hsien Loong', ['Lee Kuan Yew'])).toBe(false)
    expect(entityNamesAlign('Lee Hsien Loong', ['Lee Hsien Yang'])).toBe(false)
    expect(entityNamesAlign('John Smith', ['Jane Smith'])).toBe(false)
    expect(entityNamesAlign('Kim Jong Un', ['Kim Jong Il'])).toBe(false)
  })

  it('still aligns a surname-only vision reading of the same person', () => {
    expect(entityNamesAlign('Anthony Loke', ['Loke'])).toBe(true)
    expect(entityNamesAlign('Li Na', ['Li Na'])).toBe(true)
  })

  it('does not align on stopwords alone', () => {
    expect(entityNamesAlign('The Minister', ['The Terminal'])).toBe(false)
  })

  it('does not align an honorific-only reading with a named person', () => {
    expect(entityNamesAlign('Tan Sri Lee Hsien Loong', ['Tan Sri'])).toBe(false)
    expect(entityNamesAlign('Datuk Seri Anwar Ibrahim', ['Datuk Seri'])).toBe(false)
    expect(entityNamesAlign('Prime Minister Anwar Ibrahim', ['Prime Minister'])).toBe(false)
  })
})

describe('evaluateCarouselSubjectGate', () => {
  it('assigns a photo of the correct person', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'verified-source-image-1',
      analysis: { entities: ['Anthony Loke'], subjects: ['man at a podium'], depictsIdentifiablePeople: true },
      score: { entityMatch: 0.92, sameEvent: true },
    })
    expect(result.passed).toBe(true)
    expect(result.reasonCodes).toContain('named_entity_confirmed')
  })

  it('rejects a photo of a different person however relevant the topic', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'visual-search-image-1',
      analysis: { entities: ['Rafizi Ramli'], subjects: ['man at a podium'], depictsIdentifiablePeople: true },
      score: { entityMatch: 0.95, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('depicts_different_person_than_named')
  })

  it('rejects the right name read with low identity confidence', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'visual-search-image-1',
      analysis: { entities: ['Anthony Loke'], subjects: ['distant crowd'], depictsIdentifiablePeople: true },
      score: { entityMatch: 0.5, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('identity_confidence_below_threshold')
  })

  it('rejects generic topic imagery on an event slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'specific_event',
        protectedEntities: [],
        storyEntities: [],
        requiresExactEvent: true,
        eventLabel: 'ceremony',
      }),
      candidateId: 'visual-search-image-2',
      analysis: { entities: [], subjects: ['generic railway platform'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0.1, sameEvent: false },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('exact_event_not_confirmed')
  })

  it('accepts an exact-event photo on an event slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'specific_event',
        protectedEntities: [],
        storyEntities: [],
        requiresExactEvent: true,
        eventLabel: 'ceremony',
      }),
      candidateId: 'verified-source-image-1',
      analysis: { entities: [], subjects: ['ribbon cutting at a terminal'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0.2, sameEvent: true },
    })
    expect(result.passed).toBe(true)
    expect(result.reasonCodes).toContain('exact_event_confirmed')
  })

  it('fails closed when the matcher produced no analysis for the candidate', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'verified-source-image-1',
      analysis: undefined,
      score: { entityMatch: 0.99, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('identity_evidence_unavailable')
  })

  it('leaves a non-person story unaffected', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'generic',
        protectedEntities: [],
        storyEntities: [],
        requiresExactEvent: false,
      }),
      candidateId: 'verified-source-image-1',
      analysis: { entities: [], subjects: ['budget documents'], depictsIdentifiablePeople: false },
      score: { entityMatch: 0, sameEvent: false },
    })
    expect(result.passed).toBe(true)
  })

  it('lets a person-free scene photo run on a person slide rather than forcing AI generation', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'verified-source-image-1',
      analysis: {
        entities: ['Penang Sentral'],
        subjects: ['terminal concourse'],
        depictsIdentifiablePeople: false,
      },
      score: { entityMatch: 0.3, sameEvent: false },
    })
    expect(result.passed).toBe(true)
    expect(result.reasonCodes).toContain('no_identity_claim_in_frame')
  })

  it('rejects an unrelated face on an organization slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'named_organization_or_place',
        protectedEntities: ['Transport Ministry'],
        storyEntities: ['Transport Ministry', 'Anthony Loke'],
      }),
      candidateId: 'visual-search-image-3',
      analysis: {
        entities: ['Elon Musk'],
        subjects: ['man on a stage'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('depicts_unverified_person')
  })

  it('allows a story participant on an organization slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'named_organization_or_place',
        protectedEntities: ['Transport Ministry'],
        storyEntities: ['Transport Ministry', 'Anthony Loke'],
      }),
      candidateId: 'verified-source-image-1',
      analysis: {
        entities: ['Anthony Loke'],
        subjects: ['minister at a podium'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.82, sameEvent: false },
    })
    expect(result.passed).toBe(true)
    expect(result.reasonCodes).toContain('depicts_story_participant')
  })

  it('rejects a NAMED stranger even on a slide whose copy names nobody', () => {
    // The company-history slides of a story about one person are classified `generic`. That is not
    // permission to illustrate them with someone else's face.
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'generic',
        protectedEntities: [],
        storyEntities: ['Jensen Huang', 'NVIDIA Corporation'],
        requiresExactEvent: false,
      }),
      candidateId: 'visual-search-image-9',
      analysis: {
        entities: ['Elon Musk'],
        subjects: ['man on a stage'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('depicts_unverified_person')
  })

  it('still allows a story participant on a generic slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'generic',
        protectedEntities: [],
        storyEntities: ['Jensen Huang'],
        requiresExactEvent: false,
      }),
      candidateId: 'verified-source-image-2',
      analysis: {
        entities: ['Jensen Huang'],
        subjects: ['man at a lectern'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.88, sameEvent: false },
    })
    expect(result.passed).toBe(true)
    expect(result.reasonCodes).toContain('depicts_story_participant')
  })

  it('allows an unnamed face on generic copy but not on a slide naming someone', () => {
    // No name could be read. Generic copy makes no identity claim to contradict, so the photo runs;
    // copy that names a person has a claim to protect, so the same photo fails closed.
    const unnamedFace = {
      entities: [],
      subjects: ['executive at a keynote'],
      depictsIdentifiablePeople: true,
    }
    const onGeneric = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'generic', protectedEntities: [], storyEntities: ['Jensen Huang'], requiresExactEvent: false,
      }),
      candidateId: 'c1',
      analysis: unnamedFace,
      score: { entityMatch: 0.2, sameEvent: false },
    })
    const onNamedPerson = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'c1',
      analysis: unnamedFace,
      score: { entityMatch: 0.2, sameEvent: false },
    })
    expect(onGeneric.passed).toBe(true)
    expect(onGeneric.reasonCodes).toContain('unnamed_person_permitted_on_generic_slide')
    expect(onNamedPerson.passed).toBe(false)
    expect(onNamedPerson.reasonCodes).toContain('identity_evidence_unavailable')
  })

  it('requires BOTH the person and the exact event when the slide names both', () => {
    const both = requirementFor({ requiresExactEvent: true, eventLabel: 'ceremony' })
    const rightPersonWrongEvent = evaluateCarouselSubjectGate({
      requirement: both,
      candidateId: 'file-photo',
      analysis: { entities: ['Anthony Loke'], subjects: ['archive portrait'], depictsIdentifiablePeople: true },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(rightPersonWrongEvent.passed).toBe(false)
    expect(rightPersonWrongEvent.reasonCodes).toContain('exact_event_not_confirmed')
  })

  it('does not confirm identity from place signage on a photo that shows a face', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        protectedEntities: ['Anthony Loke', 'Penang Sentral'],
        storyEntities: ['Anthony Loke', 'Penang Sentral'],
      }),
      candidateId: 'worker-in-front-of-sign',
      analysis: {
        entities: ['Penang Sentral'],
        subjects: ['worker in a concourse'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('identity_evidence_unavailable')
  })

  it('does not confirm identity from an unmarked place chyron either', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        protectedEntities: ['Anthony Loke', 'Kuala Lumpur'],
        storyEntities: ['Anthony Loke', 'Kuala Lumpur'],
      }),
      candidateId: 'stranger-in-front-of-kl-sign',
      analysis: {
        entities: ['Kuala Lumpur'],
        subjects: ['worker in a concourse'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).not.toContain('named_entity_confirmed')
    expect(result.reasonCodes).toContain('identity_evidence_unavailable')
  })

  it('does not confirm the White House or Hong Kong as a person', () => {
    const whiteHouse = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'named_person',
        protectedEntities: ['Joe Biden', 'White House'],
        storyEntities: ['Joe Biden', 'White House'],
      }),
      candidateId: 'tourist',
      analysis: {
        entities: ['White House'],
        subjects: ['person on a lawn'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    const hongKong = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        kind: 'named_person',
        protectedEntities: ['Carrie Lam', 'Hong Kong'],
        storyEntities: ['Carrie Lam', 'Hong Kong'],
      }),
      candidateId: 'harbour-crowd',
      analysis: {
        entities: ['Hong Kong'],
        subjects: ['person at a harbour'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    expect(whiteHouse.passed).toBe(false)
    expect(whiteHouse.reasonCodes).not.toContain('named_entity_confirmed')
    expect(hongKong.passed).toBe(false)
    expect(hongKong.reasonCodes).not.toContain('named_entity_confirmed')
  })

  it('does not confirm a different Tan Sri from an honorific-only chyron', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({
        protectedEntities: ['Tan Sri Lee Hsien Loong'],
        storyEntities: ['Tan Sri Lee Hsien Loong'],
      }),
      candidateId: 'other-tan-sri',
      analysis: {
        entities: ['Tan Sri'],
        subjects: ['man at a lectern'],
        depictsIdentifiablePeople: true,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).not.toContain('named_entity_confirmed')
  })

  it('treats a named person in entities as a face even when the depiction flag is false', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor(),
      candidateId: 'misflagged',
      analysis: {
        entities: ['Rafizi Ramli'],
        subjects: ['man at a podium'],
        depictsIdentifiablePeople: false,
      },
      score: { entityMatch: 0.9, sameEvent: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain('depicts_different_person_than_named')
  })

  it('lets a person-free venue photo through on a person slide even when the title names a ceremony', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Anthony Loke attends the launch ceremony at Penang Sentral',
      articleSummary: 'Transport Minister Anthony Loke launched the Penang Sentral terminal.',
      verifiedSources: [{
        title: 'Anthony Loke launches Penang Sentral',
        excerpt: 'Anthony Loke cut the ribbon.',
      }],
      slides: [{ position: 1, headline: 'Anthony Loke opens Penang Sentral' }],
    })
    const venue = evaluateCarouselSubjectGate({
      requirement,
      candidateId: 'venue',
      analysis: {
        entities: ['Penang Sentral'],
        subjects: ['terminal concourse'],
        depictsIdentifiablePeople: false,
      },
      score: { entityMatch: 0.3, sameEvent: false },
    })
    expect(requirement.requiresExactEvent).toBe(false)
    expect(venue.passed).toBe(true)
    expect(venue.reasonCodes).toContain('no_identity_claim_in_frame')
  })
})

describe('ENG-986 — a photo of the wrong place, the opposite story, or an extra person is refused', () => {
  // Prod 3799dd8d (1 Oct audit): the three named presenters and a fourth, unnamed woman on the cover.
  const presenters = requirementFor({
    protectedEntities: ['Alia Bhatt', 'Rami Malek', 'Sachin Tendulkar', 'Mumbai'],
    identityEntities: ['Alia Bhatt', 'Rami Malek', 'Sachin Tendulkar'],
    storyEntities: ['Alia Bhatt', 'Rami Malek', 'Sachin Tendulkar', 'Karan Johar', 'Mumbai'],
  })
  const presentersSeen = { entities: ['Alia Bhatt', 'Rami Malek', 'Sachin Tendulkar'], subjects: ['four portraits'], depictsIdentifiablePeople: true }

  it('the right faces beside one the slide does not name: refused', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: presenters,
      candidateId: 'verified-source-image-1',
      analysis: { ...presentersSeen, prominentPeople: 4 },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toContain(UNNAMED_PERSON_IN_FRAME)
  })

  it('as many main subjects as named people, or no count at all: the named faces still pass', () => {
    for (const prominentPeople of [3, undefined]) {
      const result = evaluateCarouselSubjectGate({
        requirement: presenters,
        candidateId: 'verified-source-image-1',
        analysis: { ...presentersSeen, ...(prominentPeople === undefined ? {} : { prominentPeople }) },
        score: { entityMatch: 0.9, sameEvent: false },
      })
      expect(result).toMatchObject({ passed: true, reasonCodes: ['named_entity_confirmed'] })
    }
  })

  it('a second face the matcher recognised as another of the story\'s people is allowed for (review, round 1)', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({ protectedEntities: ['Karan Johar'], identityEntities: ['Karan Johar'], storyEntities: ['Karan Johar', 'Prince William'] }),
      candidateId: 'visual-search-image-4',
      analysis: { entities: ['Karan Johar', 'Prince William'], subjects: ['two men at a table'], depictsIdentifiablePeople: true, prominentPeople: 2 },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(result).toMatchObject({ passed: true, reasonCodes: ['named_entity_confirmed'] })
    // A third face nobody recognised is still a stranger.
    const third = evaluateCarouselSubjectGate({
      requirement: requirementFor({ protectedEntities: ['Karan Johar'], identityEntities: ['Karan Johar'], storyEntities: ['Karan Johar', 'Prince William'] }),
      candidateId: 'visual-search-image-4',
      analysis: { entities: ['Karan Johar', 'Prince William'], subjects: ['three people'], depictsIdentifiablePeople: true, prominentPeople: 3 },
      score: { entityMatch: 0.9, sameEvent: false },
    })
    expect(third.reasonCodes).toContain(UNNAMED_PERSON_IN_FRAME)
  })

  it('an unnamed person on a slide that names nobody is still permitted (the count is for named-person slides)', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({ kind: 'generic', protectedEntities: [], identityEntities: [], storyEntities: [] }),
      candidateId: 'visual-search-image-1',
      analysis: { entities: [], subjects: ['shoppers at a counter'], depictsIdentifiablePeople: true, prominentPeople: 5 },
      score: { entityMatch: 0, sameEvent: false },
    })
    expect(result).toMatchObject({ passed: true, reasonCodes: ['unnamed_person_permitted_on_generic_slide'] })
  })

  it('the named person in another city than the slide\'s (Karan Johar with Big Ben for a Mumbai ceremony): refused, even confirmed', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({ protectedEntities: ['Karan Johar', 'Mumbai'], identityEntities: ['Karan Johar'], storyEntities: ['Karan Johar', 'Mumbai'], requiresExactEvent: true, eventLabel: 'ceremony' }),
      candidateId: 'visual-search-image-2',
      analysis: { entities: ['Karan Johar', 'Big Ben'], subjects: ['two men at a table'], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 0.95, sameEvent: true, placeMismatch: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toEqual([PHOTO_SHOWS_WRONG_PLACE])
  })

  it('a photo that says the opposite of the slide (India\'s batter on a West Indies headline): refused on any slide', () => {
    const result = evaluateCarouselSubjectGate({
      requirement: requirementFor({ kind: 'named_organization_or_place', protectedEntities: ['West Indies'], identityEntities: [], storyEntities: ['West Indies', 'Shubman Gill'] }),
      candidateId: 'visual-search-image-3',
      analysis: { entities: ['Shubman Gill'], subjects: ['batter celebrating'], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 0.8, sameEvent: true, contradictsSlide: true },
    })
    expect(result.passed).toBe(false)
    expect(result.reasonCodes).toEqual([PHOTO_CONTRADICTS_SLIDE])
  })
})

describe('ENG-1907 — a still cut at the named person\'s own quote is them, when it shows one person', () => {
  // Prod 05a16d57, 5 Nov: every still of Dennis Tan, each cut at his own quote, failed as
  // "identity_evidence_unavailable" — the matcher saw a person but read no name off the frame.
  const requirement = deriveCarouselSubjectRequirements({
    articleTitle: 'Is the IPO Story Fact or Fluff?',
    articleSummary: 'Dennis Tan, an independent market researcher, on prospectus checks.',
    slides: [{ position: 2, headline: 'Tan says the company needs a recent record behind that story', body: 'Dennis Tan: "with a track record of the last 3 years."' }],
    entityKinds: { [carouselEntityKey('Dennis Tan')]: 'person' },
  })[0]
  const gate = (quotedSpeaker: string | undefined, analysis: { entities: string[]; prominentPeople?: number }) => evaluateCarouselSubjectGate({
    requirement,
    candidateId: 'video-still-1',
    ...(quotedSpeaker ? { quotedSpeaker } : {}),
    analysis: { subjects: ['a man speaking into a microphone'], depictsIdentifiablePeople: true, ...analysis },
    score: { entityMatch: 0.2, sameEvent: false },
  })

  it('names the slide as a named-person slide (the prod shape)', () => {
    expect(requirement.kind).toBe('named_person')
  })
  it('one person on screen, cut at Dennis Tan\'s own quote, no name read: passes on its provenance', () => {
    expect(gate('Dennis Tan', { entities: [], prominentPeople: 1 })).toMatchObject({ passed: true, reasonCodes: expect.arrayContaining([QUOTED_SPEAKER_AT_THIS_MOMENT]) })
    // The name the matcher did read agrees: still the speaker.
    expect(gate('Dennis Tan', { entities: ['Dennis Tan'], prominentPeople: 1 }).passed).toBe(true)
  })
  it('without the quote\'s speaker it fails closed, as before', () => {
    expect(gate(undefined, { entities: [], prominentPeople: 1 })).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
  })
  it('a two-shot, an unknown count, someone else\'s quote, or another name on the frame still fails', () => {
    expect(gate('Dennis Tan', { entities: [], prominentPeople: 2 }).passed).toBe(false)
    expect(gate('Dennis Tan', { entities: [] }).passed).toBe(false)
    expect(gate('Gary Ting', { entities: [], prominentPeople: 1 }).passed).toBe(false)
    expect(gate('Dennis Tan', { entities: ['Gary Ting'], prominentPeople: 1 }).passed).toBe(false)
  })
})

describe('ENG-1893 — a still from the deck\'s own video of the guest it names, face unconfirmed: placed, held for a check', () => {
  const guestSlide = requirementFor({ protectedEntities: ['Daniel Ng'], identityEntities: ['Daniel Ng'], storyEntities: ['Daniel Ng', 'Gary Ting'] })
  const ownVideo = { pageText: 'Why gold is back — Aurum Story — Gary Ting — Daniel Ng' }
  const twoPeople = { entities: [], subjects: ['two men at a podcast table'], depictsIdentifiablePeople: true, prominentPeople: 2 }

  it('with ENG-1907: one person cut at their own quote passes clean (no hold); a two-shot of the same quote is placed but held', () => {
    const run = (prominentPeople: number) => evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', quotedSpeaker: 'Daniel Ng', analysis: { ...twoPeople, prominentPeople }, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: ownVideo })
    const solo = run(1)
    expect(solo).toMatchObject({ passed: true, reasonCodes: expect.arrayContaining([QUOTED_SPEAKER_AT_THIS_MOMENT]) })
    expect(solo.reasonCodes).not.toContain(SOURCE_VIDEO_FRAME_UNCONFIRMED)
    expect(run(2)).toMatchObject({ passed: true, reasonCodes: expect.arrayContaining([SOURCE_VIDEO_FRAME_UNCONFIRMED]) })
  })

  it('two people, no name read → passes as source_video_frame_unconfirmed', () => {
    const result = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: ownVideo })
    expect(result).toMatchObject({ passed: true, reasonCodes: [SOURCE_VIDEO_FRAME_UNCONFIRMED] })
  })

  it('the guest read beside an unnamed second person, or read without confidence → passes, held', () => {
    const beside = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-2', analysis: { ...twoPeople, entities: ['Daniel Ng'] }, score: { entityMatch: 0.9, sameEvent: false }, sourceVideoStill: ownVideo })
    expect(beside).toMatchObject({ passed: true, reasonCodes: [SOURCE_VIDEO_FRAME_UNCONFIRMED] })
    const unsure = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-3', analysis: { ...twoPeople, entities: ['Daniel Ng'], prominentPeople: 1 }, score: { entityMatch: 0.5, sameEvent: false }, sourceVideoStill: ownVideo })
    expect(unsure).toMatchObject({ passed: true, reasonCodes: [SOURCE_VIDEO_FRAME_UNCONFIRMED] })
  })

  it('a web photo in the same situation is still refused', () => {
    const web = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'visual-search-image-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false } })
    expect(web).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
    const beside = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'visual-search-image-2', analysis: { ...twoPeople, entities: ['Daniel Ng'] }, score: { entityMatch: 0.9, sameEvent: false } })
    expect(beside).toMatchObject({ passed: false, reasonCodes: [UNNAMED_PERSON_IN_FRAME] })
  })

  it('a still whose video page does not name the person is refused', () => {
    const result = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: { pageText: 'Why gold is back — Aurum Story — Gary Ting' } })
    expect(result).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
    expect(evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: {} }).passed).toBe(false)
  })

  it('never relaxed for a still: a different person named in the frame, a wrong place, a contradiction, no analysis', () => {
    const other = evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: { ...twoPeople, entities: ['Lee Kuan Yew'] }, score: { entityMatch: 0.9, sameEvent: false }, sourceVideoStill: ownVideo })
    expect(other).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
    expect(evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false, placeMismatch: true }, sourceVideoStill: ownVideo }).reasonCodes).toEqual([PHOTO_SHOWS_WRONG_PLACE])
    expect(evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false, contradictsSlide: true }, sourceVideoStill: ownVideo }).reasonCodes).toEqual([PHOTO_CONTRADICTS_SLIDE])
    expect(evaluateCarouselSubjectGate({ requirement: guestSlide, candidateId: 'video-still-1', score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: ownVideo }).passed).toBe(false)
  })

  it('a slide that names no person is unchanged (the still passes or fails as any photo)', () => {
    const generic = requirementFor({ kind: 'generic', protectedEntities: [], identityEntities: [], storyEntities: ['Daniel Ng'] })
    const result = evaluateCarouselSubjectGate({ requirement: generic, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: ownVideo })
    expect(result).toMatchObject({ passed: true, reasonCodes: ['unnamed_person_permitted_on_generic_slide'] })
  })

  it('ENG-1893 — on an event or organisation slide, a still of the video\'s own speaker passes, not held', () => {
    for (const kind of ['specific_event', 'named_organization_or_place'] as const) {
      const slide = requirementFor({ kind, requiresExactEvent: kind === 'specific_event', protectedEntities: [], identityEntities: [], storyEntities: ['Daniel Ng'] })
      const unnamed = evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: true }, sourceVideoStill: ownVideo })
      expect(unnamed).toMatchObject({ passed: true })
      expect(unnamed.reasonCodes).toContain(SOURCE_VIDEO_FRAME_ON_STORY_SLIDE)
      expect(unnamed.reasonCodes).not.toContain(SOURCE_VIDEO_FRAME_UNCONFIRMED)
      const read = evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'video-still-2', analysis: { ...twoPeople, entities: ['Daniel Ng'] }, score: { entityMatch: 0.2, sameEvent: true }, sourceVideoStill: ownVideo })
      expect(read.reasonCodes).toContain(SOURCE_VIDEO_FRAME_ON_STORY_SLIDE)
      // The same frame from the web, or a still whose page names no one in the story, keeps the strict gate.
      expect(evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'visual-search-image-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: true } }).passed).toBe(false)
      expect(evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: true }, sourceVideoStill: { pageText: 'Why gold is back — Gary Ting' } }).passed).toBe(false)
      // A stranger's name read off the frame, a wrong place, or a contradiction is still refused.
      expect(evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'video-still-1', analysis: { ...twoPeople, entities: ['Lee Kuan Yew'] }, score: { entityMatch: 0.9, sameEvent: true }, sourceVideoStill: ownVideo }).passed).toBe(false)
      expect(evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: true, placeMismatch: true }, sourceVideoStill: ownVideo }).passed).toBe(false)
    }
    // An event slide still needs the exact event: a still is the video's own, so the matcher confirms it.
    const event = requirementFor({ kind: 'specific_event', requiresExactEvent: true, protectedEntities: [], identityEntities: [], storyEntities: ['Daniel Ng'] })
    expect(evaluateCarouselSubjectGate({ requirement: event, candidateId: 'video-still-1', analysis: twoPeople, score: { entityMatch: 0.2, sameEvent: false }, sourceVideoStill: ownVideo }).passed).toBe(false)
  })

  it('only a render-assigned still of the video counts as one', () => {
    expect(isSourceVideoStillCandidate({ id: 'video-still-1', sourceUrl: 'https://youtu.be/abc?t=12' })).toBe(true)
    expect(isSourceVideoStillCandidate({ id: 'video-still-1', sourceUrl: 'https://example.com/a' })).toBe(false)
    expect(isSourceVideoStillCandidate({ id: 'visual-search-image-1', sourceUrl: 'https://youtu.be/abc' })).toBe(false)
    expect(isSourceVideoStillCandidate({ id: 'video-still-1' })).toBe(false)
  })
})

describe('ENG-2245 — an editor\'s picture note naming a person makes them the slide\'s named person', () => {
  const kinds = { 'mattar al tayer': 'person', 'al ittihad road': 'place', 'dubai': 'place', 'elon musk': 'person', 'texas': 'place' } as const
  // Production 63600abd slide 3: its words name no one; the Fix slides note asks for him.
  const slide3 = deriveCarouselSubjectRequirements({
    articleTitle: 'Al Ittihad Road upgrade targets shorter Dubai–Sharjah journeys',
    articleSummary: 'The ministry tendered phase one of the upgrade.',
    slides: [{ position: 3, headline: 'Not your whole Dubai–Sharjah drive', body: 'The three-minute target is for key routes in the project area.' }],
    entityKinds: kinds,
  })
  const note = new Map([[3, "a real photo of Mattar Al Tayer, Director-General of Dubai's RTA, at the Al Ittihad Road works"]])
  const photoOfHim = {
    candidateId: 'news-photo',
    analysis: { entities: ['Mattar Al Tayer'], subjects: ['a man in a kandura speaking at a site visit'], depictsIdentifiablePeople: true, prominentPeople: 1 },
    score: { entityMatch: 0.9, sameEvent: false },
  }

  it('was generic, so a real photo of the very person asked for was refused', () => {
    expect(slide3[0].kind).not.toBe('named_person')
    expect(evaluateCarouselSubjectGate({ requirement: slide3[0], ...photoOfHim })).toMatchObject({ passed: false })
  })

  it('is now a named-person slide, and a photo of him passes the face check', () => {
    const [requirement] = withPictureNotePeople(slide3, note, kinds)
    expect(requirement).toMatchObject({ kind: 'named_person', identityEntities: ['Mattar Al Tayer'], personEntities: ['Mattar Al Tayer'] })
    expect(requirement.protectedEntities).toContain('Mattar Al Tayer')
    expect(requirement.reasonCodes).toEqual(expect.arrayContaining(['requires_named_person_photo', PICTURE_NOTE_NAMES_PERSON_CODE]))
    expect(requirement.reasonCodes).not.toContain('generic_imagery_permitted')
    expect(evaluateCarouselSubjectGate({ requirement, ...photoOfHim })).toMatchObject({ passed: true })
    // Someone else's face is still refused: the right person or nothing.
    expect(evaluateCarouselSubjectGate({ requirement, ...photoOfHim, analysis: { ...photoOfHim.analysis, entities: ['Sheikh Mohammed'] } })).toMatchObject({ passed: false })
  })

  it('changes nothing for a note that names no person to show, an unclassified deck, or another slide', () => {
    expect(withPictureNotePeople(slide3, new Map([[3, "Elon Musk's factory in Texas"]]), kinds)).toEqual(slide3)
    expect(withPictureNotePeople(slide3, new Map([[3, 'Elon Musk at the plant, no people in the background']]), kinds)).toEqual(slide3)
    expect(withPictureNotePeople(slide3, note, undefined)).toEqual(slide3)
    expect(withPictureNotePeople(slide3, new Map([[4, note.get(3)!]]), kinds)).toEqual(slide3)
  })

  it('adds the note\'s person to a slide that already names people, once', () => {
    const named = deriveCarouselSubjectRequirements({
      articleTitle: 'RTA update',
      articleSummary: 'Mattar Al Tayer and Elon Musk met.',
      slides: [{ position: 3, headline: 'Mattar Al Tayer met Elon Musk', body: 'They toured the works.' }],
      entityKinds: kinds,
    })
    const [requirement] = withPictureNotePeople(named, note, kinds)
    expect(requirement.identityEntities!.filter((name) => carouselEntityKey(name) === carouselEntityKey('Mattar Al Tayer'))).toHaveLength(1)
  })
})

describe('ENG-2385 — titles and long Gulf names stay one person', () => {
  it.each([
    ['Sheikh Dr Sultan bin Mohammed Al Qasimi directed the payment.', ['Sultan bin Mohammed Al Qasimi']],
    ['Sharjah Ruler Sheikh Dr Sultan bin Mohammed Al Qasimi ordered it.', ['Sharjah', 'Sultan bin Mohammed Al Qasimi']],
    ['The Ruler of Sharjah Sheikh Dr Sultan bin Mohammed Al Qasimi ordered it.', ['Sharjah', 'Sultan bin Mohammed Al Qasimi']],
    ['Dubai Crown Prince Sheikh Hamdan bin Mohammed bin Rashid al Maktoum opened it.', ['Dubai', 'Hamdan bin Mohammed bin Rashid al Maktoum']],
    ['Deputy Prime Minister Sheikh Saif bin Zayed Al Nahyan spoke.', ['Saif bin Zayed Al Nahyan']],
    ['Dr Sultan Al Jaber spoke.', ['Sultan Al Jaber']],
    ['DP World chairman Sultan Ahmed bin Sulayem spoke.', ['DP World', 'Sultan Ahmed bin Sulayem']],
    ['He met Sultan Haitham bin Tariq in Muscat.', ['Sultan Haitham bin Tariq', 'Muscat']],
    ['He met Sheikh Mohamed bin Hamad al-Thani there.', ['Mohamed bin Hamad al-Thani']],
    ['Datuk Seri Anwar bin Ibrahim spoke.', ['Anwar bin Ibrahim']],
    // Unchanged: a title still splits the portfolio and the holder, and a place named after a person is a place.
    ['Transport Minister Anthony Loke spoke.', ['Anthony Loke']],
    ['Grant Thornton CEO Hisham Farouk spoke.', ['Grant Thornton', 'Hisham Farouk']],
    ['Work began at the Mohammed bin Rashid Space Centre.', ['Mohammed bin Rashid Space Centre']],
    ['Put it in the recycling bin today.', []],
  ])('%s', (text, names) => {
    expect(properNounPhrases(text)).toEqual(names)
  })

  it('the Sharjah Ruler (production 4a04bbfc, 25 Nov) is one named person on the slide, with no classifier or with it', () => {
    const input = {
      articleTitle: 'Sharjah Ruler Orders Dh20,000 Payments to Social Services Beneficiaries',
      articleSummary: 'Sharjah’s Ruler, Sheikh Dr Sultan bin Mohammed Al Qasimi, has ordered a Dh20,000 payment.',
      slides: [{ position: 2, headline: 'Who gets the payment', body: 'Sheikh Dr Sultan bin Mohammed Al Qasimi directed the payment to registered beneficiaries.' }],
    }
    const [alone] = deriveCarouselSubjectRequirements(input)
    expect(alone).toMatchObject({ kind: 'named_person', identityEntities: ['Sultan bin Mohammed Al Qasimi'], personEntities: ['Sultan bin Mohammed Al Qasimi'] })
    const [classified] = deriveCarouselSubjectRequirements({ ...input, entityKinds: { 'sultan bin mohammed al qasimi': 'person' } })
    expect(classified.identityEntities).toEqual(['Sultan bin Mohammed Al Qasimi'])
    expect(wordsLikenessNames(classified)).toEqual(['Sultan bin Mohammed Al Qasimi'])
  })

  it('a headline in title case stays title case with a "bin" in it', () => {
    expect(isTitleCaseCopy('Sultan bin Mohammed Al Qasimi Orders Payment')).toBe(true)
    expect(isTitleCaseCopy('Sultan bin Mohammed Al Qasimi orders payment')).toBe(false)
  })

  it.each([
    // The same person, as staging has them: the shorter name's words are in the longer one.
    ['Hamdan bin Mohammed Al Maktoum', 'Hamdan bin Mohammed bin Rashid Al Maktoum'],
    ['Mohamed bin Zayed Al Nahyan', 'Mohamed bin Zayed bin Sultan Al Nahyan'],
    ['Mohammed bin Salman', 'Mohammed bin Salman bin Abdulaziz Al Saud'],
    ['Theyab bin Mohamed', 'Theyab bin Mohamed bin Zayed'],
    ['Anwar Ibrahim', 'YAB Dato Seri Anwar Ibrahim'],
    ['Anwar Ibrahim', 'Datuk Seri Anwar bin Ibrahim'],
    ['Najib Razak', 'Mohd Najib bin Abdul Razak'],
    ['Zahid Hamidi', 'Ahmad Zahid bin Hamidi'],
    ['Sultan bin Mohammed Al Qasimi', 'Sheikh Dr Sultan bin Mohammed Al Qasimi'],
    ['Sultan bin Mohammed Al Qasimi', 'Al Qasimi'],
    ['Anthony Loke', 'Loke'],
    ['Anwar bin Ibrahim', 'Ibrahim'],
  ])('an ordinary slide, as before: %s is %s', (named, other) => {
    expect(entityNamesAlign(named, [other])).toBe(true)
    expect(entityNamesAlign(other, [named])).toBe(true)
  })

  it.each([
    // A relative whose name holds the other's.
    ['Sultan bin Mohammed Al Qasimi', 'Mohammed Al Qasimi'],
    ['Mohamed bin Zayed Al Nahyan', 'Khalid bin Mohamed bin Zayed Al Nahyan'],
    ['Mohammed bin Rashid Al Maktoum', 'Hamdan bin Mohammed bin Rashid Al Maktoum'],
    ['Mohammed bin Rashid Al Maktoum', 'Crown Prince Hamdan bin Mohammed bin Rashid Al Maktoum'],
    ['Rashid Al Maktoum', 'Mohammed bin Rashid Al Maktoum'],
    ['Abdul Razak', 'Najib bin Abdul Razak'],
    ['Sheikh Mohammed', 'Hamdan bin Mohammed bin Rashid Al Maktoum'],
    // And what staging never matched.
    ['Sheikh Mohammed', 'Sheikh Mohamed'], ['Sheikh Mohammed', 'Mohamed Salah'], ['Prince Mohammed', 'Sheikh Mohamed bin Zayed'], ['Khalid bin Mohammed', 'Khalid bin Mohamed'],
    ['Mohamad Fazli', 'Muhammad Fazli'], ['Muhammad Ali', 'Mohamed Ali'], ['Noor bin Ali', 'Noor binti Ali'], ['Sultan bin Mohammed Al Qasimi', 'Sultan bin Ahmed Al Qasimi'],
    ['Director Khan', 'Salman Khan'], ['Commissioner Gordon', 'Anthony Gordon'], ['Emir Tamim', 'Tamim Iqbal'], ['Founder Patel', 'Dev Patel'],
  ])('two people: %s is not %s', (named, other) => {
    expect(readsAsPerson({}, named, [other])).toBe(false)
    expect(readsAsPerson({}, other, [named])).toBe(false)
  })

  const gulf = (words: string, names: string[]) => deriveCarouselSubjectRequirements({
    articleTitle: 'the plan', articleSummary: words, slides: [{ position: 2, headline: 'the plan', body: words }], entityKinds: Object.fromEntries(names.map((name) => [carouselEntityKey(name), 'person' as const])),
  })[0]
  const placed = (slide: ReturnType<typeof gulf>, reading: string, page: string) =>
    evaluateCarouselSubjectGate({ requirement: slide, candidateId: 'c', analysis: { entities: [reading], subjects: [], depictsIdentifiablePeople: true, prominentPeople: 1 }, score: { entityMatch: 0.95, sameEvent: false } }).passed
    && pageAndReadingName(slide, slide.identityEntities![0], page, [reading]).confirmed

  it('an ordinary slide\'s whole name is matched by the names it was held to before, and by nothing more', () => {
    const hamdan = 'Hamdan bin Mohammed bin Rashid Al Maktoum'
    const slide = gulf('Sheikh Hamdan bin Mohammed bin Rashid Al Maktoum approved it.', [hamdan])
    expect(slide).toMatchObject({ identityEntities: [hamdan], matchNames: { [hamdan]: ['Sheikh Hamdan', 'Rashid Al Maktoum'] } })
    // Production 35a6ae81, 19 Nov: these pictures stand, on those pages.
    for (const [reading, page] of [['Sheikh Hamdan bin Mohammed', 'Hamdan bin Mohammed: AI will be cornerstone in Dubai future'], ['Crown Prince Hamdan', 'Dubai Crown Prince Sheikh Hamdan approves the plan']]) expect(placed(slide, reading, page), reading).toBe(true)
    for (const reading of ['Sheikh Mohammed bin Rashid Al Maktoum', 'Rashid Al Maktoum', 'Sheikh Rashid', 'Hamdan bin Zayed Al Nahyan']) expect(readsAsPerson(slide, hamdan, [reading]), reading).toBe(false)
  })

  // The review of 26 Nov: the same given name, another father, on a page that names that other man.
  it.each([
    ['Sheikh Mohammed bin Rashid Al Maktoum', 'Mohammed bin Zayed Al Nahyan'],
    ['Sheikh Mohammed bin Rashid Al Maktoum', 'Mohammed bin Salman Al Saud'],
    ['Sheikh Mohamed bin Rashid Al Maktoum', 'Sheikh Mohamed bin Zayed Al Nahyan'],
    ['Sheikh Khalifa bin Zayed Al Nahyan', 'Sheikh Khalifa bin Hamad Al Thani'],
    ['Sheikh Hamdan bin Mohammed Al Maktoum', 'Sheikh Hamdan bin Rashid Al Maktoum'],
    ['Sultan Al Qasimi', 'Sheikh Sultan'],
  ])('%s is never placed as %s', (named, other) => {
    expect(placed(gulf(`${named} directed the payment on Tuesday.`, [named, named.replace('Sheikh ', '')]), other, `${other} at the opening`)).toBe(false)
  })

  it('folds a title only when two words of the name are left', () => {
    expect(foldPersonAliases(['Sheikh Dr Sultan bin Mohammed Al Qasimi', 'Sultan bin Mohammed Al Qasimi', 'Al Qasimi'])).toEqual(['Sheikh Dr Sultan bin Mohammed Al Qasimi'])
    expect(foldPersonAliases(['Mohammed bin Rashid Al Maktoum', 'Hamdan bin Mohammed bin Rashid Al Maktoum'])).toHaveLength(2)
    for (const pair of [['President Clinton', 'Secretary Clinton'], ['Mr Trump', 'Mrs Trump'], ['President Bush', 'Governor Bush'], ['Prince Mohammed', 'Sheikh Mohammed'], ['Dato Lee', 'Tan Sri Lee']]) {
      expect(foldPersonAliases(pair), pair.join(' / ')).toEqual(pair)
    }
  })

  it('an Italian or Spanish "al" never joins names', () => {
    expect(properNounPhrases('Lionel Messi al Inter Miami per sempre')).toEqual(['Lionel Messi', 'Inter Miami'])
    expect(isTitleCaseCopy('Messi al Inter Miami')).toBe(false)
    expect(properNounPhrases('He met Mohammed bin Rashid al Maktoum there')).toEqual(['Mohammed bin Rashid al Maktoum'])
  })

  it('takes the whole name out of a prompt, and never the English word "bin"', () => {
    expect(redactProtectedPersonNames('Sultan bin Mohammed Al Qasimi by a recycling bin', ['Sultan bin Mohammed Al Qasimi'])).toBe('the subject by a recycling bin')
  })
})

describe('ENG-2403 — a photo of the person at another occasion, on any slide about one event', () => {
  // Staging piece 5dd61d9c, painted render 58501de1 (26 Nov), as stored in its render_metadata: the deck's words, slide 2's
  // subject requirement, and the photo placed on it (Kanye West at the 2009 Tribeca Film Festival, Wikimedia Commons).
  const deck = [
    'Kanye West Abu Dhabi concert confirmed',
    'Kanye West, also known as Ye, is planning a stadium concert in January 2027. The National reports that the show is part of the Ye Live Tour.',
    'The date is January 2, 2027',
    'The National reports that the concert is set to be West\'s first show of the year, opening his 2027 live schedule.',
  ].join(' . ')
  const places = ['Abu Dhabi', 'Zayed Sports City Stadium']
  const dateSlide: CarouselSubjectRequirement = {
    position: 2, kind: 'specific_event', eventLabel: 'concert', requiresExactEvent: true, reasonCodes: ['requires_exact_event_photo'],
    personEntities: [], identityEntities: [], protectedEntities: [], storyEntities: ['Kanye West', 'Abu Dhabi', 'Zayed Sports City Stadium'],
  }
  const tribeca = [
    'David Shankbone / Wikimedia Commons, Public domain',
    '/wiki/File:Kanye_West_at_the_2009_Tribeca_Film_Festival_(cropped).jpg',
    '/wikipedia/commons/1/10/Kanye_West_at_the_2009_Tribeca_Film_Festival_(cropped).jpg',
  ].join(' . ')
  const kanye = { entities: ['Kanye West'], subjects: ['man'], depictsIdentifiablePeople: true, prominentPeople: 1 }
  const gate = (over: { analysis?: typeof kanye; otherOccasion?: boolean; source?: { anotherOccasion: boolean; strong: boolean }; requirement?: CarouselSubjectRequirement; sameEvent?: boolean; occasionSlide?: boolean }) => evaluateCarouselSubjectGate({
    requirement: over.requirement ?? dateSlide,
    candidateId: 'visual-search-image-more-6',
    analysis: over.analysis ?? kanye,
    score: { entityMatch: 1, sameEvent: over.sameEvent ?? false, ...(over.otherOccasion ? { otherOccasion: true } : {}) },
    ...(over.occasionSlide === false ? {} : { occasionSlide: true }),
    ...(over.source ? { occasionSource: over.source } : {}),
  })
  const other = { anotherOccasion: true, strong: false }
  const strong = { anotherOccasion: true, strong: true }
  const clear = { anotherOccasion: false, strong: false }

  it.each([
    [tribeca, true],
    // The other addresses the desk found for the concert (stored in the same render): none names another occasion.
    ['Kanye West’s January 2 Abu Dhabi Concert . /arts-culture/music-stage/2026/11/23/exclusive-kanye-west-to-perform-in-abu-dhabi-on-january-2-with-spectacular-360-degree-show/', false],
    ['yallaabudhabi.ae . /things-to-do/kanye-west-abu-dhabi-concert/', false],
    ['/about/kanye-west/', false],
    ['/photos/43671131358@N01/195028778', false],
    // The review of PR 2815: a page of this very event, in other event words.
    ['Kanye West Abu Dhabi concert: ticket sales launch Friday', false],
    ['Final tickets for Kanye West Abu Dhabi show', false],
    ['Kanye West in Abu Dhabi — Visit Abu Dhabi', false],
    ['Kanye West concert in Abu Dhabi: fans race to buy tickets', false],
    ['Kanye West performs live', false],
    // Camera file numbers, sizes and copyright years are no dates.
    ['IMG_2019_0423.jpg', false], ['DSC_1987.JPG', false], ['IMG_2012.jpg', false], ['Photo © 2018 Getty Images', false], ['/images/1920x1080/kanye-2000px.jpg', false],
    ['كانيه ويست في أبوظبي 1446', false],
    // Another, named or dated occasion.
    ['Kanye West at the Met Gala', true], ['Kanye West at the 2015 Grammys', true], ['Kanye West performing on the Yeezus Tour', true],
    ['Kanye West en concert au festival de Cannes 2009', true], ['Kanye West (2023).jpg', true], ['/photos/12345/2008-11-01-kanye.jpg', true],
    ['Kanye West, Coachella Festival 2025', true],
    // One year back is let be; so is a named event the deck names, or one on a page that gives the deck's place.
    ['Kanye West on tour, 2025', false], ['Kanye West at the Ye Live Tour', false], ['Kanye West at the Zayed Sports City Stadium Concert . Abu Dhabi', false],
  ])('"%s" names another occasion: %s', (source, expected) => {
    expect(sourceNamesAnotherOccasion(source, deck, 2026, places)).toBe(expected)
  })

  it.each([
    // The review's visit deck: the event's own pages in other event words.
    ['Anwar, Xi witness signing of 14 MoUs at Great Hall ceremony — Malay Mail', false],
    ['Anwar meets Xi: leaders hold bilateral meeting in Beijing', false],
    ['Anwar and Xi at a press conference in Beijing', false],
    ['Anwar Ibrahim at the 2019 Boao Forum', true],
  ])('on a visit deck, "%s" names another occasion: %s', (source, expected) => {
    const visit = 'Anwar in Beijing . Prime Minister Anwar Ibrahim began a three-day visit to China on Tuesday. . Xi welcomes Anwar . The two leaders held talks at the Great Hall of the People.'
    expect(sourceNamesAnotherOccasion(source, visit, 2026, ['Beijing', 'China', 'Great Hall of the People'])).toBe(expected)
  })

  it('a festival deck: last year\'s edition is let be, one two or more years back is another occasion, and a stock tag is no named event', () => {
    const fest = 'Sziget Festival returns . The annual festival opens in Budapest this August with 1,000 acts.'
    expect(occasionInSource('Sziget Festival 2025 main stage', fest, 2026)).toEqual(clear)
    expect(occasionInSource('Sziget Festival 2019 crowd . /news/2019/08/sziget-crowd.jpg', fest, 2026)).toEqual(strong)
    expect(sourceNamesAnotherOccasion('crowd at a music festival', fest, 2026)).toBe(false)
    expect(sourceNamesAnotherOccasion('crowd at a music festival . Pexels', deck, 2026, places)).toBe(false)
  })

  it('an old year with a named event is the strong signal; either alone is not', () => {
    expect(occasionInSource(tribeca, deck, 2026, places)).toEqual(strong)
    expect(occasionInSource('Kanye West (2019)', deck, 2026, places)).toEqual(other)
    expect(occasionInSource('Kanye West at the Met Gala', deck, 2026, places)).toEqual(other)
  })

  it.each([
    ['The date is January 2, 2027. The National reports that the concert is set to be West\'s first show of the year.', true],
    ['Kanye West plays his Abu Dhabi show in January', true],
    ['The gig sold out in an hour', true], ['She walked the red carpet at the premiere', true], ['The Grammys are on Sunday', true],
    ['Argentina won the World Cup', true], ['He made a state visit to China', true], ['The tour opens in May', true],
    ['The ruling party won a majority', false], ['It is her final album', false], ['The clinical trial ended early', false],
    ['The product launch is in May', false], ['Match the look with a scarf', false], ['The data shows growth', false],
    ['The figures will show a rise', false], ['A way to show support', false], ['The first show of the year', true],
  ])('"%s" is a slide about one event: %s', (text, expected) => {
    expect(isOccasionSlide(text)).toBe(expected)
  })

  it('refuses the Tribeca photo on the date slide, by its source or by the matcher\'s eye, as no photo policy can overrule', () => {
    expect(gate({ source: other })).toMatchObject({ passed: false, reasonCodes: [PHOTO_FROM_ANOTHER_OCCASION] })
    expect(gate({ source: clear, otherOccasion: true })).toMatchObject({ passed: false, reasonCodes: [PHOTO_FROM_ANOTHER_OCCASION] })
  })

  it('an old year and a named event in its source outweigh the matcher\'s "same event"; a weaker signal does not', () => {
    expect(gate({ sameEvent: true, source: strong }).reasonCodes).toEqual([PHOTO_FROM_ANOTHER_OCCASION])
    expect(gate({ sameEvent: true, source: other, otherOccasion: true }).reasonCodes).not.toContain(PHOTO_FROM_ANOTHER_OCCASION)
  })

  it('leaves alone what it cannot tell is another occasion, a frame of no one, and a slide that is not about one event', () => {
    expect(gate({ source: clear }).reasonCodes).toEqual(['exact_event_not_confirmed'])
    expect(gate({}).reasonCodes).toEqual(['exact_event_not_confirmed'])
    const stadium = { entities: [], subjects: ['stadium'], depictsIdentifiablePeople: false, prominentPeople: 0 }
    expect(gate({ analysis: stadium, source: strong, otherOccasion: true }).reasonCodes).toEqual(['exact_event_not_confirmed'])
    expect(gate({ occasionSlide: false, source: strong, otherOccasion: true }).reasonCodes).toEqual(['exact_event_not_confirmed'])
  })

  it('a slide about "his Abu Dhabi show" is checked though it holds no exact-event word', () => {
    const show: CarouselSubjectRequirement = { ...dateSlide, kind: 'named_person', eventLabel: undefined, requiresExactEvent: false, identityEntities: ['Kanye West'], protectedEntities: ['Kanye West'] }
    expect(gate({ requirement: show, source: other }).reasonCodes).toEqual([PHOTO_FROM_ANOTHER_OCCASION])
    expect(gate({ requirement: show, source: clear }).passed).toBe(true)
  })

  it('a named-person slide about the event refuses it too, and a plain portrait of them is judged as before', () => {
    const cover: CarouselSubjectRequirement = { ...dateSlide, position: 1, kind: 'named_person', eventLabel: 'tour', personEntities: ['Kanye West'], identityEntities: ['Kanye West'], protectedEntities: ['Kanye West', 'Abu Dhabi', 'Zayed Sports City Stadium'] }
    expect(gate({ requirement: cover, source: other }).reasonCodes).toEqual([PHOTO_FROM_ANOTHER_OCCASION])
    expect(evaluateCarouselSubjectGate({
      requirement: cover, candidateId: 'verified-source-image-1', analysis: kanye, occasionSlide: true,
      score: { entityMatch: 1, sameEvent: false, namedPortrait: true },
      portraitSource: { text: 'Kanye West’s January 2 Abu Dhabi Concert: Plans for a 360-Degree Stadium Show', anotherOccasion: false },
    }).reasonCodes).toEqual([NAMED_PERSON_PORTRAIT])
  })
})

describe('ENG-2385 — a portrait of the right person when no photo of the event is found', () => {
  // Production 552d6049, 20 Nov: "award" in the words refused every picture of Francis Halzen.
  const requirement = requirementFor({ protectedEntities: ['Francis Halzen'], identityEntities: ['Francis Halzen'], storyEntities: ['Francis Halzen', 'Takaaki Kajita'], requiresExactEvent: true, eventLabel: 'award' })
  const portrait = {
    requirement,
    candidateId: 'portrait',
    analysis: { entities: ['Francis Halzen'], subjects: ['headshot'], depictsIdentifiablePeople: true, prominentPeople: 1 },
    score: { entityMatch: 1, sameEvent: false, namedPortrait: true },
    portraitSource: { text: 'Francis Halzen, physicist . /people/francis-halzen', anotherOccasion: false },
  }
  const gateFor = (named: string, read: string[], source: string) => evaluateCarouselSubjectGate({
    ...portrait,
    requirement: { ...requirement, protectedEntities: [named], identityEntities: [named] },
    analysis: { ...portrait.analysis, entities: read },
    portraitSource: { text: source, anotherOccasion: false },
  })

  it('passes, as a portrait and never as the event', () => {
    const gate = evaluateCarouselSubjectGate(portrait)
    expect(gate).toMatchObject({ passed: true, reasonCodes: [NAMED_PERSON_PORTRAIT] })
    expect(gate.reasonCodes).not.toContain('exact_event_confirmed')
  })

  it.each([
    ['someone else', { analysis: { ...portrait.analysis, entities: ['Takaaki Kajita'] } }],
    ['a face nobody could name', { analysis: { ...portrait.analysis, entities: [] } }],
    ['the person with someone else named', { analysis: { ...portrait.analysis, entities: ['Francis Halzen', 'Takaaki Kajita'] } }],
    ['a second main person', { analysis: { ...portrait.analysis, prominentPeople: 2 } }],
    ['an uncounted frame', { analysis: { ...portrait.analysis, prominentPeople: undefined } }],
    ['a frame the matcher is not sure is a portrait', { score: { entityMatch: 1, sameEvent: false, namedPortrait: undefined } }],
    ['a second name in Arabic script', { analysis: { ...portrait.analysis, entities: ['Francis Halzen', 'محمد بن راشد'] } }],
    ['only a surname', { analysis: { ...portrait.analysis, entities: ['Halzen'] } }],
    ['a longer name', { analysis: { ...portrait.analysis, entities: ['Francis Halzen Jr'] } }],
    ['a source from another occasion', { portraitSource: { ...portrait.portraitSource, anotherOccasion: true } }],
    ['a source that does not name them', { portraitSource: { text: 'A physicist', anotherOccasion: false } }],
    ['a source nobody read', { portraitSource: undefined }],
  ])('refuses %s', (_, change) => {
    expect(evaluateCarouselSubjectGate({ ...portrait, ...change })).toMatchObject({ passed: false, reasonCodes: ['exact_event_not_confirmed'] })
  })

  it.each([
    // The review, 25 Nov: the Emir's brother was placed for the banker, 2 of 2.
    ['Jassim bin Hamad Al Thani', 'Sheikh Jassim bin Hamad Al Thani', 'File:Jassim bin Hamad bin Khalifa Al Thani.jpg'],
    ['Mohammed bin Rashid Al Maktoum', 'Mohammed bin Rashid Al Maktoum', 'Mohammed bin Rashid bin Mohammed Al Maktoum'],
    ['Khalifa bin Hamad Al Thani', 'Khalifa bin Hamad Al Thani', 'Khalifa bin Hamad bin Khalifa Al Thani'],
    ['Zayed bin Sultan Al Nahyan', 'Zayed bin Sultan Al Nahyan', 'Zayed bin Sultan bin Khalifa Al Nahyan'],
    ['Khalid bin Sultan Al Qasimi', 'Khalid bin Sultan Al Qasimi', 'Khalid bin Sultan bin Mohammed Al Qasimi'],
    // The right name once and another's beside it is doubt too.
    ['Jassim bin Hamad Al Thani', 'Jassim bin Hamad Al Thani', 'Jassim bin Hamad Al Thani . /wiki/Jassim_bin_Hamad_bin_Khalifa_Al_Thani'],
    ['Jassim Al Thani', 'Jassim Al Thani', 'Jassim Al Thani . Jassim bin Hamad Al Thani'],
    ['Donald Trump', 'Donald Trump', 'Donald Trump Jr . Donald Trump'],
  ])('refuses %s, read as %s, from "%s"', (named, read, source) => {
    expect(gateFor(named, [read], source).passed).toBe(false)
  })

  it.each([
    ['Jassim bin Hamad Al Thani', 'Jassim bin Hamad bin Khalifa Al Thani'], ['Mohamed bin Zayed Al Nahyan', 'Mohamed bin Zayed bin Sultan Al Nahyan'],
    ['Hamad bin Khalifa', 'Hamad bin Khalifa'], ['Abdullah bin Abdulaziz', 'Abdullah bin Abdulaziz'], ['Mohammed bin Saud', 'Mohammed bin Saud'], ['Saqr bin Mohammed', 'Saqr bin Mohammed'], ['Mohammed bin Rashid', 'Mohammed bin Rashid'],
    ['Mohamad Fazli', 'Muhammad Fazli'], ['Muhammad Ali', 'Mohamed Ali'], ['Noor bin Ali', 'Noor binti Ali'], ['Anwar Ibrahim', 'Anwar bin Ibrahim'],
    ['Donald Trump', 'Donald Trump Jr'], ['Mahathir Mohamad', 'Mukhriz Mahathir'], ['George Bush', 'George W Bush'], ['Sheikh Mohammed', 'Sheikh Mohamed'], ['Sheikh Mohammed', 'Sheikh Mohammed'],
    ['Sultan Al Qasimi', 'Sultan bin Mohammed Al Qasimi'], ['Najib Razak', 'Mohd Najib bin Abdul Razak'], ['Director Khan', 'Salman Khan'],
  ])('never for %s read as %s', (named, read) => {
    expect(gateFor(named, [read], `${named} . ${read}`).passed).toBe(false)
    expect(gateFor(named, [read], named).passed).toBe(false)
  })

  it.each([
    [['Cristiano Ronaldo', 'MESSI 10']], [['Cristiano Ronaldo', 'MESSI']], [['Cristiano Ronaldo', 'Messi']], [['Cristiano Ronaldo', 'INFN']], [['Cristiano Ronaldo', 'Dubai Ruler Sheikh Mohammed']]
  ])('another reading that could be a name: %j', (read) => {
    expect(gateFor('Cristiano Ronaldo', read, 'Cristiano Ronaldo').passed).toBe(false)
  })

  it.each([
    ['Francis Halzen', ['Francis Halzen', 'Europe 2025'], 'Francis Halzen'],
    ['Anwar Ibrahim', ['Datuk Seri Anwar Ibrahim'], 'Anwar Ibrahim, Prime Minister'],
    ['Sultan bin Mohammed Al Qasimi', ['Sheikh Dr Sultan bin Mohammed Al Qasimi', 'Sharjah'], 'Sharjah Ruler Sheikh Dr. Sultan bin Mohammed Al Qasimi'],
    ['Mohamed bin Zayed Al Nahyan', ['Sheikh Mohamed bin Zayed Al Nahyan'], 'HH Sheikh Mohamed bin Zayed Al Nahyan'],
  ])('for %s, read as %j', (named, read, source) => {
    expect(gateFor(named, read, source).passed).toBe(true)
  })

  it('one of three people the slide names may stand alone, whatever share of them the frame shows', () => {
    const three = { ...requirement, protectedEntities: ['Sourav Ganguly', 'MS Dhoni'], identityEntities: ['Sourav Ganguly', 'MS Dhoni'] }
    const alone = { ...portrait, requirement: three, analysis: { ...portrait.analysis, entities: ['Sourav Ganguly'] }, score: { entityMatch: 0.33, sameEvent: false, namedPortrait: true }, portraitSource: { text: 'Sourav Ganguly', anotherOccasion: false } }
    expect(evaluateCarouselSubjectGate(alone).passed).toBe(true)
    expect(evaluateCarouselSubjectGate({ ...alone, analysis: { ...alone.analysis, entities: ['Sourav Ganguly', 'MS Dhoni'] } }).passed).toBe(false)
  })

  it('refuses another place or a contradiction first, and an event slide that names no person', () => {
    expect(evaluateCarouselSubjectGate({ ...portrait, score: { ...portrait.score, placeMismatch: true } }).reasonCodes).toEqual([PHOTO_SHOWS_WRONG_PLACE])
    expect(evaluateCarouselSubjectGate({ ...portrait, score: { ...portrait.score, contradictsSlide: true } }).reasonCodes).toEqual([PHOTO_CONTRADICTS_SLIDE])
    expect(evaluateCarouselSubjectGate({ ...portrait, requirement: { ...requirement, kind: 'specific_event', identityEntities: [], protectedEntities: [] } }).passed).toBe(false)
  })

  it.each([
    ['Secretary Pete Hegseth meets with Emir Tamim at the Pentagon', 'The award was announced', true],
    ['Kanye West at the 2009 Tribeca Film Festival', 'the tour opens', true],
    ['Keith Urban 2020', 'the awards', true],
    ['Sourav Ganguly (late 2010s)', 'on the tour', true],
    ['Francis Halzen (2025)', 'the award', false],
    ['Francis Halzen wins the award', 'the award', false],
    ['Francis Halzen at the summit', 'the award', true],
    ['Anwar Ibrahim, Prime Minister of Malaysia', 'during a visit', false],
    ['Official portrait taken in March 2026', 'during a visit', false],
  ])('"%s" on "%s": another occasion %s', (source, slide, other) => {
    expect(sourceIsAnotherOccasion(source, slide, 2026)).toBe(other)
  })

  it.each(['Nurul Izzah Anwar Ibrahim at the launch', 'Eric, son of Anwar Ibrahim'])('a source of their child is not them: %s', (text) => {
    const anwar = { ...portrait, requirement: { ...requirement, protectedEntities: ['Anwar Ibrahim'], identityEntities: ['Anwar Ibrahim'] }, analysis: { ...portrait.analysis, entities: ['Anwar Ibrahim'] } }
    expect(evaluateCarouselSubjectGate({ ...anwar, portraitSource: { text, anotherOccasion: false } }).passed).toBe(false)
    expect(evaluateCarouselSubjectGate({ ...anwar, portraitSource: { text: 'Prime Minister Anwar Ibrahim', anotherOccasion: false } }).passed).toBe(true)
  })
})

describe('ENG-2444 — a portrait its own page names, on a slide naming a person and no event', () => {
  // Staging render adf3d064 (27 Nov), the Mattar Al Tayer carousel: slide 2's requirement as stored, and the two Business
  // Year portraits Google found for it (Serper's title and addresses, read 27 Nov), refused as
  // `identity_evidence_unavailable`: one man in the frame, no name read off it. The slide got a held AI likeness.
  const mattar: CarouselSubjectRequirement = {
    position: 2, kind: 'named_person', reasonCodes: ['entity_not_corroborated_by_research', 'requires_named_person_photo', 'picture_brief_names_person'],
    personEntities: ['Mattar Al Tayer'], identityEntities: ['Mattar Al Tayer'], protectedEntities: ['Ministry', 'Energy', 'Al Nahda', 'Mattar Al Tayer'],
    storyEntities: ['Mattar Al Tayer', 'Suhail Al Mazrouei'], requiresExactEvent: false,
  }
  // What `ownSourceText` reads: the page's title, its name, the page's and the file's paths and queries.
  const businessYear = 'Mattar Al Tayer - The Business Year . The Business Year . /interview/mattar-al-tayer/ ?srsltid=AY6E960CzVAZwA5gecaRDRmFhrP0sknBO6xleYmLNG_yFp2Cjra-0LJB . /wp-content/uploads/2022/08/06211822/2ac9fd85-10cd-4e6f-88c6-c8319bdb1c1f.jpg '
  const headshot = { entities: [] as string[], subjects: ['man', 'portrait'], depictsIdentifiablePeople: true, prominentPeople: 1 }
  const gate = (over: Partial<Parameters<typeof evaluateCarouselSubjectGate>[0]> = {}) => evaluateCarouselSubjectGate({
    requirement: mattar,
    candidateId: 'visual-search-image-google-2-2',
    analysis: headshot,
    score: { entityMatch: 0, sameEvent: false, namedPortrait: true },
    portraitSource: { text: businessYear, anotherOccasion: sourceIsAnotherOccasion(businessYear, 'Mattar Al Tayer opens the Al Ittihad Road upgrade', 2026, true) },
    ...over,
  })

  it('is a slide that may take one: a named person, no event', () => {
    expect([takesPagePortrait(mattar), takesPortrait(mattar), takesPortraitForEvent(mattar)]).toEqual([true, true, false])
    expect(takesPagePortrait({ ...mattar, kind: 'generic' })).toBe(false)
    expect(takesPagePortrait({ ...mattar, requiresExactEvent: true })).toBe(false)
  })

  it('places the Business Year portrait as a page portrait, never as the event portrait; unasked, it is refused as on staging', () => {
    expect(gate()).toMatchObject({ passed: true, reasonCodes: [NAMED_PERSON_PAGE_PORTRAIT] })
    expect(gate().reasonCodes).not.toContain(NAMED_PERSON_PORTRAIT)
    expect(gate({ score: { entityMatch: 0, sameEvent: false } })).toMatchObject({ passed: false, reasonCodes: ['identity_evidence_unavailable'] })
  })

  it('a year in its file\'s address is no other occasion on a slide naming no event; an occasion in its words still is', () => {
    expect(sourceIsAnotherOccasion(businessYear, 'Mattar Al Tayer', 2026)).toBe(true)
    expect(sourceIsAnotherOccasion(businessYear, 'Mattar Al Tayer', 2026, true)).toBe(false)
    expect(sourceIsAnotherOccasion('Mattar Al Tayer speaks at the World Government Summit', 'Mattar Al Tayer', 2026, true)).toBe(true)
  })

  it('a plain word ("talks", "interview", "panel") is no named event there: placed, held (review)', () => {
    const talks = 'Mattar Al Tayer talks infrastructure - The Business Year'
    expect(sourceIsAnotherOccasion(talks, 'Mattar Al Tayer', 2026)).toBe(true)
    expect(sourceIsAnotherOccasion(talks, 'Mattar Al Tayer', 2026, true)).toBe(false)
    expect(gate({ portraitSource: { text: talks, anotherOccasion: sourceIsAnotherOccasion(talks, 'Mattar Al Tayer', 2026, true) } }).reasonCodes).toEqual([NAMED_PERSON_PAGE_PORTRAIT])
    expect(sourceIsAnotherOccasion('Mattar Al Tayer on a panel at the Arab Health Expo', 'Mattar Al Tayer', 2026, true)).toBe(true)
  })

  it.each([
    ['a page naming someone else', { portraitSource: { text: 'Suhail Al Mazrouei - The Business Year', anotherOccasion: false } }],
    ['a page naming him and another of the story\'s people', { portraitSource: { text: 'Mattar Al Tayer and Suhail Al Mazrouei inspect the road', anotherOccasion: false } }],
    ['a page of a namesake with a "Jr"', { portraitSource: { text: 'Mattar Al Tayer Jr. - The Business Year', anotherOccasion: false } }],
    ['a page of a son, "bin Mattar Al Tayer"', { portraitSource: { text: 'Rashid bin Mattar Al Tayer - profile', anotherOccasion: false } }],
    ['a page naming no one', { portraitSource: { text: 'The Business Year . /interview/', anotherOccasion: false } }],
    ['a page whose address runs his name on into another', { portraitSource: { text: 'The Business Year . /interview/mattar-al-tayer-alhashimi/', anotherOccasion: false } }],
    ['a page whose caption runs his name on into another', { portraitSource: { text: 'Mattar Al Tayer Alhashimi, investor', anotherOccasion: false } }],
    ['a source from another occasion', { portraitSource: { text: businessYear, anotherOccasion: true } }],
    ['a source nobody read', { portraitSource: undefined }],
    ['a second main person', { analysis: { ...headshot, prominentPeople: 2 } }],
    ['an uncounted frame', { analysis: { ...headshot, prominentPeople: undefined } }],
    ['a frame with a reading that could be a name', { analysis: { ...headshot, entities: ['MESSI 10'] } }],
    ['a frame the matcher is not sure is a portrait', { score: { entityMatch: 0, sameEvent: false, namedPortrait: false } }],
  ])('refuses %s', (_, over) => {
    expect(gate(over).passed).toBe(false)
  })

  it('a page naming the person only as a father ("bin Mohammed bin Rashid") is refused for either portrait (review)', () => {
    const mbr = { ...mattar, personEntities: ['Mohammed bin Rashid'], identityEntities: ['Mohammed bin Rashid'], protectedEntities: ['Mohammed bin Rashid'], storyEntities: ['Mohammed bin Rashid'] }
    const hamdan = { text: 'Sheikh Hamdan bin Mohammed bin Rashid - The Business Year', anotherOccasion: false }
    expect(gate({ requirement: mbr, portraitSource: hamdan }).passed).toBe(false)
    expect(gate({ requirement: mbr, portraitSource: { text: 'Sheikh Mohammed bin Rashid - The Business Year', anotherOccasion: false } }).reasonCodes).toEqual([NAMED_PERSON_PAGE_PORTRAIT])
    // The event slide's portrait, read as him by the matcher: a page of his son is refused there too.
    const event = { requirement: { ...mattar, requiresExactEvent: true, eventLabel: 'visit' }, analysis: { ...headshot, entities: ['Mattar Al Tayer'] }, score: { entityMatch: 1, sameEvent: false, namedPortrait: true } }
    expect(gate({ ...event, portraitSource: { text: 'Rashid bin Mattar Al Tayer - The Business Year', anotherOccasion: false } }).passed).toBe(false)
    expect(gate({ ...event, portraitSource: { text: 'Mattar Al Tayer - The Business Year', anotherOccasion: false } }).reasonCodes).toEqual([NAMED_PERSON_PORTRAIT])
  })

  it('the desk\'s right-person reading is not touched: a caption naming him beside his son still names him (review)', () => {
    const slide = deriveCarouselSubjectRequirements({
      articleTitle: 'Mohammed bin Rashid opens the Blue Line', articleSummary: 'Sheikh Mohammed bin Rashid opened it with Sheikh Hamdan bin Mohammed bin Rashid.',
      verifiedSources: [], slides: [{ position: 1, headline: 'Mohammed bin Rashid opens the Blue Line', body: 'He rode the first train.' }],
    })[0]
    expect(pageAndReadingName(slide, 'Mohammed bin Rashid', 'Sheikh Mohammed bin Rashid with Sheikh Hamdan bin Mohammed bin Rashid at the opening', ['Mohammed bin Rashid']).named).toBe(true)
  })

  it('a frame naming someone else is refused as that, whatever its page says', () => {
    expect(gate({ analysis: { ...headshot, entities: ['Suhail Al Mazrouei'] } })).toMatchObject({ passed: false, reasonCodes: ['depicts_different_person_than_named'] })
  })

  it('a frame the matcher names as him is judged as before, never held', () => {
    expect(gate({ analysis: { ...headshot, entities: ['Mattar Al Tayer'] }, score: { entityMatch: 1, sameEvent: false, namedPortrait: true } }))
      .toMatchObject({ passed: true, reasonCodes: ['named_entity_confirmed'] })
  })

  describe('a page naming the person by a short form, under the ENG-2402 rules', () => {
    const rupa: CarouselSubjectRequirement = { ...mattar, personEntities: ['Rupa Biswas Sen'], identityEntities: ['Rupa Biswas Sen'], protectedEntities: ['Rupa Biswas Sen'], storyEntities: ['Rupa Biswas Sen'] }
    const page = (text: string, requirement = rupa) => gate({ requirement, portraitSource: { text, anotherOccasion: false } })

    it('takes "Rupa Biswas" for "Rupa Biswas Sen", held as a page portrait', () => {
      expect(page('Rupa Biswas, singer, at home in Kolkata').reasonCodes).toEqual([NAMED_PERSON_PAGE_PORTRAIT])
    })

    it.each([
      ['a longer name', 'Rupa Biswas Roy, singer'],
      ['an address running on into another family name', '/uploads/rupa-biswas-roy.jpg'],
      ['a first name alone', 'Rupa, singer'],
    ])('refuses %s', (_, text) => {
      expect(page(text).passed).toBe(false)
    })

    it('refuses a short form another of the story\'s people shares, unless the page writes her whole name', () => {
      const both = { ...rupa, storyEntities: ['Rupa Biswas Sen', 'Rupa Biswas Roy'] }
      expect(page('Rupa Biswas, singer', both).passed).toBe(false)
      expect(page('Rupa Biswas Sen, singer', both).reasonCodes).toEqual([NAMED_PERSON_PAGE_PORTRAIT])
    })

    it('ENG-2471: lettering on an object is not someone else, and opens no pass either', () => {
      // The Week's photo (staging, 28 Nov): Rupa Biswas Sen holding her record "RUPA — Disco Jazz", the title read as a name.
      const cover = { ...headshot, entities: ['Disco Jazz'], objectText: ['Disco Jazz'] }
      const herPage = { text: 'Rupa Biswas Sen, singer, at home in Kolkata', anotherOccasion: false }
      expect(gate({ requirement: rupa, analysis: { ...headshot, entities: ['Disco Jazz'] }, portraitSource: herPage }).reasonCodes).toEqual(['depicts_different_person_than_named'])
      expect(gate({ requirement: rupa, analysis: cover, portraitSource: herPage })).toMatchObject({ passed: false, reasonCodes: [NAME_ONLY_ON_OBJECT_IN_FRAME] })
      // Not the page portrait, nor the own-video still, a frame with no name read off it would get.
      expect(gate({ requirement: rupa, analysis: cover, sourceVideoStill: { pageText: 'Rupa Biswas Sen on Aaj Shanibar' } }).passed).toBe(false)
      // A face it names as someone else is still that.
      expect(gate({ requirement: rupa, analysis: { ...cover, entities: ['Asha Bhosle', 'Disco Jazz'] }, portraitSource: herPage }).reasonCodes).toEqual(['depicts_different_person_than_named'])
      // A face it names as her is her, as before.
      expect(gate({ requirement: rupa, analysis: { ...cover, entities: ['Rupa Biswas Sen', 'Disco Jazz'] }, score: { entityMatch: 0.9, sameEvent: false } }).reasonCodes).toEqual(['named_entity_confirmed'])
    })

    it('a whole name running on into another name is someone else\'s (review)', () => {
      const adams = { ...rupa, personEntities: ['John Adams'], identityEntities: ['John Adams'], protectedEntities: ['John Adams'], storyEntities: ['John Adams'] }
      expect(page('John Adams Smith, musician', adams).passed).toBe(false)
      expect(page('John Adams, musician', adams).reasonCodes).toEqual([NAMED_PERSON_PAGE_PORTRAIT])
    })

    it('a two-word name or one with a joining word has no short form', () => {
      expect(page('Mattar, minister').passed).toBe(false)
      expect(gate({ portraitSource: { text: 'Mattar Tayer - The Business Year', anotherOccasion: false } }).passed).toBe(false)
    })
  })

  it('leaves every other slide as it was: an event slide refuses an unnamed face, a generic one permits it', () => {
    expect(gate({ requirement: { ...mattar, requiresExactEvent: true, eventLabel: 'visit' } }))
      .toMatchObject({ passed: false, reasonCodes: ['exact_event_not_confirmed'] })
    expect(gate({ requirement: { ...mattar, kind: 'generic', identityEntities: [], protectedEntities: [] } }).reasonCodes).toEqual(['unnamed_person_permitted_on_generic_slide'])
  })

  it('an event slide\'s portrait keeps its own code', () => {
    expect(gate({
      requirement: { ...mattar, requiresExactEvent: true, eventLabel: 'visit' },
      analysis: { ...headshot, entities: ['Mattar Al Tayer'] },
      score: { entityMatch: 1, sameEvent: false, namedPortrait: true },
      portraitSource: { text: 'Mattar Al Tayer - The Business Year', anotherOccasion: false },
    })).toMatchObject({ passed: true, reasonCodes: [NAMED_PERSON_PORTRAIT] })
  })
})

describe('ENG-2402 — a real portrait of Rupa Biswas Sen, read by a shorter form of her name', () => {
  // Staging piece 5dd61d9c, render 9b0e5f32 (26 Nov), its news row 1795633570: the story calls her "Rupa Biswas Sen"; the
  // matcher read every portrait of her as "Rupa Biswas", the name her web pages use (indulgexpress's address below was
  // placed on slide 3), so the word-for-word rule refused all five and slide 2 got a held AI likeness. The render keeps
  // no slide words: slide 2's are written from the stored story, with the occasion ("launch") that held it to an event.
  const rupa = 'Rupa Biswas Sen'
  const slide = deriveCarouselSubjectRequirements({
    articleTitle: 'How Rupa Biswas Sen’s *Disco Jazz* Reached GTA 6',
    articleSummary: 'Rupa Biswas Sen’s “Aaj Shanibar,” from her 1982 album Disco Jazz, features on Worldwide FM, an in-game radio station in Grand Theft Auto VI (GTA 6).',
    verifiedSources: [{ title: 'A 44-year-old Bengali disco song is taking the internet by storm after landing in GTA VI - The Hindu', excerpt: 'The year was 1981. Kolkata-based singer Rupa Biswas Sen was on a family vacation in Canada when she recorded the album.' }],
    slides: [{ position: 2, headline: 'Rupa Biswas Sen’s “Aaj Shanibar” plays on Worldwide FM in GTA 6', body: 'The game’s launch brought her 1982 song to millions of players.' }],
    entityKinds: { [carouselEntityKey(rupa)]: 'person', [carouselEntityKey('Canada')]: 'place', [carouselEntityKey('Worldwide FM')]: 'organization', [carouselEntityKey('GTA 6')]: 'other', [carouselEntityKey('Aaj Shanibar')]: 'other' },
  })[0]
  // Its stored address; its title is written from the address (the render keeps no page words).
  const indulgexpress = 'Rupa Biswas’ Bengali disco classic Aaj Shanibar features in GTA 6 radio soundtrack . indulgexpress.com . /culture/music/2026/Nov/21/rupa-biswas-bengali-disco-classic-aaj-shanibar-features-in-gta-6-radio-soundtrack'
  const gulfNews = 'Rupa Biswas Sen\'s 44-year-old Bengali disco hit finds global fame in GTA 6 . gulfnews.com . /entertainment/rupa-biswas-sens-44-year-old-bengali-disco-hit-finds-global-fame-in-gta-6-1.500758707'
  const gate = (read: string[], source: string, named = rupa, storyWords: string[] = [], slideNames: string[] = []) => evaluateCarouselSubjectGate({
    requirement: { ...slide, protectedEntities: [named, ...slideNames], identityEntities: [named], storyEntities: [...slide.storyEntities, ...storyWords] },
    candidateId: 'visual-search-image-3',
    analysis: { entities: read, subjects: ['woman', 'portrait'], depictsIdentifiablePeople: true, prominentPeople: 1 },
    score: { entityMatch: 1, sameEvent: false, namedPortrait: true },
    portraitSource: { text: source, anotherOccasion: false },
  })

  it('the slide names her and an occasion, so a portrait of her may stand there', () => {
    expect(slide).toMatchObject({ kind: 'named_person', requiresExactEvent: true, identityEntities: [rupa] })
  })

  it.each([
    [['Rupa Biswas'], gulfNews], [['Rupa Sen'], gulfNews], [['Rupa Biswas', 'Canada'], gulfNews],
    [['Rupa Biswas'], 'Rupa Biswas’ Bengali disco classic Aaj Shanibar features in GTA 6 radio soundtrack . indulgexpress.com'],
  ])('takes her portrait, read as %j, as a portrait and never as the event', (read, source) => {
    expect(gate(read, source)).toMatchObject({ passed: true, reasonCodes: [NAMED_PERSON_PORTRAIT] })
  })

  it.each([
    ['another first name', ['Mita Biswas Sen'], 'Mita Biswas Sen, singer'],
    ['another first name, on her page', ['Mita Biswas Sen'], gulfNews],
    ['a surname alone', ['Biswas'], gulfNews],
    ['her two surnames alone', ['Biswas Sen'], gulfNews],
    ['her first name alone', ['Rupa'], gulfNews],
    ['another family name', ['Rupa Das'], 'Rupa Das, Kolkata'],
    ['another middle name', ['Rupa Ghosh Sen'], 'Rupa Ghosh Sen'],
    ['a longer name', ['Rupa Biswas Sen Gupta'], gulfNews],
    ['her short name beside another name', ['Rupa Biswas', 'Asha Bhosle'], gulfNews],
    ['a source of someone else by that name', ['Rupa Biswas'], 'Mita Biswas Sen at home'],
    ['a source of her daughter', ['Rupa Biswas'], 'Ria, daughter of Rupa Biswas Sen'],
    ['a source naming nobody', ['Rupa Biswas'], 'A Bengali disco singer'],
  ])('still refuses %s', (_, read, source) => {
    expect(gate(read, source).passed).toBe(false)
  })

  it('a shorter reading that is another person the story names is that person, not her', () => {
    // ENG-2385 — a story name the derivation keeps (not her own short form, or given as a relative) is someone else.
    const two = { ...slide, storyEntities: [...slide.storyEntities, 'Rupa Biswas'] }
    expect(evaluateCarouselSubjectGate({
      requirement: two, candidateId: 'c', analysis: { entities: ['Rupa Biswas'], subjects: [], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 1, sameEvent: false, namedPortrait: true }, portraitSource: { text: gulfNews, anotherOccasion: false },
    }).passed).toBe(false)
  })

  it.each([
    // An initial, a "Jr" and a "bin" name keep the whole name: those short forms are other people.
    ['George W Bush', 'George Bush'], ['Donald Trump Jr', 'Donald Trump'], ['Mohammed bin Rashid Al Maktoum', 'Mohammed Al Maktoum'],
    ['Sultan bin Mohammed Al Qasimi', 'Sultan Al Qasimi'], ['Mohd Najib bin Abdul Razak', 'Najib Razak'], ['Mattar Al Tayer', 'Mattar Al'],
    // A two-word name has no shorter form.
    ['Francis Halzen', 'Halzen'], ['Anwar Ibrahim', 'Anwar'],
  ])('never for %s read as %s', (named, read) => {
    expect(gate([read], `${named} . ${read}`, named).passed).toBe(false)
  })

  // The review of PR 2813: a longer, different person in the source; family-first, four-word and initialled names.
  it.each([
    ['Rupa Biswas Sen', ['Rupa Biswas'], 'Rupa Biswas Roy, singer'],
    ['Rupa Biswas Sen', ['Rupa Biswas Sen'], 'Rupa Biswas Roy, singer'],
    ['Rupa Biswas Sen', ['Rupa Sen'], 'Rupa Sen Gupta portrait'],
    ['Rupa Biswas Sen', ['Rupa Biswas'], 'Rupa Biswas Bengali Disco Classic'],
    ['Rupa Biswas Sen', ['Rupa Biswas'], 'rupa-biswas-roy . /culture/rupa-biswas-roy'],
    ['Donald John Trump', ['Donald Trump'], 'Donald John Trump Jr. portrait'],
    ['Donald John Trump', ['Donald John Trump'], 'Donald John Trump Jr. portrait'],
    ['Kim Jong Un', ['Kim Jong Un'], 'Kim Jong Il official portrait'],
    ['Kim Jong Un', ['Kim Jong'], 'Kim Jong Un official portrait'],
    ['Lee Hsien Loong', ['Lee Hsien Loong'], 'Lee Hsien Yang portrait'],
    ['Lee Hsien Loong', ['Lee Hsien'], 'Lee Hsien Loong portrait'],
    ['Nguyen Phu Trong', ['Nguyen Phu'], 'Nguyen Phu Trong'],
    ['George Herbert Walker Bush', ['George Walker Bush'], 'George Walker Bush portrait'],
    ['George W Bush', ['George W'], 'George W. Romney portrait'],
    ['George H W Bush', ['George H W'], 'George H W Bush'],
    ['Ludwig van Beethoven', ['Ludwig Beethoven'], 'Ludwig Beethoven portrait'],
    ['Juan de la Cruz', ['Juan Cruz'], 'Juan Cruz'],
    ['Jose Luis Rodriguez Zapatero', ['Jose Luis Rodriguez'], 'Jose Luis Rodriguez singer'],
  ])('refuses %s read as %j from "%s"', (named, read, source) => {
    expect(gate(read, source, named).passed).toBe(false)
  })

  it.each([
    ['Rupa Biswas, singer, at home'], ['Singer Rupa Biswas performs in Kolkata'], ['Rupa Biswas Singer'], ['Rupa Biswas'],
  ])('takes "%s" for her: the short form, and no further name after it', (source) => {
    expect(gate(['Rupa Biswas'], source).passed).toBe(true)
  })

  it.each([['Rupa Biswas Roy'], ['Rupa Biswas'], ['Rupa Sen']])('two people in the story share a short form: with "%s" named too, "Rupa Biswas" or "Rupa Sen" is not her', (other) => {
    const two = { ...slide, storyEntities: [...slide.storyEntities, other], entityKinds: { ...slide.entityKinds, [carouselEntityKey(other)]: 'person' as const } }
    const read = other === 'Rupa Sen' ? 'Rupa Sen' : 'Rupa Biswas'
    expect(evaluateCarouselSubjectGate({
      requirement: two, candidateId: 'c', analysis: { entities: [read], subjects: [], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 1, sameEvent: false, namedPortrait: true }, portraitSource: { text: gulfNews, anotherOccasion: false },
    }).passed).toBe(false)
  })

  it('a story name that holds her whole name is her, never another person', () => {
    const own = { ...slide, storyEntities: [...slide.storyEntities, 'Rupa Biswas Sen’s Disco Jazz'] }
    expect(evaluateCarouselSubjectGate({
      requirement: own, candidateId: 'c', analysis: { entities: ['Rupa Biswas'], subjects: [], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 1, sameEvent: false, namedPortrait: true }, portraitSource: { text: gulfNews, anotherOccasion: false },
    }).passed).toBe(true)
  })

  it('the review of PR 2817: an address that runs the short form on into an unknown word refuses it, unless the slide\'s own names use that word', () => {
    // indulgexpress's stored address: "rupa-biswas-bengali-…": "bengali" could be a family name, for all an address says.
    expect(gate(['Rupa Biswas'], indulgexpress).passed).toBe(false)
    // A word of the slide's own names may follow; one the story uses elsewhere may not.
    expect(gate(['Rupa Biswas'], indulgexpress, rupa, ['Bengali']).passed).toBe(false)
    expect(gate(['Rupa Biswas'], indulgexpress, rupa, [], ['Bengali Disco']).passed).toBe(true)
    expect(gate(['Rupa Biswas'], 'Rupa Biswas speaks . /people/rupa-biswas-roy-profile').passed).toBe(false)
    expect(gate(['Rupa Biswas'], 'Rupa Biswas speaks . /2026/11/23/how-rupa-biswas-went-from-a-salt-lake-loft').passed).toBe(true)
    expect(gate(['Rupa Biswas'], 'Rupa Biswas at home; photo rupa biswas roy').passed).toBe(false)
  })

  it.each([
    ['Rupa Biswas Sen', 'Rupa Biswas de Souza poses'], ['Maria Elena Garcia', 'Maria Garcia de la Cruz at the summit'], ['Rupa Biswas Sen', 'Rupa Biswas van Dijk'],
  ])('a joining word after the short form is a longer name: %s on "%s"', (named, source) => {
    const read = named === rupa ? 'Rupa Biswas' : 'Maria Garcia'
    expect(gate([read], source, named).passed).toBe(false)
  })

  it('an ordinary slide matches her as before, and the desk takes a page naming her by the strict short form', () => {
    const page = 'Rupa Biswas’ Bengali disco classic Aaj Shanibar features in GTA 6 radio soundtrack'
    expect(readsAsPerson(slide, rupa, ['Rupa Biswas'])).toBe(true)
    // The desk's right-person check: her page names her "Rupa Biswas" only.
    expect(pageAndReadingName(slide, rupa, page, ['Rupa Biswas'])).toEqual({ named: true, confirmed: true, shortNameOnly: true })
    expect(pageAndReadingName(slide, rupa, 'Rupa Biswas Sen at home', ['Rupa Biswas'])).toEqual({ named: true, confirmed: true, shortNameOnly: false })
    expect(pageAndReadingName(slide, rupa, page, ['Mita Biswas Sen']).confirmed).toBe(false)
    expect(pageAndReadingName(slide, rupa, 'Mita Biswas Sen sings', ['Rupa Biswas']).named).toBe(false)
  })
})

// ENG-2433 (production, 27 Nov) — "Promoter Sia Farr" was read as one person's name with the job glued on, and the app
// drew an AI likeness of that "person". A job title before a name is a title, never part of it.
describe('a job title before a name is not part of it (ENG-2433)', () => {
  const SIA = {
    articleTitle: 'Kanye West to play Abu Dhabi on January 2',
    articleSummary: 'Promoter Sia Farr confirmed the date at Zayed Sports City Stadium.',
    verifiedSources: [{ title: 'Kanye West confirms Abu Dhabi show', excerpt: 'Promoter Sia Farr said tickets go on sale next week.' }],
  }
  const names = (requirement: { protectedEntities: string[]; identityEntities?: string[]; storyEntities?: string[] }) =>
    [...requirement.protectedEntities, ...(requirement.identityEntities ?? []), ...(requirement.storyEntities ?? [])]

  it.each([
    ['in a sentence', { headline: 'Tickets go on sale next week', body: 'Promoter Sia Farr confirmed the date.' }],
    ['as the whole headline', { headline: 'Promoter Sia Farr' }],
  ])('%s: "Promoter Sia Farr" resolves to "Sia Farr"', (_where, copy) => {
    const [requirement] = deriveCarouselSubjectRequirements({ ...SIA, slides: [{ position: 2, ...copy }] })
    expect(names(requirement)).toContain('Sia Farr')
    expect(names(requirement).some((name) => /promoter/i.test(name))).toBe(false)
  })

  it('the cutter splits the run at the job', () => {
    expect(properNounPhrases('Promoter Sia Farr confirmed the date')).toContain('Sia Farr')
    expect(properNounPhrases('Promoter Sia Farr confirmed the date')).not.toContain('Promoter Sia Farr')
  })
})

describe('ENG-2433 review — a job word splits nothing else', () => {
  it('a job word inside a show\'s or an event\'s name is part of it', () => {
    expect(properNounPhrases('Top Chef Middle East returns to Dubai')).not.toContain('Middle East')
    expect(properNounPhrases('Top Chef Middle East returns to Dubai')).toContain('Top Chef Middle East')
  })

  it('a leading "Sultan" stays in the name a headline opens', () => {
    const [requirement] = deriveCarouselSubjectRequirements({
      articleTitle: 'Sultan Al Jaber opens the climate summit',
      articleSummary: 'Sultan Al Jaber opened the summit in Dubai.',
      verifiedSources: [{ title: 'Sultan Al Jaber opens summit', excerpt: 'Sultan Al Jaber opened the summit.' }],
      slides: [{ position: 1, headline: 'Sultan Al Jaber' }],
    })
    expect(requirement.protectedEntities).toContain('Sultan Al Jaber')
    expect(requirement.protectedEntities).not.toContain('Al Jaber')
  })
})

describe('ENG-2385 / ENG-2402 (production 05ae4797, 27 Nov) — the Rupa Biswas Sen deck: real photos of her, not AI likenesses', () => {
  const rupa = 'Rupa Biswas Sen'
  const kinds = {
    [carouselEntityKey(rupa)]: 'person', [carouselEntityKey('Aaj Shanibar')]: 'other', [carouselEntityKey('Disco Jazz')]: 'other',
    [carouselEntityKey('Worldwide FM')]: 'organization', [carouselEntityKey('Grand Theft Auto VI GTA')]: 'organization',
  } as Record<string, CarouselEntityKind>
  // The production deck's words, and its two cited sources (shortened): NDTV calls her "Rupa Sen" too.
  const [cover, visit] = deriveCarouselSubjectRequirements({
    articleTitle: 'Rupa Biswas Sen\'s 44-year-old Bengali disco hit finds global fame in GTA 6',
    articleSummary: 'Singer Rupa Biswas Sen\'s 1982 track Aaj Shanibar features on Worldwide FM, an in-game radio station in Grand Theft Auto VI.',
    verifiedSources: [
      { title: 'Rupa Biswas Sen\'s 44-year-old Bengali disco hit finds global fame in GTA 6', excerpt: 'Singer Rupa Biswas Sen never imagined that a Bengali disco song she recorded more than four decades ago would reach a global audience. The song\'s journey began during Sen\'s visit to Canada, where she met Ashish Khan.' },
      { title: 'Singer Rupa Biswas Sen Reacts As Bengali Disco Track Aaj Shanibar Features In GTA 6', excerpt: 'Will Rupa Sen return to making music now? Released in 1982, Aaj Shanibar was part of Rupa Biswas Sen\'s album Disco Jazz. What other songs were included in Rupa Sen\'s Disco Jazz album?' },
    ],
    slides: [
      { position: 1, headline: 'A 44-year-old Bengali disco song finds new listeners in GTA 6', body: 'Rupa Biswas Sen\'s Aaj Shanibar is playing inside the game. Decades after it was recorded, players are discovering the Bengali track.' },
      { position: 2, headline: 'Meet Aaj Shanibar', body: 'Rupa Biswas Sen recorded the song for her 1982 album Disco Jazz, during a visit to Canada.' },
    ],
    entityKinds: kinds,
  })
  // The four pages production refused her photos from, as the page reader reads them (title — description).
  const indianExpress = { text: 'Bombed debut, dusty record in loft, GTA 6 comeback: The ‘Aaj Shanibar’ journey — Aaj Shanibar, Rupa Biswas recalled, was recorded during her 1982 trip to Canada at a modest studio in Calgary.', address: '/article/cities/kolkata/gta-6-rupa-biswas-aaj-shanibar-comeback-10976298/' }
  const indiaToday = { text: 'GTA 6 features Bengali song Aaj Shanibar. But it was a heartbreak for singer Rupa Biswas — GTA 6: A song that barely sold in 1982 has found a new audience. Rupa Biswas\'s \'Aaj Shanibar\' is now reaching listeners across the world.', address: '/lifestyle/music/story/gta-6-music-radio-stations-rupa-biswas-aaj-shanibar-disco-jazz-album-itspc-3043303-2026-11-21' }
  const ndtv = { text: 'How Bengali Disco Classic Aaj Shanibar Found Its Way Into GTA VI Decades After Its Release', address: '/entertainment/bengali-track-aaj-shanibar-once-struggled-to-find-listeners-now-it-is-part-of-gta-vi-12357817' }
  const read = (requirement: CarouselSubjectRequirement, page: { text: string; address: string }, readings = ['Rupa Biswas']) =>
    pageAndReadingName(requirement, rupa, page.text, readings, page.address)

  it('the story\'s "Rupa Sen" is her own short form: pages naming her "Rupa Biswas" are hers, held for a check', () => {
    expect(cover.storyEntities).not.toContain('Rupa Sen')
    expect(read(cover, indianExpress)).toEqual({ named: true, confirmed: true, shortNameOnly: true })
    expect(read(cover, indianExpress, ['Rupa Sen'])).toEqual({ named: true, confirmed: true, shortNameOnly: true })
  })

  it('an address runs on into a whole story name that is no person, never into one word of it', () => {
    const records = { ...cover, storyEntities: [...cover.storyEntities, 'Roy Records'], entityKinds: { ...cover.entityKinds, [carouselEntityKey('Roy Records')]: 'organization' as const } }
    expect(read(records, { text: 'Rupa Biswas at home', address: '/people/rupa-biswas-roy' }).named).toBe(false)
    expect(read(records, { text: 'Rupa Biswas at home', address: '/people/rupa-biswas-roy-records-launch' }).named).toBe(true)
  })

  it('the page reader\'s " — " between title and description ends her name: "singer Rupa Biswas — GTA 6" is no "Rupa Biswas GTA"', () => {
    expect(read(cover, indiaToday)).toEqual({ named: true, confirmed: true, shortNameOnly: true })
    // A dash with no space, as an address joins words, still runs on into a name.
    expect(read(cover, { text: 'Rupa Biswas—Roy at home', address: '' }).named).toBe(false)
    expect(read(cover, { text: 'Rupa Biswas at home', address: '/people/rupa-biswas-roy' }).named).toBe(false)
  })

  it('an address may run on into a story name the classifier placed as no person ("aaj-shanibar"), on any slide', () => {
    expect(visit.protectedEntities).not.toContain('Aaj Shanibar')
    expect(read(visit, indianExpress)).toEqual({ named: true, confirmed: true, shortNameOnly: true })
  })

  it('the research calling her "Rupa Sen" leaves "Rupa Sen" out of the story\'s other people; a relative stays in', () => {
    expect(visit.storyEntities).not.toContain('Rupa Sen')
    const [bush] = deriveCarouselSubjectRequirements({
      articleTitle: 'George Walker Bush opens his presidential library',
      articleSummary: 'George Walker Bush opened the library on Tuesday, joined by his father, George Bush.',
      slides: [{ position: 1, headline: 'George Walker Bush opens his library', body: 'He thanked the staff.' }],
      entityKinds: { [carouselEntityKey('George Walker Bush')]: 'person', [carouselEntityKey('George Bush')]: 'person' },
    })
    expect(bush.storyEntities).toContain('George Bush')
    expect(pageAndReadingName(bush, 'George Walker Bush', 'Former president George Bush, the 41st president', ['George Bush']).confirmed).toBe(false)
  })

  it('a page that does not name her is still refused, and so is a longer, different name', () => {
    expect(read(cover, ndtv).named).toBe(false)
    expect(read(cover, { text: 'Rupa Biswas Roy, singer, at home', address: '' }).named).toBe(false)
    expect(read({ ...cover, storyEntities: [...cover.storyEntities, 'Rupa Biswas Roy'] }, indianExpress).confirmed).toBe(false)
  })

  it('her 1982 visit to Canada is past background: the slide asks for a photo of her, not of that visit', () => {
    expect(visit).toMatchObject({ kind: 'named_person', identityEntities: [rupa], requiresExactEvent: false })
    expect(visit.eventLabel).toBeUndefined()
    expect(visit.reasonCodes).toContain(PAST_EVENT_BACKGROUND)
    // So a real portrait of her passes the gate there, as on any slide that names her.
    expect(evaluateCarouselSubjectGate({
      requirement: visit, candidateId: 'visual-search-image-11',
      analysis: { entities: [rupa], subjects: ['woman'], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 1, sameEvent: false },
    })).toMatchObject({ passed: true, reasonCodes: ['named_entity_confirmed'] })
    // A face that is someone else is still refused.
    expect(evaluateCarouselSubjectGate({
      requirement: visit, candidateId: 'c',
      analysis: { entities: ['Asha Bhosle'], subjects: ['woman'], depictsIdentifiablePeople: true, prominentPeople: 1 },
      score: { entityMatch: 0, sameEvent: false },
    }).passed).toBe(false)
  })
})

describe('ENG-2385 — eventIsPastBackground: a past event told as background, against an event happening now', () => {
  it.each([
    'Rupa Biswas Sen recorded the song for her 1982 album Disco Jazz, during a visit to Canada.',
    'She won the Filmfare award in 1999.',
    'He met his wife during his 1985 tour of Japan.',
    'Decades ago, she sang at a festival in Kolkata, and recorded the album there years ago.',
    'Headline with no event. Sen first sang the song on a tour in 1984.',
  ])('past: %s', (text) => {
    expect(eventIsPastBackground(text, 2026)).toBe(true)
  })

  it.each([
    // ENG-2403: a slide about the event happening now keeps its event.
    'West\'s Abu Dhabi concert is set for January 2, 2027. The concert will take place at Zayed Sports City Stadium.',
    // The year is the song's; the launch is the news.
    'The game\'s launch brought her 1982 song to millions of players.',
    'The 1982 album gets its first live tour.',
    'She recorded it during a visit to Canada in 1982. She returns to Canada for a tour this week.',
    'He visited the region during his 2025 tour.',
    'She will tour Canada, decades after a 1982 visit there.',
    // The review of PR 2849: the event of the news, told with an old year that belongs to something else.
    'At Sunday\'s Grammy awards, she thanked fans for her 1999 album.',
    'Speaking on a visit to Kolkata on Friday, she recalled recording the song in 1982.',
    'At the festival on Saturday, she sang the song she recorded decades ago.',
    'Kanye West performed songs from his 2004 debut album during last night\'s concert in Abu Dhabi.',
    'During a visit to Canada, she recorded the song.',
    'Rupa Biswas Sen recorded the song in 1982.',
  ])('not past: %s', (text) => {
    expect(eventIsPastBackground(text, 2026)).toBe(false)
  })

  it.each([
    ['At the concert, West performed his 2007 hit Stronger to 60,000 fans.', false],
    ['Kanye West brought out Travis Scott at the Abu Dhabi concert, playing hits from 2010.', false],
    ['During Saturday\'s concert in Abu Dhabi, Kanye West performed songs from his 2004 debut album.', false],
    ['He first played Abu Dhabi at his 2013 concert there.', true],
    ['West last headlined the stadium on his tour in 2013.', true],
  ] as const)('in a story about an event, only a date on the event itself makes it past: %s', (text, past) => {
    expect(eventIsPastBackground(text, 2026, { storyIsAnEvent: true })).toBe(past)
  })

  it('a deck about a concert keeps its concert slide an event slide, with the old year on the album', () => {
    const [slide] = deriveCarouselSubjectRequirements({
      articleTitle: 'Kanye West to perform in Abu Dhabi on January 2 with a 360-degree show',
      articleSummary: 'Kanye West will play Zayed Sports City Stadium on January 2.',
      slides: [{ position: 1, headline: 'Inside the Abu Dhabi show', body: 'At the concert, Kanye West performed his 2007 hit Stronger to 60,000 fans.' }],
      entityKinds: { [carouselEntityKey('Kanye West')]: 'person', [carouselEntityKey('Abu Dhabi')]: 'place' },
    })
    expect(slide).toMatchObject({ requiresExactEvent: true })
    expect(slide.reasonCodes).not.toContain(PAST_EVENT_BACKGROUND)
  })
})
