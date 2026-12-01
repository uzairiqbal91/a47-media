/**
 * ENG-975 — "exact copy, do not change anything": the operator's copy becomes the deck word for word.
 * The ask (`ownCopyExactAskedFor`, and an own-copy ask in `ownCopyAsk`) and the deterministic split
 * (`exactCopyDeck`, `exactCopyCaption`).
 */
import { describe, expect, it } from 'vitest'

import { passageWords } from '@/lib/content/carousel-copy-meaning'
import {
  buildOwnCopyArticle,
  exactCopyCaption,
  exactCopyDeck,
  headlineOptionPair,
  ownCopyAsk,
  ownCopyExactAskedFor,
  ownCopySlideCount,
  readOwnCopyArticle,
} from '@/lib/content/own-copy'
import { AURUM_DRAFT, AURUM_FOUNDER_DRAFT_11 } from './fixtures/eng890-operator-requests'

describe('ENG-975 — the ask for the copy exactly as written', () => {
  it.each([
    'Make a carousel from this. Exact copy, do not change anything.',
    'Use this exact copy please',
    'Please follow my copy exactly.',
    'Use it word for word',
    'word-for-word please',
    'Paste it verbatim on the slides',
    'Use my copy as-is',
    'use the text as is',
    "Don't change a single word",
    "don't edit any of the copy",
    'Keep every word.',
    'Keep my copy exactly as written.',
    'Leave the wording untouched',
    'Use only this copy. No web search. Make a 5-slide LinkedIn carousel.',
    'Use only this copy.',
    'Use only this text on the slides',
  ])('reads "%s" as an exact ask, and as an own-copy ask', (message) => {
    expect(ownCopyExactAskedFor([message], AURUM_DRAFT)).toBe(true)
    expect(ownCopyAsk(message, AURUM_DRAFT)).toBe('story')
  })

  it.each([
    'Make a carousel from this, tighten the wording where you need to.',
    "It doesn't have to be word for word.",
    "Don't use my copy word for word, polish it.",
    'Not verbatim — rewrite it in our voice.',
    'Follow the brand guide exactly.',
    'Make a news carousel about this exact topic.',
    // Review round 1.
    "Please don't change anything about the design, but tighten the copy",
    "Don't change anything in the headline but shorten the body",
    'Make sure the numbers are exactly as written in the report',
    'Keep it exactly as before but shorter',
    'Quote him verbatim on slide 3',
    'Use the exact words from the CEO quote',
    'Not necessarily word for word',
    'No need to keep it word for word',
    "Don't worry about keeping it verbatim",
    'I wrote it word for word from the interview, please polish it',
  ])('does not read "%s" as an exact ask', (message) => {
    expect(ownCopyExactAskedFor([message], AURUM_DRAFT)).toBe(false)
  })

  it('the newest text that says anything about it decides', () => {
    expect(ownCopyExactAskedFor(['Looks good, go ahead', 'Exact copy, do not change anything'], AURUM_DRAFT)).toBe(true)
    expect(ownCopyExactAskedFor(['Actually it does not need to be word for word', 'Exact copy'], AURUM_DRAFT)).toBe(false)
    // Review round 1 — a newer ask for a rewrite or a report ends it; round 2 — an answer like "storytelling" does not.
    expect(ownCopyExactAskedFor(['Actually polish it, make it storytelling', 'Use it word for word'], AURUM_DRAFT)).toBe(false)
    expect(ownCopyExactAskedFor(['Now make it a news carousel', 'Use it word for word'], AURUM_DRAFT)).toBe(false)
    expect(ownCopyExactAskedFor(['Storytelling', 'Make a carousel from my post, word for word'], AURUM_DRAFT)).toBe(true)
    expect(ownCopyExactAskedFor(['No web search please', 'Use my copy exactly'], AURUM_DRAFT)).toBe(true)
    expect(ownCopyExactAskedFor(["Use my copy exactly, I'll edit the caption later"], AURUM_DRAFT)).toBe(true)
  })

  it('never turns a news ask in the same text into own copy (review round 1)', () => {
    expect(ownCopyAsk("Make a news carousel about this. Use the exact figures, don't change anything in the numbers", AURUM_DRAFT)).toBe('report')
  })

  it('never reads the ask out of the draft itself', () => {
    const draft = `${AURUM_DRAFT}\nWe never change a single word of a founder's story.`
    expect(ownCopyExactAskedFor([`Make a storytelling carousel:\n${draft}`], draft)).toBe(false)
  })

  it('is stored on the grounding article and read back', () => {
    const exact = buildOwnCopyArticle(AURUM_DRAFT, null, { key: 'k', conversation: 'c', exact: true })
    expect(exact.article_detail_json.own_copy.exact).toBe(true)
    expect(readOwnCopyArticle({ source_type: 'operator_copy', article_detail_json: exact.article_detail_json })?.exact).toBe(true)
    const plain = buildOwnCopyArticle(AURUM_DRAFT, null, { key: 'k', conversation: 'c' })
    expect('exact' in plain.article_detail_json.own_copy).toBe(false)
    expect(readOwnCopyArticle({ source_type: 'operator_copy', article_detail_json: plain.article_detail_json })?.exact).toBe(false)
  })
})

