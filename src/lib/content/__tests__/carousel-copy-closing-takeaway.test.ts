/**
 * ENG-890 follow-up (closing slide) — a carousel lands its point. Staging retest 7bd4c0d9 (Top Glove,
 * Torchlight 10, origin and outlook) ended on slide 6, body only: "The 2026 industry estimate: 418
 * billion capacity against 330 billion demand." and nothing after it. One of Aurum's rejections read
 * "The carousel content has no coherent flow or purpose - it ends abruptly."
 *
 * PR #1254 review round 1: the root was the style's CTA closer taking the storyboard's last beat. The
 * closer is a call to action again; the slide before it is the final STORY slide, and only that slide
 * is held to ending on its takeaway.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import {
  CLOSING_TAKEAWAY_JOB,
  CONCLUDING_STORY_SLIDE_JOB,
  REFERENCE_CTA_NARRATIVE_JOB,
  acceptsClosingTakeawayRepair,
  closingTakeawayRepairRefusal,
  compileCarouselGenerationCopyContracts,
  deckClosesOnCallToAction,
  evaluateCarouselCopyContract,
  finalStorySlidePosition,
  prepareCarouselCopyForSlots,
  rewriteCarouselCopyToFit,
  shortenCarouselCopyToFit,
  unstatedForecast,
  unsupportedTakeaway,
  type CarouselGenerationCopyContract,
} from '@/lib/content/carousel-copy-fit'
import {
  endsOnBareFigure,
  extractStoryBeats,
  isCallToActionBeat,
  isCarouselEndCardSlide,
  readCarouselCopyMeaning,
  readsAsEnglish,
  serializeCarouselCopyMeaning,
  type CarouselCopyMeaningPolicy,
} from '@/lib/content/carousel-copy-meaning'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import { AURUM_PROFILE } from './fixtures/eng890-style-profiles'

/** The six slides staging retest 7bd4c0d9 shipped (content_output 9a7c08a4), verbatim. */
const RETEST_DECK = [
  { headline: 'Top Glove began in Malaysia in 1991 with one production line', body: 'The company started with approximately 100 employees.' },
  { headline: 'Lim Wee Chai founded Top Glove', body: 'It listed on the Kuala Lumpur Stock Exchange, now Bursa Malaysia, in August 2001.' },
  { headline: '', body: 'Top Glove now reports 51 factories and 784 production lines, an expansion from the single line it operated when founded in 1991.' },
  { headline: 'Top Glove’s third-quarter profit rose 133.1% as revenue increased 31.9%', body: 'Quarter ended May 31, 2026: RM80.99 million profit; RM1.10 billion revenue.' },
  { headline: 'Higher volume supported profit, but industry capacity constrains the outlook', body: '9MFY2026 sales volume rose 34%; Top Glove cited pricing and cost controls. Industry capacity exceeds estimated demand.' },
  { headline: '', body: 'The 2026 industry estimate: 418 billion capacity against 330 billion demand.' },
] as const
const ENDING = RETEST_DECK[5].body
const SETUP_THEN_FIGURE = 'Demand recovered through 2025. The 2026 industry estimate: 418 billion capacity against 330 billion demand.'
const LANDED = 'Demand recovered through 2025, but 2026 capacity of 418 billion outruns 330 billion demand, which keeps prices low.'
const ARTICLE = 'Top Glove, founded in 1991 by Lim Wee Chai, runs 51 factories and 784 lines. Demand recovered through 2025. An industry estimate puts 2026 capacity at 418 billion gloves against 330 billion demand, which keeps glove prices low.'
const CTA_LINES = ['Follow Torchlight 10 for more Bursa stories', 'Follow for the Q4 results on 25 November'] as const
const EN: CarouselCopyMeaningPolicy = { totalSlides: 6, painted: true, language: 'en' }

const archetype = (id: string) => DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((entry) => entry.id === id)!
const layout = (headlineSlot: Partial<CarouselTextSlotContract>, bodySlot: Partial<CarouselTextSlotContract>, id: string) => ({
  source: 'reconciled_component_analysis' as const,
  confidence: 0.9,
  warnings: [],
  headlineSlot: { ...archetype(id).slots.headline, minLines: 1, targetLines: 2, maxLines: 4, ...headlineSlot } as CarouselTextSlotContract,
  bodySlot: {
    ...archetype(id).slots.body,
    minLines: 1,
    targetLines: 2,
    maxLines: 4,
    box: { x: 0.06, y: 0.7, width: 0.88, height: 0.24 },
    typography: { family: 'sans' as const, sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 },
    ...bodySlot,
  } as CarouselTextSlotContract,
})
const forbidden = { presence: 'forbidden' as const, minWords: 0, maxWords: 0, minLines: 0, targetLines: 0, maxLines: 0 }

/**
 * The retest's set as its copy_policy recorded it: the style's call-to-action closer at position 6
 * (no headline box, a 6–14 word body) and no brand end card after it; slide 5 a photo explainer.
 */
function retestProfile(slide5Body: Partial<CarouselTextSlotContract> = {}, slide5Headline: Partial<CarouselTextSlotContract> = {}): CarouselStyleProfile {
  return {
    ...AURUM_PROFILE,
    referenceSequence: [
      ...AURUM_PROFILE.referenceSequence.slice(0, 4),
      {
        position: 5,
        archetypeId: 'photo-explainer',
        layout: layout({ presence: 'required', minWords: 4, maxWords: 12, ...slide5Headline }, { presence: 'required', observedWords: 14, minWords: 8, maxWords: 24, ...slide5Body }, 'photo-explainer'),
      },
      {
        position: 6,
        archetypeId: 'close-cta',
        layout: layout(forbidden, { presence: 'required', observedWords: 10, minWords: 6, maxWords: 14 }, 'close-cta'),
      },
    ],
  }
}
const RETEST_PROFILE = retestProfile()

