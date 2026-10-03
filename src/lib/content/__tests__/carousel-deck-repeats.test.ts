/**
 * ENG-918 — no sentence said twice, and no filler, in a deck's copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { isFillerSentence, removeDeckRepeats, repeatsSentence } from '@/lib/content/carousel-deck-repeats'
import { prepareCarouselDeckCopy } from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { ownCopyDraftSlideCap } from '@/lib/content/own-copy'
import { AURUM_DRAFT } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

const CLOSING = "It's a local business that survived the grind, created jobs and reached the main stage. That's worth paying attention to."

/** Prod f3f9428b (30 Sep): the writer's slides, as stored in `source_content`. */
const PROD_SLIDES = [
  { headline: "You've probably driven past three", body: "listed companies today. You just didn't clock it." },
  {
    headline: 'The stock market',
    body: "We talk about the stock market like it's a separate world. A place for fund managers and charts, not the drive to work.",
    secondaryBody: 'A place for fund managers and charts, not the drive to work.',
  },
  {
    headline: '',
    body: 'But look again. The logistics hub moving your parcels. The supplier providing eggs at your usual kopitiam.',
    secondaryBody: 'The manufacturer producing a part in your car.',
  },
  { headline: 'Behind most ticker symbols', body: 'is a founder who started small, sometimes with just one vehicle, and built something that now employs hundreds of people in a town like yours.' },
  { headline: 'Bursa Malaysia', body: `When one of these companies rings the bell at Bursa Malaysia, it isn't only about where the share price opens. ${CLOSING}` },
  { headline: 'Stuck in traffic?', body: `So the next time you're stuck in traffic: how many listed companies do you think you just passed? ${CLOSING}` },
]

describe('removeDeckRepeats — the prod deck', () => {
  it("cuts slide 5's closing paragraph from slide 6, leaving the operator's last line", () => {
    const { slides, records } = removeDeckRepeats(PROD_SLIDES, { operatorCopy: AURUM_DRAFT, filler: true })

    expect(slides[5].body).toBe("So the next time you're stuck in traffic: how many listed companies do you think you just passed?")
    expect(records[5]).toEqual([
      { field: 'body', sentence: "It's a local business that survived the grind, created jobs and reached the main stage.", kind: 'repeat', of: { position: 5, field: 'body' }, action: 'removed' },
      { field: 'body', sentence: "That's worth paying attention to.", kind: 'repeat', of: { position: 5, field: 'body' }, action: 'removed' },
    ])
    // Slide 5 said it first: it keeps it.
    expect(slides[4].body).toBe(PROD_SLIDES[4].body)
    expect(records[4]).toEqual([])
  })

  it('cuts a second text block that repeats its own body, and touches nothing else', () => {
    const { slides, records } = removeDeckRepeats(PROD_SLIDES, { operatorCopy: AURUM_DRAFT, filler: true })
    expect(slides[1].secondaryBody).toBe('')
    expect(records[1]).toEqual([
      { field: 'secondaryBody', sentence: 'A place for fund managers and charts, not the drive to work.', kind: 'repeat', of: { position: 2, field: 'body' }, action: 'removed' },
    ])
    for (const index of [0, 2, 3]) {
      expect(slides[index]).toEqual(PROD_SLIDES[index])
      expect(records[index]).toEqual([])
    }
  })

  it('records only on an exact-copy deck (recordOnly): nothing is cut', () => {
    const { slides, records } = removeDeckRepeats(PROD_SLIDES, { operatorCopy: AURUM_DRAFT, recordOnly: true })
    expect(slides).toEqual(PROD_SLIDES)
    expect(records[5].map((record) => record.action)).toEqual(['kept', 'kept'])
  })
})