describe('ENG-975 — exactCopyDeck: Stephanie\'s founder post, word for word', () => {
  const deck = exactCopyDeck(AURUM_FOUNDER_DRAFT_11)!
  const slidesPart = AURUM_FOUNDER_DRAFT_11.slice(AURUM_FOUNDER_DRAFT_11.indexOf('SLIDE 1'), AURUM_FOUNDER_DRAFT_11.indexOf('\nCAPTION'))

  it('has her eleven slides, the count ENG-974 reads', () => {
    expect(deck.slides).toHaveLength(11)
    expect(ownCopySlideCount(AURUM_FOUNDER_DRAFT_11)).toBe(11)
  })

  it('carries every word of her slides, in order, and not one more', () => {
    const deckWords = passageWords(deck.slides.map((slide) => `${slide.headline}\n${slide.body}`).join('\n'))
    // Her slides' words without the "SLIDE N" lines and the "— CTA" role label.
    const operatorWords = passageWords(slidesPart.replace(/^SLIDE \d+.*$/gm, ''))
    expect(deckWords).toEqual(operatorWords)
  })

  it('a slide\'s first line is its headline and the rest its body, her line breaks kept', () => {
    expect(deck.slides[0]).toEqual({ headline: 'The next stage of growth may ask a founder to stop being the person who solves everything.', body: '' })
    expect(deck.slides[1].headline).toBe('In the early stages, the founder usually knows every supplier, every customer, every payment, every operational problem.')
    expect(deck.slides[1].body).toBe('If something goes wrong, everyone already knows who to call.')
    // ENG-974's proof: the writer turned this headline into "The advantage".
    expect(deck.slides[7]).toEqual({
      headline: 'The founder knows how to do it quickly.',
      body: 'Knows the history behind every decision.\nKnows exactly where the problems are hiding.\nHanding that over can feel like handing over the advantage itself.',
    })
  })

  it('a first line that is a paragraph makes the slide all body, with no headline', () => {
    expect(deck.slides[5]).toEqual({
      headline: '',
      body: "These aren't extra items on the same to-do list. They're longer-term decisions, and they need a different kind of attention than a daily fire needs.",
    })
  })

  it('her own CTA slide is hers, without the "— CTA" label; her title and Pillar lines are no slide', () => {
    expect(deck.slides[10]).toEqual({
      headline: "Save this if you're preparing your company to run without you in every room.",
      body: 'Follow Aurum Story for more on what IPO-readiness actually asks of a founder.',
    })
    expect(deck.slides.some((slide) => /Pillar:|When Everything Still Comes Through You/.test(`${slide.headline} ${slide.body}`))).toBe(false)
  })

  it('her caption is the post caption, verbatim', () => {
    expect(deck.caption).toBe(AURUM_FOUNDER_DRAFT_11.slice(AURUM_FOUNDER_DRAFT_11.indexOf('CAPTION\n') + 'CAPTION\n'.length).trim())
    expect(exactCopyCaption(deck, 2200)).toBe(deck.caption)
  })
})