function slideAt(contract: CarouselGenerationCopyContract, headline: string, body = ''): CarouselRenderSlide {
  return {
    position: contract.position,
    kind: contract.kind,
    headline,
    body,
    styleArchetypeId: contract.archetypeId,
    styleArchetypeRole: contract.archetypeRole,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }
}

describe('endsOnBareFigure — the ENDING is judged, and only a bare figure fails (findings 4, 5, 13, 15)', () => {
  it.each([
    [[ENDING]],
    // A setup sentence before it does not excuse a bare figure at the end — in the body or across fields.
    [[SETUP_THEN_FIGURE]],
    [['Top Glove faces an oversupplied market', ENDING]],
  ])('%j → flagged', (texts) => {
    expect(endsOnBareFigure(texts, EN)).toBe(true)
  })

  it.each([
    'Oversupply threatens glove prices.',
    'This squeezes margins.',
    'Top Glove is exposed if prices fall in 2027.',
    'Capacity is 418 billion gloves against 330 billion demand, so prices stay under pressure.',
    'Capacity outruns demand by 88 billion gloves, which keeps prices low.',
    ...CTA_LINES,
    // A verb and a digit say something, even outside the headline verb list.
    'Top Glove’s third-quarter profit rose 133.1% to RM80.99 million.',
    'Margins hinge on 2027 glove prices.',
    // The house splitter keeps "Corp." and "Bhd." inside the sentence: its verb still governs it.
    'Oversupply hurts Top Glove Corp. and Hartalega Holdings Bhd. at 418 billion against 330 billion.',
    // Round 2, finding 9 — an adverb between the subject and its verb.
    'Investors still pay 30% less for glove stocks than in 2021.',
  ])('%s → not flagged', (text) => {
    expect(endsOnBareFigure([text], EN)).toBe(false)
  })

  it.each([
    'What it means: 88 billion spare gloves in 2026.',
    'Two numbers tell the story: 418 billion and 330 billion.',
    'The projected 2026 glut: 88 billion gloves.',
  ])('round 2, finding 9 — a label and its figures: %s → flagged', (text) => {
    expect(endsOnBareFigure([text], EN)).toBe(true)
  })

  it.each([
    // Round 3, finding 3 — nouns that end in -ly are no adverbs, and a verb after its subject is a verb.
    'Oversupply dampens glove prices into 2027.',
    'Supply tightened in July, with 2026 demand at 330 billion.',
  ])('round 3, finding 3 — a takeaway: %s → not flagged', (text) => {
    expect(endsOnBareFigure([text], EN)).toBe(false)
  })

  it.each([
    // An "-ed" adjective is no verb; "versus" is no verb; a copula before a figure phrase says only the figure.
    '418 billion installed capacity against 330 billion estimated demand in 2026.',
    'Margins versus the 2025 peak in 2026.',
    'Capacity is 418 billion gloves in 2026.',
  ])('round 3, finding 3 — a bare ending: %s → flagged', (text) => {
    expect(endsOnBareFigure([text], EN)).toBe(true)
  })

  it('round 3, finding 11 — the tersest English ending reads as English; the Malay one still does not', () => {
    const terse = 'Capacity: 418bn gloves; demand: 330bn.'
    expect(readsAsEnglish(terse)).toBe(true)
    expect(endsOnBareFigure([terse], {})).toBe(true)
    expect(readsAsEnglish('Anggaran industri 2026: kapasiti 418 bilion berbanding permintaan 330 bilion.')).toBe(false)
  })

  it('round 2, finding 7 — an unrecorded language is read from the copy: English is judged, Malay is not', () => {
    const malay = 'Anggaran industri 2026: kapasiti 418 bilion berbanding permintaan 330 bilion.'
    expect(endsOnBareFigure([ENDING], {})).toBe(true)
    expect(endsOnBareFigure([ENDING], undefined)).toBe(true)
    expect(endsOnBareFigure([malay], {})).toBe(false)
    expect(endsOnBareFigure([malay], undefined)).toBe(false)
    // A recorded language decides: Malay is never judged by the English verb list.
    expect(endsOnBareFigure([malay], { language: 'ms' })).toBe(false)
    expect(endsOnBareFigure([ENDING], { language: 'ms' })).toBe(false)
  })
})

