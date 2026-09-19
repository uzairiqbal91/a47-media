import { describe, expect, it } from 'vitest'
import {
  deriveCarouselSubjectRequirements,
  entityNamesAlign,
  evaluateCarouselSubjectGate,
  isTitleCaseCopy,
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