describe('ENG-975 — exactCopyDeck: other ways copy lays out its slides', () => {
  it('a "Visual:" / "Note:" direction is its own line only: the copy after it stays (review round 1)', () => {
    expect(exactCopyDeck('Slide 1\nVisual: founder at desk\nWe raised $5M.\nSlide 2\nImage: chart\nRevenue tripled.\nNote: keep it calm\nAnd hiring.')!.slides).toEqual([
      { headline: 'We raised $5M.', body: '' },
      { headline: 'Revenue tripled.', body: 'And hiring.' },
    ])
  })

  it('a "Sources:" line is no slide or caption copy (the Sources gate would refuse the deck)', () => {
    const deck = exactCopyDeck('Slide 1\nUnemployment fell to 3%.\nSources: DOSM\nSlide 2\nThe end of an era.\nCaption: Jobs are back.\nSources: DOSM, BNM')!
    expect(deck.caption).toBe('Jobs are back.')
    expect(deck.droppedSourcesLines).toEqual(['Sources: DOSM', 'Sources: DOSM, BNM'])
    expect(exactCopyDeck('Slide 1\nUnemployment fell to 3%.\nSources: DOSM\nSlide 2\nThe end of an era.')!.slides).toEqual([
      { headline: 'Unemployment fell to 3%.', body: '' },
      { headline: 'The end of an era.', body: '' },
    ])
  })

  it('keeps an unmarked cover above "SLIDE 2" (review round 1)', () => {
    expect(exactCopyDeck('The big hook line.\n\nSLIDE 2\nThe middle.\n\nSLIDE 3\nThe close.')!.slides.map((slide) => slide.headline))
      .toEqual(['The big hook line.', 'The middle.', 'The close.'])
  })

  it.each([
    ['Slide 1: #1 mistake founders make\nSlide 2: x', '#1 mistake founders make'],
    ['Slide 1: -40% revenue in a year\nSlide 2: x', '-40% revenue in a year'],
    ['Slide 1: End-to-end encryption matters\nSlide 2: x', 'End-to-end encryption matters'],
    ['Slide 1: ...and then it broke\nSlide 2: x', '...and then it broke'],
    ['Slide 1 — The End\nSlide 2: x', 'The End'],
  ])('never strips real words off a marker line (%#, review round 1)', (copy, headline) => {
    expect(exactCopyDeck(copy)!.slides[0].headline).toBe(headline)
  })

  it('honours "Headline:" / "Body:" labels and leaves "Visual:" direction off the slide', () => {
    const deck = exactCopyDeck('Slide 1\nHeadline: Growth asks more\nBody: Of the founder.\nVisual: a founder at a desk\n\nSlide 2\nBody: Only a body here.\nImage: a chart')!
    expect(deck.slides).toEqual([
      { headline: 'Growth asks more', body: 'Of the founder.' },
      { headline: '', body: 'Only a body here.' },
    ])
  })

  it('keeps the words on a marker\'s own line, past a role label', () => {
    const deck = exactCopyDeck('Slide 1: The hook line.\nThe rest of it.\nSlide 2 (CTA): Save this post.\n**Slide 3 — Closing**\nThe end.\nSlide 4 — Closing thoughts on growth\nMore.')!
    expect(deck.slides).toEqual([
      { headline: 'The hook line.', body: 'The rest of it.' },
      { headline: 'Save this post.', body: '' },
      { headline: 'The end.', body: '' },
      { headline: 'Closing thoughts on growth', body: 'More.' },
    ])
  })

  it('merges "Slide 1 text" and "Slide 1 visual" into one slide, the visual left off', () => {
    expect(exactCopyDeck('Slide 1 text: A\nSlide 1 visual: a photo\nSlide 2 text: B\nSlide 2 visual: a chart\nSlide 3 text: C')!.slides)
      .toEqual([{ headline: 'A', body: '' }, { headline: 'B', body: '' }, { headline: 'C', body: '' }])
  })

  it('reads numbered paragraphs, "---" breaks, then plain paragraphs', () => {
    // Their numbers are their words.
    expect(exactCopyDeck(
      '1. A fluent draft is not a finished piece.\n'
      + '2. Speed is not the same as judgment.\n'
      + '3. Editors still catch the claim that sounds right and is wrong.\n'
      + '4. Readers pay for care, not for a first pass.\n'
      + '5. If we skip the human pass, we publish confidence instead of reporting.',
    )!.slides.map((slide) => slide.headline || slide.body)).toEqual([
      '1. A fluent draft is not a finished piece.',
      '2. Speed is not the same as judgment.',
      '3. Editors still catch the claim that sounds right and is wrong.',
      '4. Readers pay for care, not for a first pass.',
      '5. If we skip the human pass, we publish confidence instead of reporting.',
    ])
    expect(exactCopyDeck('1. The hook line.\n\n**2.** The second point.\nWith a second line.\n\n3/ The close.')!.slides).toEqual([
      { headline: '1. The hook line.', body: '' },
      { headline: '2. The second point.', body: 'With a second line.' },
      { headline: '3/ The close.', body: '' },
    ])
    expect(exactCopyDeck('First slide.\n---\nSecond slide.\nIts body.\n---\nCaption: the post caption.')).toEqual({
      slides: [{ headline: 'First slide.', body: '' }, { headline: 'Second slide.', body: 'Its body.' }],
      caption: 'the post caption.',
      droppedSourcesLines: [],
    })
    expect(exactCopyDeck('A founder knows everything.\n\nThen the IPO changes it.\n\nThe hard part is letting go.')!.slides).toHaveLength(3)
  })

  it('takes a caption pasted above the slides', () => {
    expect(exactCopyDeck('Caption: Big news #ai\n\nSlide 1: We listed today\nSlide 2: x')).toEqual({
      slides: [{ headline: 'We listed today', body: '' }, { headline: 'x', body: '' }],
      caption: 'Big news #ai',
      droppedSourcesLines: [],
    })
  })

  it('with no caption of its own, the caption is its slides\' words, cut at a whole slide', () => {
    const deck = exactCopyDeck('One.\n\nTwo.\nTwo body.\n\nThree.')!
    expect(exactCopyCaption(deck, 2200)).toBe('One.\n\nTwo.\nTwo body.\n\nThree.')
    expect(exactCopyCaption(deck, 20)).toBe('One.\n\nTwo.\nTwo body.')
  })

  it('is null when it cannot be split: no words, more than twenty slides, markers out of order', () => {
    expect(exactCopyDeck('')).toBeNull()
    expect(exactCopyDeck(Array.from({ length: 21 }, (_, index) => `Slide ${index + 1}\nLine ${index + 1}.`).join('\n'))).toBeNull()
    expect(exactCopyDeck('Slide 2\nB.\nSlide 1\nA.')).toBeNull()
  })
})