describe('removeDeckRepeats — whose repeat it is', () => {
  it('a line the operator wrote twice is theirs: kept and named, never cut', () => {
    const draft = 'We never stopped building.\n\nThe first factory opened in 1998 with twelve workers.\n\nWe never stopped building.'
    const slides = [
      { headline: 'Where it began', body: 'We never stopped building.' },
      { headline: 'The first factory', body: 'The first factory opened in 1998 with twelve workers. We never stopped building.' },
    ]
    const { slides: out, records } = removeDeckRepeats(slides, { operatorCopy: draft })
    expect(out).toEqual(slides)
    expect(records[1]).toEqual([
      { field: 'body', sentence: 'We never stopped building.', kind: 'repeat', of: { position: 1, field: 'body' }, action: 'operator_repeat' },
    ])
  })

  it('a body that only restates its headline is never cut to nothing: kept and named (review round 1)', () => {
    const slides = [
      { headline: 'Survey: 62% of founders skip a salary', body: 'Survey: 62% of founders skip a salary.' },
      { headline: 'Why they skip it', body: 'Survey: 62% of founders skip a salary. Most say cash runs out first.' },
    ]
    const { slides: out, records } = removeDeckRepeats(slides)
    expect(out[0].body).toBe(slides[0].body)
    expect(records[0][0]).toMatchObject({ kind: 'repeat', of: { position: 1, field: 'headline' }, action: 'kept' })
    // Beside a sentence of its own, the repeat goes.
    expect(out[1].body).toBe('Most say cash runs out first.')
  })

  it("the operator's own line never loses to the writer's paraphrase of it (review round 1)", () => {
    const draft = 'Behind most ticker symbols is a founder who started small with just one vehicle.\n\nThat is worth your attention.'
    const slides = [
      { headline: 'The founders', body: 'Most ticker symbols hide a founder who started small with one vehicle.' },
      { headline: 'Behind the ticker', body: 'Behind most ticker symbols is a founder who started small with just one vehicle.' },
    ]
    const { slides: out, records } = removeDeckRepeats(slides, { operatorCopy: draft })
    expect(out).toEqual(slides)
    expect(records[1][0]).toMatchObject({ kind: 'repeat', of: { position: 1 }, action: 'kept' })
  })

  it('a sentence wrapped across two lines is one sentence: no half of it is cut (review round 1)', () => {
    const slides = [
      { headline: 'Rates on hold', body: 'The central bank held rates.' },
      { headline: 'What comes next', body: 'Economists expect the central bank\nheld rates to stay until spring. Wages rise.' },
    ]
    expect(removeDeckRepeats(slides).slides).toEqual(slides)
  })

  it('negation and word order tell two sentences apart (review round 1)', () => {
    expect(repeatsSentence('The ministry will not raise fuel prices in June.', 'The ministry will raise fuel prices in June.')).toBe(false)
    expect(repeatsSentence("Malaysia's exports to China rose sharply last quarter.", "China's exports to Malaysia rose sharply last quarter.")).toBe(false)
    expect(repeatsSentence('Exports fell 5% and imports rose 3% in May.', 'Exports rose 5% and imports fell 3% in May.')).toBe(false)
  })

  it('direction words, a different name or a different figure make a different fact (review round 2)', () => {
    expect(repeatsSentence('Prices went down in Kuala Lumpur last week.', 'Prices went up in Kuala Lumpur last week.')).toBe(false)
    expect(repeatsSentence('Sales rose less than analysts expected this quarter.', 'Sales rose more than analysts expected this quarter.')).toBe(false)
    expect(repeatsSentence("Malaysia's palm oil exports to China rose 12% in September.", "Malaysia's palm oil exports to India rose 12% in September.")).toBe(false)
    expect(repeatsSentence("Malaysia's palm oil exports to India rose 15% in September.", "Malaysia's palm oil exports to India rose 12% in September.")).toBe(false)
    // The same fact with a word dropped is still a repeat.
    expect(repeatsSentence("Malaysia's palm oil exports to India rose 12% in September.", "Malaysia's palm oil exports to India rose a strong 12% in September.")).toBe(true)
  })

  it('a near-duplicate (a word changed) is a repeat; two different facts on one beat are not', () => {
    expect(repeatsSentence(
      'The logistics hub moving your parcels is a listed company too.',
      'The logistics hub moving your parcels is a listed company.',
    )).toBe(true)
    expect(repeatsSentence('The fund rose 10% in March on strong inflows.', 'The fund fell 4% in April on heavy redemptions.')).toBe(false)
  })

  it('a sentence repeats itself (the degenerate case); a two-word beat is never policed', () => {
    expect(repeatsSentence(CLOSING, CLOSING)).toBe(true)
    expect(repeatsSentence('Look again.', 'Look again.')).toBe(false)
  })

  it('a news deck (no draft) still loses a repeated sentence', () => {
    const slides = [
      { headline: 'GB bond yields jump', body: 'The 10-year yield fell 10% in a week.' },
      { headline: 'What moved it', body: 'Inflation data surprised. The 10-year yield fell 10% in a week.' },
    ]
    const { slides: out } = removeDeckRepeats(slides)
    expect(out[1].body).toBe('Inflation data surprised.')
  })
})