describe('A — the style\'s CTA closer is a call to action; the slide before it is the final story slide', () => {
  const contracts = compileCarouselGenerationCopyContracts(RETEST_PROFILE, 6, { meaning: EN, beats: ['Cover', 'Origin', 'Scale', 'Results', 'Outlook: industry capacity exceeds demand'] })
  const reasonsAt = (index: number, headline: string, body: string, meaning = EN, profile = RETEST_PROFILE, deck = contracts) =>
    evaluateCarouselCopyContract(slideAt(deck[index], headline, body), profile, [], meaning).reasons

  it('finding 14 — one rule for how a deck ends', () => {
    expect(deckClosesOnCallToAction(RETEST_PROFILE, EN)).toBe(true)
    expect(finalStorySlidePosition(RETEST_PROFILE, EN)).toBe(5)
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, EN)).toBe(6)
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, { totalSlides: 5, endCard: true })).toBe(4)
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, { totalSlides: 1 })).toBeNull()
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, { totalSlides: 2, endCard: true })).toBeNull()
  })

  it('findings 8 and 9 — the closer takes the CTA job and no beat; the slide before it concludes', () => {
    expect(contracts[5].archetypeRole).toBe('close_cta')
    expect(contracts[5].narrativeJob).toBe(REFERENCE_CTA_NARRATIVE_JOB)
    expect(contracts[4].narrativeJob).toContain('Outlook: industry capacity exceeds demand')
    expect(contracts[4].narrativeJob).toContain(CONCLUDING_STORY_SLIDE_JOB)
    // A deck with no closer ends on its own last slide, told to land it.
    const plain = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 6, { meaning: EN })
    expect(plain[5].narrativeJob).toContain(CLOSING_TAKEAWAY_JOB)
  })

  it('round 2, finding 4 — on 3- and 4-slide decks the last slide is kind receipt or decode, and is told to land the story', () => {
    const beat = `Outlook: ${'industry capacity exceeds estimated demand '.repeat(10)}`.slice(0, 239).trimEnd() + '…'
    const three = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 3, { meaning: { totalSlides: 3, language: 'en' }, beats: [undefined, undefined, beat], newsDeck: true })
    expect(three[2].kind).toBe('receipt')
    expect(three[2].narrativeJob).toContain(CLOSING_TAKEAWAY_JOB)
    expect(three[2].narrativeJob.length).toBeLessThanOrEqual(600)
    const four = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 4, { meaning: { totalSlides: 4, language: 'en' }, beats: [undefined, undefined, undefined, beat], newsDeck: true })
    expect(four[3].kind).toBe('decode')
    expect(four[3].narrativeJob).toContain(CLOSING_TAKEAWAY_JOB)
    expect(four[3].narrativeJob.length).toBeLessThanOrEqual(600)
    // …and it is the slide the check judges.
    expect(evaluateCarouselCopyContract(slideAt(three[2], 'Glove capacity outpaces demand', SETUP_THEN_FIGURE), DEFAULT_CAROUSEL_STYLE_PROFILE, [], { totalSlides: 3, language: 'en' }).reasons)
      .toContain('ending_without_takeaway')
  })

  it('round 2, finding 8 — a 2-slide deck never reserves the closer: the cover hooks, the closer ends the story', () => {
    const meaning: CarouselCopyMeaningPolicy = { totalSlides: 2, painted: true, language: 'en' }
    const twoSlides: CarouselStyleProfile = { ...RETEST_PROFILE, referenceSequence: [RETEST_PROFILE.referenceSequence[0], { ...RETEST_PROFILE.referenceSequence[5], position: 2 }] }
    const deck = compileCarouselGenerationCopyContracts(twoSlides, 2, { meaning })
    expect(deck[1].archetypeRole).toBe('close_cta')
    expect(deckClosesOnCallToAction(twoSlides, meaning)).toBe(false)
    expect(finalStorySlidePosition(twoSlides, meaning)).toBe(2)
    expect(deck[1].narrativeJob).toContain(CLOSING_TAKEAWAY_JOB)
    expect(deck[1].narrativeJob).not.toContain(REFERENCE_CTA_NARRATIVE_JOB)
    expect(deck[0].narrativeJob).not.toContain(CONCLUDING_STORY_SLIDE_JOB)
    // The closer's layout carries the story's end here, so it is judged as the final story slide.
    expect(evaluateCarouselCopyContract(slideAt(deck[1], '', ENDING), twoSlides, [], meaning).reasons).toContain('ending_without_takeaway')
    // Round 3, finding 8 — and it is no end card: prose, not a call to action.
    expect(isCarouselEndCardSlide({ position: 2, styleArchetypeRole: 'close_cta' }, meaning)).toBe(false)
    expect(deck[1].body.textMode).toBe('complete_prose')
    // The reserved closer of a longer deck stays a call to action.
    expect(isCarouselEndCardSlide({ position: 6, styleArchetypeRole: 'close_cta' }, { ...EN, closesOnCallToAction: true })).toBe(true)
    expect(contracts[5].body.textMode).toBe('cta')
  })

  it('round 2, findings 11 and 15 — the deck\'s ending is stored once, and a re-render reads the saved role before the profile', () => {
    const stored = serializeCarouselCopyMeaning({ ...EN, closesOnCallToAction: true })
    expect(stored.closesOnCallToAction).toBe(true)
    // The render-time profile says the closer is gone (DEFAULT), the saved role says it is there.
    const savedCloser = readCarouselCopyMeaning(serializeCarouselCopyMeaning(EN), 6, 'close_cta')!
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, savedCloser)).toBe(5)
    // …and the other way round: the profile has a closer, the saved last slide is a story slide.
    const savedStory = readCarouselCopyMeaning({ ...stored }, 6, 'text_editorial')!
    expect(finalStorySlidePosition(RETEST_PROFILE, savedStory)).toBe(6)
    // No saved role: the stored flag; neither: the profile.
    expect(finalStorySlidePosition(DEFAULT_CAROUSEL_STYLE_PROFILE, readCarouselCopyMeaning(stored, 6)!)).toBe(5)
    expect(finalStorySlidePosition(RETEST_PROFILE, readCarouselCopyMeaning(serializeCarouselCopyMeaning(EN), 6)!)).toBe(5)
  })

  it('round 2, finding 13 — only the fields the repair can rewrite are judged: the headline and the body', () => {
    const withSecondary = { ...slideAt(contracts[4], 'Top Glove faces an oversupplied glove market', LANDED), secondaryBody: '2026: 418 billion versus 330 billion' }
    expect(evaluateCarouselCopyContract(withSecondary, RETEST_PROFILE, [], EN).reasons).not.toContain('ending_without_takeaway')
  })

  it.each([
    'Save and share: keep this for the next results season',
    'Follow Torchlight 10 for daily Bursa stories',
    'Engagement question: Which glove maker are you watching?',
    'Comment below with your pick',
    'Tag a friend who trades gloves',
    'DM us for the full report',
    'Link in bio for the full story',
    'Tell us which stock you are watching',
    'CTA: follow for more',
  ])('round 2, finding 3 — a call-to-action beat: %s', (beat) => {
    expect(isCallToActionBeat(beat)).toBe(true)
  })

  it.each([
    'Market share: Top Glove holds 26% of global supply',
    'Share price: up 12% since the results',
    'Follow-on offering: RM1 billion raised',
    'Comments from the chairman on the outlook',
    // Round 3, finding 7 — the words, without an imperative addressed to the reader.
    'Like its peers, Top Glove cut capacity',
    'Regulatory sign-off: the FDA cleared the new line',
    'Retail investors subscribe 3.2 times',
    'Comment from the CEO on the outlook',
    'Share of market: 26%',
    'Follow the money: where the 2021 windfall went',
  ])('round 2, finding 3 — a story beat, whatever word it starts on: %s', (beat) => {
    expect(isCallToActionBeat(beat)).toBe(false)
  })

  it('findings 8 and 9 — the storyboard\'s ending moves to the last story slide; a CTA beat is dropped', () => {
    const storyboard = (names: string[]) => ({
      graphic_structure: { slides: names.map((name, index) => ({ slide_number: index + 1, section_name: name, purpose: `${name} beat` })) },
    })
    const planned = storyboard(['Cover', 'Origin', 'Scale', 'Results', 'Operating conditions', 'Outlook'])
    // The legacy storyboard of a closer deck (one beat for every slide): its ending moves up.
    expect(extractStoryBeats(planned, 5, { reservedLastSlide: true })).toEqual(['Cover: Cover beat', 'Origin: Origin beat', 'Scale: Scale beat', 'Results: Results beat', 'Outlook: Outlook beat'])
    expect(extractStoryBeats(planned, 6).at(-1)).toBe('Outlook: Outlook beat')
    const withCta = storyboard(['Cover', 'Origin', 'Scale', 'Results', 'Outlook', 'CTA: follow for more'])
    expect(extractStoryBeats(withCta, 5, { reservedLastSlide: true }).at(-1)).toBe('Outlook: Outlook beat')
    // Round 2, finding 3 — the broad recogniser, on an end-card deck too: the story's end survives.
    for (const cta of ['Save and share', 'Follow Torchlight 10 for daily Bursa stories', 'Engagement question']) {
      expect(extractStoryBeats(storyboard(['Cover', 'Origin', 'Results', 'Outlook', cta]), 4, { reservedLastSlide: true })).toEqual([
        'Cover: Cover beat', 'Origin: Origin beat', 'Results: Results beat', 'Outlook: Outlook beat',
      ])
    }
  })

  it('round 3, finding 6 — no closer: beats map 1:1, never moved or dropped (7 sections for 5 slides keep slide 5\'s own)', () => {
    const storyboard = (names: string[]) => ({
      graphic_structure: { slides: names.map((name, index) => ({ slide_number: index + 1, section_name: name, purpose: `${name} beat` })) },
    })
    const seven = storyboard(['Cover', 'Origin', 'Growth', 'Results', 'Operating conditions', 'Outlook', 'Takeaway'])
    expect(extractStoryBeats(seven, 5)).toEqual([
      'Cover: Cover beat', 'Origin: Origin beat', 'Growth: Growth beat', 'Results: Results beat', 'Operating conditions: Operating conditions beat',
    ])
    // A closer deck whose storyboard planned MORE than one beat per slide is no legacy storyboard: 1:1 too.
    expect(extractStoryBeats(seven, 5, { reservedLastSlide: true }).at(-1)).toBe('Operating conditions: Operating conditions beat')
    // A beat planned on a story slide is that slide's, whatever it says.
    expect(extractStoryBeats(storyboard(['Cover', 'Origin', 'Save and share']), 3)).toEqual(['Cover: Cover beat', 'Origin: Origin beat', 'Save and share: Save and share beat'])
  })

  it('finding 1 — a call-to-action slide is never flagged, whatever it carries', () => {
    for (const line of [...CTA_LINES, ENDING]) expect(reasonsAt(5, '', line)).not.toContain('ending_without_takeaway')
    const endCardMeaning: CarouselCopyMeaningPolicy = { totalSlides: 5, endCard: true, painted: true, language: 'en' }
    const deck = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 5, { endCard: true, meaning: endCardMeaning })
    for (const line of CTA_LINES) {
      expect(reasonsAt(4, 'Which glove maker are you watching?', line, endCardMeaning, DEFAULT_CAROUSEL_STYLE_PROFILE, deck)).not.toContain('ending_without_takeaway')
    }
    // …and the slide before the brand end card is the one held to it.
    expect(reasonsAt(3, 'Top Glove faces an oversupplied glove market', SETUP_THEN_FIGURE, endCardMeaning, DEFAULT_CAROUSEL_STYLE_PROFILE, deck)).toContain('ending_without_takeaway')
  })

  it('only the final story slide is flagged: slide 5 here, never a middle slide', () => {
    expect(reasonsAt(4, 'Top Glove faces an oversupplied glove market', SETUP_THEN_FIGURE)).toEqual(['ending_without_takeaway'])
    expect(reasonsAt(4, RETEST_DECK[4].headline, LANDED)).toEqual([])
    expect(reasonsAt(3, RETEST_DECK[3].headline, SETUP_THEN_FIGURE)).not.toContain('ending_without_takeaway')
  })

  it('the operator\'s own line is never flagged; English copy with no recorded language is (round 2, finding 7)', () => {
    expect(reasonsAt(4, 'Top Glove faces an oversupplied glove market', SETUP_THEN_FIGURE, { ...EN, operatorCopy: SETUP_THEN_FIGURE, operatorFields: ['body'] })).toEqual([])
    expect(reasonsAt(4, 'Top Glove faces an oversupplied glove market', SETUP_THEN_FIGURE, { totalSlides: 6, painted: true })).toEqual(['ending_without_takeaway'])
  })

  it('finding 12 — the 5-slide decode case: beat, decode job and the concluding job stay under the 600-character cap', () => {
    const beat = `Outlook: ${'industry capacity exceeds estimated demand '.repeat(10)}`.slice(0, 239).trimEnd() + '…'
    expect(beat.length).toBeLessThanOrEqual(240)
    const deck = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 5, { meaning: { totalSlides: 5, painted: true, language: 'en' }, beats: [undefined, undefined, undefined, beat], newsDeck: true })
    expect(deck[3].kind).toBe('decode')
    expect(deck[3].narrativeJob).toContain('Explain the supported consequence')
    expect(deck[3].narrativeJob).toContain(CONCLUDING_STORY_SLIDE_JOB)
    expect(deck[3].narrativeJob.length).toBeLessThanOrEqual(600)
  })

  it('round 2, finding 1 — the shared guard refuses only a new FIT reason, or (the takeaway its only target) no takeaway', () => {
    expect(acceptsClosingTakeawayRepair(['ending_without_takeaway'], [])).toBe(true)
    expect(closingTakeawayRepairRefusal(['ending_without_takeaway'], ['ending_without_takeaway'])).toContain('still ends on a bare figure')
    expect(closingTakeawayRepairRefusal(['ending_without_takeaway'], ['caveat_slide'])).toContain('hedge')
    // Round 3, finding 5 — beside other targets, fixing one of them is kept; fixing none is not.
    expect(acceptsClosingTakeawayRepair(['story_underfilled', 'ending_without_takeaway'], ['ending_without_takeaway'])).toBe(true)
    expect(closingTakeawayRepairRefusal(['story_underfilled', 'ending_without_takeaway'], ['story_underfilled', 'ending_without_takeaway'])).toContain('fixed nothing')
    expect(acceptsClosingTakeawayRepair(['ending_without_takeaway', 'body_overfilled'], ['ending_without_takeaway'])).toBe(true)
    // A soft note beside a cleared blocking fit reason is kept.
    expect(acceptsClosingTakeawayRepair(['ending_without_takeaway', 'body_overfilled'], ['story_underfilled'])).toBe(true)
    expect(acceptsClosingTakeawayRepair(['ending_without_takeaway', 'body_overfilled'], ['caveat_slide'])).toBe(true)
    expect(closingTakeawayRepairRefusal(['ending_without_takeaway'], ['body_overfilled'])).toContain('broke the slide\'s fit')
  })
})