describe('ENG-2508 — a slide written as "headline" / "body" is two parts, never one headline', () => {
  // Staging fee2a8f3 (Calm Runners, 27 Nov): the operator's slides were each two quoted lines joined by a slash, and the
  // cover shipped `"Your long-run bottle" / "Built for the whole run."` as its headline.
  const CALM_RUNNERS = [
    'Slide 1: "Your long-run bottle" / "Built for the whole run."',
    'Slide 2: "Carry-loop cap" / "Clip it to your running vest."',
    'Slide 3: “Chug lid” / “Fast sips at every stop.”',
  ].join('\n')

  it('splits each slide into its headline and body, without the quote marks', () => {
    expect(exactCopyDeck(CALM_RUNNERS)?.slides).toEqual([
      { headline: 'Your long-run bottle', body: 'Built for the whole run.' },
      { headline: 'Carry-loop cap', body: 'Clip it to your running vest.' },
      { headline: 'Chug lid', body: 'Fast sips at every stop.' },
    ])
  })

  it('keeps a real quote as the headline, quote marks and all', () => {
    expect(exactCopyDeck('Slide 1: "They never look long-term."\nSlide 2: The fund lost 4% in a week.')?.slides[0])
      .toEqual({ headline: '"They never look long-term."', body: '' })
  })
})

describe('ENG-2508 — headlineOptionPair', () => {
  it('reads "A" / "B" (straight or curly quotes, any number of parts) as a headline and what follows it', () => {
    expect(headlineOptionPair('"Your long-run bottle" / "Built for the whole run."')).toEqual({ headline: 'Your long-run bottle', rest: ['Built for the whole run.'] })
    expect(headlineOptionPair('  “Chug lid”/“Fast sips.” / "Every stop."  ')).toEqual({ headline: 'Chug lid', rest: ['Fast sips.', 'Every stop.'] })
  })

  it('leaves a real quote, a quote inside a headline, and a slash in ordinary words alone', () => {
    expect(headlineOptionPair('"They never look long-term."')).toBeNull()
    expect(headlineOptionPair('"Buy now" / "pay later" deals surge in the UAE')).toBeNull()
    expect(headlineOptionPair('Rates rise 24/7 as banks "hold firm"')).toBeNull()
    expect(headlineOptionPair('Black / white: the colours of the season')).toBeNull()
    expect(headlineOptionPair('')).toBeNull()
  })
})