describe('filler', () => {
  it.each([
    'In conclusion, the listing is a milestone.',
    "That's why it matters.",
    'This matters.',
    "That's the train journey time to know when weighing your travel options.",
    'Check which departure suits your trip before you plan around the train.',
    'Only time will tell.',
  ])('"%s" is filler', (sentence) => {
    expect(isFillerSentence(sentence)).toBe(true)
  })

  it.each([
    "That's worth paying attention to.",
    'The train takes 57 minutes from Abu Dhabi to Dubai.',
    'This matters because jobs are local.',
    "That's the number to watch: RM10bn by 2027.",
    'Check whether your flight runs before you leave: AirAsia cancelled 40 flights.',
    'In short, the bank cut rates by 50 basis points on Tuesday after a long meeting.',
    'Check the timetable: trains run every 40 minutes.',
  ])('"%s" is not', (sentence) => {
    expect(isFillerSentence(sentence)).toBe(false)
  })

  it("is cut only when asked for (own copy) and never from the operator's own lines", () => {
    const draft = 'Our first shop opened in Ipoh in 2009.\n\nIn conclusion, we are still a family business.'
    const slides = [
      { headline: 'Where it began', body: 'Our first shop opened in Ipoh in 2009. In conclusion, the shop is a milestone.' },
      { headline: 'Today', body: 'In conclusion, we are still a family business.' },
    ]
    expect(removeDeckRepeats(slides, { operatorCopy: draft }).slides).toEqual(slides)
    const { slides: out, records } = removeDeckRepeats(slides, { operatorCopy: draft, filler: true })
    expect(out[0].body).toBe('Our first shop opened in Ipoh in 2009.')
    expect(records[0]).toEqual([{ field: 'body', sentence: 'In conclusion, the shop is a milestone.', kind: 'filler', action: 'removed' }])
    expect(out[1]).toEqual(slides[1])
  })

  it("never cuts the operator's own short line, however filler-like (review round 1)", () => {
    const draft = 'We opened our second shop in Penang this week, after six years in Ipoh.\n\nStay tuned.'
    const slides = [{ headline: 'Penang, at last', body: 'We opened our second shop in Penang this week, after six years in Ipoh. Stay tuned.' }]
    expect(removeDeckRepeats(slides, { operatorCopy: draft, filler: true }).slides).toEqual(slides)
  })
})

describe('ownCopyDraftSlideCap', () => {
  it("is the prod draft's seven paragraphs", () => {
    expect(ownCopyDraftSlideCap(AURUM_DRAFT)).toBe(7)
  })

  it('a short one-paragraph draft is one slide, and the caption never counts', () => {
    expect(ownCopyDraftSlideCap('We started in a garage. We sold to friends first. Then a shop called. Now we ship worldwide.')).toBe(1)
    expect(ownCopyDraftSlideCap('One.\n\nTwo is here.\n\nThree is here.\n\nCAPTION\nA long caption.\n\nWith paragraphs.')).toBe(3)
    expect(ownCopyDraftSlideCap('')).toBeNull()
  })

  it('a draft of a few long paragraphs is sized by its words, never past its sentences (review round 1)', () => {
    const paragraph = Array.from({ length: 5 }, (_, index) => `Sentence ${index + 1} of this paragraph carries about twenty words of real copy about the business and its people today.`).join(' ')
    expect(ownCopyDraftSlideCap(`${paragraph}\n\n${paragraph}`)).toBe(8)
    // Review round 2 — a 40-word, three-sentence paragraph is two slides, not one.
    expect(ownCopyDraftSlideCap('We started in a garage in Klang with one van and two cousins. We sold to friends and family for a year before a shop called. Now we ship to every state, and our cousins still drive.')).toBe(2)
  })
})

describe('prepareCarouselDeckCopy — the deck pass', () => {
  const base = {
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    articleTitle: 'Listed companies are local businesses',
    articleSummary: 'Bursa Malaysia lists many local businesses.',
    runId: 'run-918',
  }
  const sources = [
    { headline: 'You have probably driven past three listed companies', body: 'You just did not clock it, because the stock market feels like a separate world.' },
    { headline: 'Behind most ticker symbols is a founder', body: `A founder who started small and built something in a town like yours. ${CLOSING}` },
    { headline: 'So the next time you are stuck in traffic', body: `How many listed companies do you think you just passed today? ${CLOSING}` },
  ]
  beforeEach(() => {
    delete process.env.OPENROUTER_API_KEY
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('cuts the repeat before fitting and records it on the slide', async () => {
    const prepared = await prepareCarouselDeckCopy({ ...base, sources, meaning: { totalSlides: 3, operatorCopy: AURUM_DRAFT } })
    expect(prepared[2].fitted.body).toBe('How many listed companies do you think you just passed today?')
    expect(prepared[2].source.body).toBe('How many listed companies do you think you just passed today?')
    expect(prepared[2].repeats?.map((record) => [record.kind, record.of?.position, record.action])).toEqual([
      ['repeat', 2, 'removed'],
      ['repeat', 2, 'removed'],
    ])
    expect(prepared[1].repeats).toBeUndefined()
    expect(openRouterMock).not.toHaveBeenCalled()
  })

  it('on an exact-copy deck only names it: every word stays', async () => {
    const prepared = await prepareCarouselDeckCopy({ ...base, sources, meaning: { totalSlides: 3, operatorCopy: AURUM_DRAFT, exactCopy: true } })
    expect(prepared[2].fitted.body).toBe(sources[2].body)
    expect(prepared[2].repeats?.map((record) => record.action)).toEqual(['kept', 'kept'])
  })
})