describe('C and E — the deck pass repairs the final story slide once, from stated facts only', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
    vi.restoreAllMocks()
  })

  const HEADLINE = 'Top Glove faces an oversupplied glove market'
  const fitSlide5 = (body: string, options: { meaning?: CarouselCopyMeaningPolicy; profile?: CarouselStyleProfile; article?: string; headline?: string } = {}) => prepareCarouselCopyForSlots({
    source: { headline: options.headline ?? HEADLINE, body },
    position: 5,
    totalSlides: 6,
    profile: options.profile ?? RETEST_PROFILE,
    articleTitle: 'Top Glove: from one line in 1991 to 95 billion gloves',
    articleSummary: options.article ?? ARTICLE,
    siblingSlides: RETEST_DECK.slice(0, 4).map((slide, index) => ({ position: index + 1, kind: 'news' as const, ...slide })),
    meaning: options.meaning ?? EN,
    beats: [undefined, undefined, undefined, undefined, 'Outlook: Industry capacity exceeds estimated demand — 2026: 418 billion capacity versus 330 billion demand.'],
    newsDeck: false,
  })
  const answer = (body: string, headline = HEADLINE) => JSON.stringify({ headline, body, highlightPhrase: '' })
  const prompts = () => openRouterMock.mock.calls.map((call) => String(call[1]))

  it('the ending is rewritten to its takeaway in ONE call, with the article and the support rule in the prompt', async () => {
    openRouterMock.mockResolvedValue(answer(LANDED))
    const prepared = await fitSlide5(SETUP_THEN_FIGURE)
    expect(prompts()).toHaveLength(1)
    const [prompt] = prompts()
    expect(prompt).toContain('- ending_without_takeaway:')
    expect(prompt).toContain('interprets facts the slide or the article summary already STATE')
    expect(prompt).toContain('The claim gate checks the facts in the body but not an interpretation')
    expect(prompt).not.toContain('The claim gate checks every fact in the body')
    expect(prompt).toContain(`Article summary: ${ARTICLE}`)
    expect(prompt).toContain('Outlook: Industry capacity exceeds estimated demand')
    expect(prompt).not.toContain('This is the END CARD')
    expect(prepared.fitted.body).toBe(LANDED)
    expect(prepared.reasons).toEqual([])
    expect(prepared.rewriteAttempts).toBe(1)
    expect(prepared.droppedFigures).toBeUndefined()
  })

  it('no rewrite lands: the copy is kept as written and flagged for review — never invented', async () => {
    openRouterMock.mockResolvedValue('{}')
    const prepared = await fitSlide5(SETUP_THEN_FIGURE)
    expect(prompts()).toHaveLength(2)
    expect(prepared.fitted.body).toBe(SETUP_THEN_FIGURE)
    expect(prepared.meaningNotes).toEqual(['ending_without_takeaway'])
    expect(prepared.status).toBe('pass')
  })

  it('finding 10 — a forecast of impact the article never states is refused; one it states is kept', async () => {
    const forecast = 'Demand recovered through 2025, but 2026 capacity of 418 billion outruns 330 billion demand and will squeeze margins.'
    expect(unstatedForecast(forecast, ARTICLE)).toBe('will squeeze')
    openRouterMock.mockResolvedValue(answer(forecast))
    const refused = await fitSlide5(SETUP_THEN_FIGURE)
    expect(refused.fitted.body).toBe(SETUP_THEN_FIGURE)
    expect(refused.meaningNotes).toEqual(['ending_without_takeaway'])
    openRouterMock.mockReset()
    openRouterMock.mockResolvedValue(answer(forecast))
    const stated = await fitSlide5(SETUP_THEN_FIGURE, { article: `${ARTICLE} Analysts said oversupply will squeeze margins as capacity outruns demand.` })
    expect(stated.fitted.body).toBe(forecast)
  })

  it('round 2, finding 5 — the month "May", a cause ("is due to") and a past "could" are no forecast', () => {
    expect(unstatedForecast('The quarter ended May 31, 2026, with revenue up 31.9%.', ARTICLE)).toBeNull()
    expect(unstatedForecast('The drop is due to lower demand from hospitals.', ARTICLE)).toBeNull()
    expect(unstatedForecast('In 2020 Top Glove could not keep up with demand.', ARTICLE)).toBeNull()
    expect(unstatedForecast('Oversupply will squeeze margins.', ARTICLE)).toBe('will squeeze')
    expect(unstatedForecast('Prices are expected to fall further.', ARTICLE)).toBe('are expected to fall')
  })

  it('round 2, finding 6 — a takeaway may add no name, figure or impact of its own; one the article states is kept', async () => {
    const impact = 'Demand recovered through 2025, but 2026 capacity of 418 billion outruns 330 billion demand, which squeezes every glove maker\'s margins.'
    expect(unsupportedTakeaway(['', impact], SETUP_THEN_FIGURE, ARTICLE)).toContain('impact the article does not state')
    expect(unsupportedTakeaway(['', impact], SETUP_THEN_FIGURE, `${ARTICLE} Oversupply squeezes glove makers' margins.`)).toBeNull()
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, which helps Hartalega most.'], SETUP_THEN_FIGURE, ARTICLE)).toContain('names what the article does not')
    expect(unsupportedTakeaway(['', 'Capacity outruns demand by 88 billion gloves.'], SETUP_THEN_FIGURE, ARTICLE)).toContain('figure the article does not')
    openRouterMock.mockResolvedValue(answer(impact))
    const refused = await fitSlide5(SETUP_THEN_FIGURE)
    expect(refused.fitted.body).toBe(SETUP_THEN_FIGURE)
    openRouterMock.mockReset()
    openRouterMock.mockResolvedValue(answer(impact))
    const kept = await fitSlide5(SETUP_THEN_FIGURE, { article: `${ARTICLE} Oversupply squeezes glove makers' margins.` })
    expect(kept.fitted.body).toBe(impact)
  })

  it('round 2, finding 2 — a guard refusal is told to the next attempt: the two prompts differ', async () => {
    openRouterMock
      .mockResolvedValueOnce(answer('Demand recovered through 2025. Estimated 2026 figures: 418 billion capacity against 330 billion demand.'))
      .mockResolvedValueOnce(answer(LANDED))
    const prepared = await fitSlide5(SETUP_THEN_FIGURE)
    const [first, second] = prompts()
    expect(prompts()).toHaveLength(2)
    expect(second).not.toBe(first)
    expect(second).toContain('Your previous rewrite of this slide was rejected because: it still ends on a bare figure')
    expect(prepared.fitted.body).toBe(LANDED)
  })

  it('finding 2 — a figure dropped where the slot could hold it is refused', async () => {
    openRouterMock.mockResolvedValue(answer('Demand recovered, but 2026 capacity of 418 billion outruns 330 billion demand, which keeps prices low.'))
    const prepared = await fitSlide5(SETUP_THEN_FIGURE)
    expect(prepared.fitted.body).toBe(SETUP_THEN_FIGURE)
  })

  it('finding 2 — where the slot cannot hold them all, the two kept figures land and the dropped ones are recorded', async () => {
    // No headline box, and the story slide's body floor-raised to 18 words: seven figures need 21.
    const tight = retestProfile({ minWords: 4, maxWords: 9, observedWords: 7 }, forbidden)
    const landed = 'Capacity grew from 2021 to 2024, and 418 billion capacity outruns 330 billion demand, which keeps prices low.'
    openRouterMock.mockResolvedValue(answer(landed, ''))
    const prepared = await fitSlide5('Capacity rose every year from 2021, 2022, 2023 to 2024. 2026: 418 billion versus 330 billion.', { profile: tight, headline: '' })
    expect(prompts()).toHaveLength(1)
    expect(prepared.fitted.body).toBe(landed)
    expect(prepared.droppedFigures).toEqual(['2022', '2023', '2026'])
    expect(prepared.rewriteAttempts).toBe(1)
  })

  it('round 2, finding 1 — a rewrite that clears the blocking overfill but leaves a soft note is kept; never a third call', async () => {
    const overfilled = `Demand recovered through 2025 after two years of destocking across hospitals and clinics in Europe. ${ENDING}`
    const fits = '2025 recovered; 2026 has 418 billion against 330 billion.'
    openRouterMock
      .mockResolvedValueOnce(JSON.stringify({ headline: 'Top Glove faces oversupply', body: fits, highlightPhrase: '' }))
      .mockResolvedValue('{}')
    const prepared = await fitSlide5(overfilled)
    expect(prompts()).toHaveLength(2)
    expect(prepared.fitted.body).toBe(fits)
    expect(prepared.reasons).toEqual(['story_underfilled'])
    expect(prepared.status).toBe('pass')
  })

  it('round 3, finding 5 — [story_underfilled, ending_without_takeaway]: a rewrite that fixes the underfill but still ends bare is kept', async () => {
    const short = '2026 estimate: 418 billion capacity, 330 billion demand.'
    const fuller = 'Demand recovered through 2025; the 2026 estimate: 418 billion capacity against 330 billion demand.'
    openRouterMock.mockResolvedValueOnce(JSON.stringify({ headline: 'Top Glove faces oversupply', body: fuller, highlightPhrase: '' })).mockResolvedValue('{}')
    const prepared = await fitSlide5(short, { headline: 'Top Glove faces oversupply' })
    expect(prompts()).toHaveLength(2)
    expect(prepared.fitted.body).toBe(fuller)
    expect(prepared.reasons).toEqual(['ending_without_takeaway'])
  })

  it('round 3, finding 4 — an impact the slide or the article states, one shared word, a noun, a demonym: all kept', () => {
    const slideSays = 'Oversupply squeezes margins across glove makers.'
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, which squeezes margins.'], slideSays, ARTICLE)).toBeNull()
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, which squeezes margins.'], SETUP_THEN_FIGURE, `${ARTICLE} Oversupply squeezes margins.`)).toBeNull()
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, a hit to glove prices and a source of cost pressure.'], SETUP_THEN_FIGURE, ARTICLE)).toBeNull()
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, which squeezes Malaysian glove makers.'], SETUP_THEN_FIGURE, `${ARTICLE} Oversupply squeezes glove makers in Malaysia.`)).toBeNull()
    // …and an impact nobody states is still refused.
    expect(unsupportedTakeaway(['', 'Capacity outruns demand, which squeezes every glove maker\'s margins.'], SETUP_THEN_FIGURE, ARTICLE)).toContain('impact the article does not state')
  })

  it('round 3, finding 10 — the closing guards read the grounding text (the full article), not only the summary', async () => {
    const impact = 'Demand recovered through 2025, but 2026 capacity of 418 billion outruns 330 billion demand, which squeezes every glove maker\'s margins.'
    const contracts = compileCarouselGenerationCopyContracts(RETEST_PROFILE, 6, { meaning: EN })
    const rewrite = (groundingText?: string) => rewriteCarouselCopyToFit({
      slide: slideAt(contracts[4], 'Top Glove faces an oversupplied glove market', SETUP_THEN_FIGURE),
      metric: { headlineLines: 2, bodyLines: 2, fitScale: 1 },
      profile: RETEST_PROFILE,
      articleTitle: 'Top Glove',
      articleSummary: ARTICLE,
      reasons: ['ending_without_takeaway'],
      siblingSlides: [],
      meaning: EN,
      narrativeJob: contracts[4].narrativeJob,
      ...(groundingText ? { groundingText } : {}),
    })
    openRouterMock.mockResolvedValue(answer(impact))
    expect(await rewrite()).toBeNull()
    expect(await rewrite(`${ARTICLE} Oversupply squeezes glove makers' margins.`)).toMatchObject({ body: impact })
  })

  it('the operator\'s own ending is untouched: no call, no note', async () => {
    const prepared = await fitSlide5(SETUP_THEN_FIGURE, { meaning: { ...EN, operatorCopy: `Slide 5: ${HEADLINE}. ${SETUP_THEN_FIGURE}` } })
    expect(openRouterMock).not.toHaveBeenCalled()
    expect(prepared.fitted.body).toBe(SETUP_THEN_FIGURE)
    expect(prepared.meaningNotes).toBeUndefined()
  })

  it('an ending that already lands is untouched: no call at all', async () => {
    const prepared = await fitSlide5(LANDED)
    expect(openRouterMock).not.toHaveBeenCalled()
    expect(prepared.reasons).toEqual([])
  })
})

describe('D — the render path and old decks', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
    vi.restoreAllMocks()
  })

  it('finding 7 — a CTA slide handed the reason by a deck stored before the rule keeps its END CARD guard and gets no takeaway note', async () => {
    openRouterMock.mockResolvedValue('{}')
    const contracts = compileCarouselGenerationCopyContracts(RETEST_PROFILE, 6, { meaning: EN })
    await rewriteCarouselCopyToFit({
      slide: slideAt(contracts[5], '', ENDING),
      metric: { headlineLines: 0, bodyLines: 2, fitScale: 1 },
      profile: RETEST_PROFILE,
      articleTitle: 'x',
      articleSummary: ARTICLE,
      reasons: ['ending_without_takeaway'],
      siblingSlides: [],
      meaning: EN,
      narrativeJob: contracts[5].narrativeJob,
    })
    const [, prompt] = openRouterMock.mock.calls[0] as [string, string]
    expect(prompt).toContain('This is the END CARD')
    expect(prompt).not.toContain('- ending_without_takeaway:')
  })

  it('finding 7 — the shortener keeps the final story slide\'s takeaway and drops middle sentences first', () => {
    const slots = {
      headline: { presence: 'forbidden', minWords: 0, maxWords: 0 } as never,
      body: { presence: 'required', minWords: 1, maxWords: 16 } as never,
    }
    const body = 'Top Glove runs 51 factories across Malaysia. Profit rose 133.1% in the quarter to May. Oversupply keeps glove prices low.'
    expect(shortenCarouselCopyToFit({ headline: '', body }, slots, { takeaway: true }).body)
      .toBe('Profit rose 133.1% in the quarter to May. Oversupply keeps glove prices low.')
    // Round 2, finding 12 — the takeaway keeps the sentence it refers to: a contiguous tail.
    const antecedent = 'Top Glove runs 51 factories across Malaysia. Capacity outran demand by 88 billion gloves in 2026. This keeps prices low.'
    expect(shortenCarouselCopyToFit({ headline: '', body: antecedent }, slots, { takeaway: true }).body)
      .toBe('Capacity outran demand by 88 billion gloves in 2026. This keeps prices low.')
    // Not the final story slide: the leading sentences, as before.
    expect(shortenCarouselCopyToFit({ headline: '', body }, slots).body)
      .toBe('Top Glove runs 51 factories across Malaysia. Profit rose 133.1% in the quarter to May.')
    // Round 3, finding 1 — a trailing fragment is no takeaway: the leading sentences, as before.
    const fragment = 'Top Glove runs 51 factories. Profit rose 133.1% in the quarter to May. Oversupply keeps glove prices'
    expect(shortenCarouselCopyToFit({ headline: '', body: fragment }, { ...slots, body: { presence: 'required', minWords: 1, maxWords: 12 } as never }, { takeaway: true }).body)
      .toBe('Top Glove runs 51 factories.')
    // Round 3, finding 2 — never a tail that opens on a bare pronoun without its antecedent, or keeps no figure.
    const pronoun = 'Capacity reached 418 billion gloves in 2026. Hospitals kept restocking through the year. That keeps prices low.'
    expect(shortenCarouselCopyToFit({ headline: '', body: pronoun }, { ...slots, body: { presence: 'required', minWords: 1, maxWords: 9 } as never }, { takeaway: true }).body)
      .toBe('Capacity reached 418 billion gloves in 2026.')
    const noFigure = 'Capacity reached 418 billion gloves in 2026. Hospitals kept restocking through the year. Oversupply keeps prices low.'
    expect(shortenCarouselCopyToFit({ headline: '', body: noFigure }, { ...slots, body: { presence: 'required', minWords: 1, maxWords: 11 } as never }, { takeaway: true }).body)
      .toBe('Capacity reached 418 billion gloves in 2026.')
    // A bare-figure last sentence is no takeaway to keep.
    const bare = 'Top Glove runs 51 factories across Malaysia. Profit rose 133.1% in the quarter to May. 2026: 418 billion versus 330 billion.'
    expect(shortenCarouselCopyToFit({ headline: '', body: bare }, slots, { takeaway: true }).body)
      .toBe('Top Glove runs 51 factories across Malaysia. Profit rose 133.1% in the quarter to May.')
  })

  it('finding 6 — the layered render guards its rewrite with the same rule, and tells the shortener which slide lands the story', () => {
    const source = readFileSync(join(__dirname, '../render-html-carousel.ts'), 'utf8')
    const loop = source.slice(source.indexOf('export async function renderHtmlCarouselForRun('))
    expect(loop).toContain("if (lastReasons.includes('ending_without_takeaway')) {")
    expect(loop).toContain('const refusal = closingTakeawayRepairRefusal(before, after)')
    // Round 2, finding 2 — and its refusal is told to the next attempt.
    expect(loop).toContain('refusalMemory.previousRefusal = refusal')
    expect(loop).toContain('finalStorySlidePosition(context.input.styleProfile, meaning) === slide.position')
    expect(loop).toContain("body: operatorField('body'), takeaway: finalStorySlide })")
    // Round 2, finding 14 — this render's cut figures replace the last render's, beside the deck pass's.
    expect(loop).toContain('delete earlierPolicy.render_dropped_figures')
    expect(loop).toContain('render_dropped_figures: [...droppedFigures]')
    // Round 3, finding 10 — the closing guards read the full article, as the deck pass does.
    expect(source).toContain('news!runs_news_id_fkey ( title, search_keyword, summary, deep_research_article,')
    expect(source).toContain('articleGrounding: text(news.deep_research_article) || text(news.summary),')
    expect(loop).toContain('...(context.articleGrounding ? { groundingText: context.articleGrounding } : {}),')
    // Round 2, finding 11 — the re-render reads the saved role of the deck's last slide.
    expect(source).toContain('(storedSlides.at(-1) as { copy_policy?: { archetype_role?: unknown } } | undefined)?.copy_policy?.archetype_role')
  })
})
