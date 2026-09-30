/**
 * ENG-890 follow-up — slides whose message is an absence. Staging run ffaf47da (Top Glove, Torchlight
 * 10, GPT-6 Sol) shipped six slides; the writer's caveats were statements about the world, not about
 * "the supplied sources", so the meta-source detector passed all of them — the cover among them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  acceptsCoverCaveatRepair,
  addsFitReason,
  compileCarouselGenerationCopyContracts,
  coverCaveatCut,
  coverHeadlineIsCaveat,
  evaluateCarouselCopyContract,
  prepareCarouselDeckCopy,
  type CarouselGenerationCopyContract,
} from '@/lib/content/carousel-copy-fit'
import {
  caveatClauses,
  coverHeadlineWithoutCaveat,
  isCaveatCopy,
  type CarouselCopyMeaningPolicy,
} from '@/lib/content/carousel-copy-meaning'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { AURUM_PROFILE } from './fixtures/eng890-style-profiles'

/** The six slides staging run ffaf47da shipped, verbatim. */
const TOP_GLOVE_DECK = [
  {
    headline: 'Bursa Malaysia-listed Top Glove reports higher profits, but capacity use is not quantified',
    body: 'The latest reported quarter ended May 31, 2026.',
  },
  {
    headline: "Top Glove's profit recovery began in FY2025",
    body: 'The Star reported a RM64.88 million loss in FY2024, followed by RM109.07 million net profit and RM3.49 billion revenue in FY2025.',
  },
  {
    headline: 'The Star reported a RM64.88 million loss in FY2024, followed by RM109.07 million net profit and RM3.49 billion revenue in FY2025.',
    body: '',
  },
  {
    headline: "Top Glove's third-quarter profit rose 133.1% to RM80.99 million",
    body: 'Revenue reached RM1.10 billion, The Edge Malaysia reported.',
  },
  {
    headline: "Top Glove's 95 billion-glove annual capacity is not actual output",
    body: 'The Edge Malaysia reported 51 factories and 784 lines. Utilisation is unquantified, so installed capacity alone cannot establish profitable output.',
  },
  {
    headline: 'Top Glove said nitrile-latex supply had stabilised by June 2026; flexible lines offer options, not a quantified utilisation outlook',
    body: 'Read the dated results alongside the capacity figure, not as a measure of output.',
  },
] as const

const ARTICLE = 'Top Glove’s net profit for the third quarter ended May 31, 2026 rose 133.1% to RM80.99 million on revenue of RM1.10 billion, The Edge Malaysia reported. The group runs 51 factories with 784 production lines and an installed capacity of 95 billion gloves a year.'

describe('the writer\'s own hedges are caveats (staging ffaf47da)', () => {
  it.each([
    ['slide 1 headline', TOP_GLOVE_DECK[0].headline],
    ['slide 5 headline', TOP_GLOVE_DECK[4].headline],
    ['slide 5 body', TOP_GLOVE_DECK[4].body],
    ['slide 6 headline', TOP_GLOVE_DECK[5].headline],
    ['slide 6 body', TOP_GLOVE_DECK[5].body],
  ])('%s is flagged', (_label, text) => {
    expect(isCaveatCopy(text)).toBe(true)
  })

  it.each([
    ['slide 1 body', TOP_GLOVE_DECK[0].body],
    ['slide 2 headline', TOP_GLOVE_DECK[1].headline],
    ['slide 2 body', TOP_GLOVE_DECK[1].body],
    ['slide 3 headline', TOP_GLOVE_DECK[2].headline],
    ['slide 4 headline', TOP_GLOVE_DECK[3].headline],
    ['slide 4 body', TOP_GLOVE_DECK[3].body],
  ])('%s — a reported fact — is not', (_label, text) => {
    expect(isCaveatCopy(text)).toBe(false)
  })

  it.each([
    'Terms of the deal were not disclosed',
    'The company did not disclose the price',
    'The cause of the fire is still unclear, police said',
    'Revenue was not affected, the company said',
    // ENG-890 review round 3 already held these to be news; the new family must not undo that.
    'How the agent got in remains unclear.',
    // PR #1266 review, finding 1 — its present tense ("The report does not establish…") is prod
    // 5014be91's caveat about our own source; the past tense narrates somebody else's report.
    'The report did not establish whether company proceeds will create local jobs or expand supply chains.',
    'Analysts said installed capacity is not the same as output, according to the note.',
    'The target is an aspiration, not a forecast, the chief executive said.',
    // PR #1247 review, finding 6 — facts, not the writer's hedges.
    'Top Glove was not established until 1991, when Lim Wee Chai opened his first factory',
    'Prosecutors cannot prove intent without the missing emails',
    'Investigators cannot establish a motive yet',
    'The footage is not evidence of a cover-up',
    'Take the MRT as the fastest way into the city',
    // PR #1247 review round 2, finding 10 — "forecast" (and "quantified") as a VERB is someone's position.
    'Analysts had not forecast the RM80 million loss',
    'The RM80 million loss was a loss analysts had not forecast',
    'Top Glove has not quantified the cost of the new lines',
    // PR #1247 review round 3, finding 8 — findings reported with found / ruled / concluded …, and a
    // fact-check of a picture.
    'Negligence was not established, the court ruled',
    'A causal link was not established, the study found',
    'The toll is not quantified, regulators estimated',
    'The fault is not proven, the inquiry concluded',
    'The viral clip is not actual footage of the flood',
    'These are not actual photos of the Klang factory',
  ])('a reporter\'s absence stays news: %s', (text) => {
    expect(isCaveatCopy(text)).toBe(false)
  })

  it('an attributed first clause does not excuse a hedge after ", but" or ";"', () => {
    expect(caveatClauses(TOP_GLOVE_DECK[0].headline)).toEqual([
      'Bursa Malaysia-listed Top Glove reports higher profits',
      'but capacity use is not quantified',
    ])
    expect(caveatClauses(TOP_GLOVE_DECK[5].headline)).toHaveLength(2)
    expect(isCaveatCopy('Top Glove reports higher profits')).toBe(false)
  })

  it('finding 7 — attribution is a reporting VERB with a subject, never a noun or a compound', () => {
    expect(isCaveatCopy('Value-added output is not quantified')).toBe(true)
    expect(isCaveatCopy('Quarterly reports are not a measure of output')).toBe(true)
    expect(isCaveatCopy('The reported quarter is not a measure of output')).toBe(true)
    // …and a real reporting verb still makes it reporting.
    expect(isCaveatCopy('Utilisation is not quantified, the company said')).toBe(false)
    expect(isCaveatCopy('Top Glove added that utilisation is not quantified')).toBe(false)
    expect(isCaveatCopy('Utilisation is not quantified, according to The Edge Malaysia')).toBe(false)
  })

  it('round 2, finding 11 — the contrast splits without its comma, and a relative clause is its own claim', () => {
    expect(isCaveatCopy('Top Glove reports higher profits but capacity use is not quantified')).toBe(true)
    expect(isCaveatCopy('The Edge reported 51 factories whose capacity is not actual output')).toBe(true)
    expect(caveatClauses('Top Glove reports higher profits but capacity use is not quantified')).toEqual([
      'Top Glove reports higher profits',
      'but capacity use is not quantified',
    ])
    expect(caveatClauses('The Edge reported 51 factories whose capacity is not actual output')).toEqual([
      'The Edge reported 51 factories',
      'whose capacity is not actual output',
    ])
    // "not yet" is no contrast, and "said that …" stays the speaker's clause.
    expect(caveatClauses('Utilisation is not yet quantified')).toEqual(['Utilisation is not yet quantified'])
    expect(isCaveatCopy('Top Glove said that utilisation is not quantified')).toBe(false)
    // The cover cut works on the comma-less contrast too.
    expect(coverHeadlineWithoutCaveat('Top Glove reports higher profits but capacity use is not quantified')).toBe('Top Glove reports higher profits')
  })

  it('round 3, finding 8 — "not confirmed" is no one reporting it, and "not actual output" is still a hedge', () => {
    expect(isCaveatCopy('Installed capacity is not actual output')).toBe(true)
    expect(isCaveatCopy('Utilisation was not confirmed and is not quantified')).toBe(true)
  })

  it('round 2, finding 10 — "not a forecast" (the noun) is still a hedge', () => {
    expect(isCaveatCopy('The figure is a target, not a forecast')).toBe(true)
    expect(isCaveatCopy('Installed capacity is not a measure of output')).toBe(true)
  })

  it('the meta-source phrasing is still caught', () => {
    expect(isCaveatCopy('The supplied report does not establish whether company proceeds will create local jobs.')).toBe(true)
  })
})

describe('the cover is held to a stricter rule: an absence of any kind, attributed or not', () => {
  it.each([
    TOP_GLOVE_DECK[0].headline,
    'Top Glove says capacity use is not quantified',
    'Top Glove profit doubles, but the outlook remains unclear',
    'Terms of the Maybank deal were not disclosed',
  ])('%s', (headline) => {
    expect(isCaveatCopy(headline, { cover: true })).toBe(true)
  })

  it.each([
    'Maybank buys stake in Etiqa for undisclosed sum',
    'Fed holds rates but signals no cut this year',
    "Top Glove's third-quarter profit rose 133.1% to RM80.99 million",
  ])('a cover that says what happened passes: %s', (headline) => {
    expect(isCaveatCopy(headline, { cover: true })).toBe(false)
  })

  it('the deterministic cut keeps the claims and drops the caveat clause', () => {
    expect(coverHeadlineWithoutCaveat(TOP_GLOVE_DECK[0].headline)).toBe('Bursa Malaysia-listed Top Glove reports higher profits')
    expect(coverHeadlineWithoutCaveat('Top Glove profit more than doubles; utilisation is not quantified')).toBe('Top Glove profit more than doubles')
    // A headline that IS the caveat has nothing to keep; one with no caveat has nothing to cut.
    expect(coverHeadlineWithoutCaveat(TOP_GLOVE_DECK[4].headline)).toBeNull()
    expect(coverHeadlineWithoutCaveat('Top Glove profit more than doubles on higher sales')).toBeNull()
    // What is left must stand alone.
    expect(coverHeadlineWithoutCaveat('Glove maker, but capacity use is not quantified')).toBeNull()
  })
})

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

const MEANING: CarouselCopyMeaningPolicy = { totalSlides: 6, painted: true, language: 'en' }

describe('the deck contract flags slides 1, 5 and 6 of the staging deck, and only those', () => {
  it('caveat_slide lands on exactly the hedged slides', () => {
    const contracts = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 6, { meaning: MEANING })
    const flagged = TOP_GLOVE_DECK.map((slide, index) => evaluateCarouselCopyContract(
      slideAt(contracts[index], slide.headline, slide.body),
      DEFAULT_CAROUSEL_STYLE_PROFILE,
      [],
      MEANING,
    ).reasons.includes('caveat_slide'))
    expect(flagged).toEqual([true, false, false, false, true, true])
  })

  it('a Malay deck never runs the English hedge list', () => {
    const malay = { ...MEANING, language: 'ms' }
    const [cover] = compileCarouselGenerationCopyContracts(DEFAULT_CAROUSEL_STYLE_PROFILE, 6, { meaning: malay })
    expect(evaluateCarouselCopyContract(slideAt(cover, TOP_GLOVE_DECK[0].headline, TOP_GLOVE_DECK[0].body), DEFAULT_CAROUSEL_STYLE_PROFILE, [], malay).reasons)
      .not.toContain('caveat_slide')
  })
})

describe('a caveat cover never ships unchanged', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
    vi.restoreAllMocks()
  })

  const prepare = () => prepareCarouselDeckCopy({
    sources: TOP_GLOVE_DECK.map((slide) => ({ ...slide })),
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    articleTitle: 'Top Glove FY2026 Results: Profit Growth and Capacity Outlook',
    articleSummary: ARTICLE,
    meaning: MEANING,
  })
  const coverPrompts = () => openRouterMock.mock.calls
    .map((call) => String(call[1]))
    .filter((prompt) => prompt.includes(`Current headline: ${TOP_GLOVE_DECK[0].headline}`))

  it('the rewrite is asked for a NEW cover headline, handed the article\'s facts and told what a caveat is', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => JSON.stringify(
      prompt.includes(`Current headline: ${TOP_GLOVE_DECK[0].headline}`)
        ? {
            headline: 'Top Glove third-quarter profit more than doubles to RM80.99 million',
            body: 'The quarter ended May 31, 2026, with revenue of RM1.10 billion, The Edge Malaysia reported.',
            highlightPhrase: 'more than doubles',
          }
        : {},
    ))
    const prepared = await prepare()
    const [prompt] = coverPrompts()
    expect(prompt).toContain('LAST ATTEMPT FOR THIS COVER')
    expect(prompt).toContain('Article summary: Top Glove’s net profit for the third quarter')
    expect(prompt).toContain('caveat_slide')
    expect(prompt).toContain('the headline says what happened, never what is missing')
    expect(prepared[0].fitted.headline).toBe('Top Glove third-quarter profit more than doubles to RM80.99 million')
    expect(prepared[0].reasons).not.toContain('caveat_slide')
    expect(prepared[0].headlineFallback).toBeUndefined()
  })

  it('when no rewrite lands, the caveat clause is cut and the cut is recorded', async () => {
    openRouterMock.mockResolvedValue('{}')
    const prepared = await prepare()
    expect(prepared[0].fitted.headline).toBe('Bursa Malaysia-listed Top Glove reports higher profits')
    expect(prepared[0].headlineFallback).toBe('caveat_removed')
    expect(prepared[0].reasons).not.toContain('caveat_slide')
    expect(isCaveatCopy(prepared[0].fitted.headline, { cover: true })).toBe(false)
    // A story slide it could not fix keeps its copy and carries the review note — never invented.
    expect(prepared[4].meaningNotes).toContain('caveat_slide')
  })

  it('the operator\'s own cover line is theirs: never rewritten or cut for a caveat', async () => {
    openRouterMock.mockResolvedValue('{}')
    const operatorCopy = `Slide 1: ${TOP_GLOVE_DECK[0].headline}`
    const prepared = await prepareCarouselDeckCopy({
      sources: TOP_GLOVE_DECK.map((slide) => ({ ...slide })),
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'x',
      articleSummary: ARTICLE,
      meaning: { ...MEANING, operatorCopy },
    })
    expect(prepared[0].fitted.headline).toBe(TOP_GLOVE_DECK[0].headline)
    expect(prepared[0].headlineFallback).toBeUndefined()
  })
})

/** Answers the cover's prompts in turn (`'{}'` = a refused rewrite), everything else with `'{}'`. */
function coverAnswers(...answers: Array<Record<string, string> | null>) {
  let coverCalls = 0
  openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
    if (!prompt.includes('Slide role: cover')) return '{}'
    const answer = answers[coverCalls++]
    return answer ? JSON.stringify(answer) : '{}'
  })
  return () => openRouterMock.mock.calls.map((call) => String(call[1])).filter((prompt) => prompt.includes('Slide role: cover'))
}

describe('PR #1247 review, finding 8 — the caveat cut never makes the cover worse', () => {
  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test'
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
    vi.restoreAllMocks()
  })
  const aurumMeaning: CarouselCopyMeaningPolicy = { totalSlides: 6, painted: true, language: 'en' }
  const aurumDeck = () => prepareCarouselDeckCopy({
    sources: TOP_GLOVE_DECK.map((slide) => ({ ...slide })),
    profile: AURUM_PROFILE,
    articleTitle: 'Top Glove FY2026 Results',
    articleSummary: ARTICLE,
    meaning: aurumMeaning,
  })

  it('Aurum\'s cover takes 8 words at least: the 7-word cut is refused and a NEW headline is asked for instead', async () => {
    const [cover] = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 6, { meaning: aurumMeaning })
    expect(cover.headline.minWords).toBe(8)
    const coverPrompts = coverAnswers()
    const prepared = await aurumDeck()
    // Two rewrites, then the fresh headline the refused cut hands over to — nothing invented, nothing cut.
    expect(coverPrompts()).toHaveLength(3)
    expect(coverPrompts()[2]).toContain('LAST ATTEMPT FOR THIS COVER')
    expect(prepared[0].fitted.headline).toBe(TOP_GLOVE_DECK[0].headline)
    expect(prepared[0].headlineFallback).toBeUndefined()
    expect(prepared[0].reasons).toContain('caveat_slide')
    expect(prepared[0].reasons).not.toContain('headline_underfilled')
    expect(prepared[0].status).toBe('pass')
  })

  it('…and the fresh headline, when it lands inside the range, is kept and recorded', async () => {
    coverAnswers(null, null, {
      headline: 'Top Glove third-quarter profit more than doubles to RM80.99 million',
      body: 'The quarter ended May 31, 2026, on RM1.10 billion revenue.',
      highlightPhrase: 'more than doubles',
    })
    const prepared = await aurumDeck()
    expect(prepared[0].fitted.headline).toBe('Top Glove third-quarter profit more than doubles to RM80.99 million')
    expect(prepared[0].headlineFallback).toBe('fresh_rewrite')
    expect(prepared[0].reasons).not.toContain('caveat_slide')
  })

  it('a fallback taken before the caveat repair is kept: the record is appended to, never overwritten', async () => {
    const overLong = 'Utilisation is not quantified at Top Glove, but its profit rose 133.1% to RM80.99 million in the quarter'
    coverAnswers(null, null, null, {
      headline: 'Top Glove profit more than doubles to RM80.99 million',
      body: 'The quarter ended May 31, 2026, with revenue of RM1.10 billion, The Edge Malaysia reported.',
      highlightPhrase: 'more than doubles',
    })
    const prepared = await prepareCarouselDeckCopy({
      sources: [{ headline: overLong, body: TOP_GLOVE_DECK[0].body }, ...TOP_GLOVE_DECK.slice(1).map((slide) => ({ ...slide }))],
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'x',
      articleSummary: ARTICLE,
      meaning: MEANING,
    })
    expect(prepared[0].headlineFallbacks).toHaveLength(2)
    expect(prepared[0].headlineFallback).toBe(prepared[0].headlineFallbacks![0])
    expect(prepared[0].headlineFallbacks![1]).toBe('fresh_rewrite')
    expect(prepared[0].fitted.headline).toBe('Top Glove profit more than doubles to RM80.99 million')
  })

  it('round 3, finding 10 — a fresh headline that is the research query as keywords is refused like any worse cover', async () => {
    const topicTexts = ['Top Glove glove maker latest quarterly profit revenue capacity outlook key numbers']
    const [cover] = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 6, { meaning: { ...aurumMeaning, topicTexts } })
    const keywords = 'Top Glove glove maker quarterly profit revenue capacity outlook'
    expect(evaluateCarouselCopyContract(slideAt(cover, keywords, 'A body line.'), AURUM_PROFILE, [], { ...aurumMeaning, topicTexts }).reasons)
      .toContain('headline_is_topic_keywords')
    coverAnswers(null, null, { headline: keywords, body: 'The quarter ended May 31, 2026, on RM1.10 billion revenue.', highlightPhrase: 'quarterly profit' })
    const prepared = await prepareCarouselDeckCopy({
      sources: TOP_GLOVE_DECK.map((slide) => ({ ...slide })),
      profile: AURUM_PROFILE,
      articleTitle: 'Top Glove FY2026 Results',
      articleSummary: ARTICLE,
      meaning: { ...aurumMeaning, topicTexts },
    })
    expect(prepared[0].fitted.headline).toBe(TOP_GLOVE_DECK[0].headline)
    expect(prepared[0].headlineFallback).toBeUndefined()
    expect(prepared[0].reasons).not.toContain('headline_is_topic_keywords')
    // The shared rule, directly: a meaning reason the slide did not have refuses the repair.
    expect(acceptsCoverCaveatRepair({ position: 1, headline: keywords }, ['caveat_slide'], ['headline_is_topic_keywords'], aurumMeaning)).toBe(false)
    expect(acceptsCoverCaveatRepair({ position: 1, headline: 'Top Glove profit more than doubles to RM80.99 million this quarter' }, ['caveat_slide'], [], aurumMeaning)).toBe(true)
  })

  it('addsFitReason: a fit reason the slide already had is not the cut\'s doing; a meaning note never counts', () => {
    expect(addsFitReason(['body_underfilled', 'caveat_slide'], ['body_underfilled'])).toBe(false)
    expect(addsFitReason(['caveat_slide'], ['headline_underfilled'])).toBe(true)
    expect(addsFitReason([], ['story_underfilled'])).toBe(false)
  })
})

describe('PR #1247 review, finding 14 — the layered render repairs a caveat cover with the same functions', () => {
  it('the shared helpers: the cover only, never the operator\'s line, and the highlight kept only if it survives', () => {
    const cover = { position: 1, headline: TOP_GLOVE_DECK[0].headline, highlightPhrase: 'higher profits' }
    expect(coverHeadlineIsCaveat(cover, ['caveat_slide'], MEANING)).toBe(true)
    expect(coverHeadlineIsCaveat({ ...cover, position: 2 }, ['caveat_slide'], MEANING)).toBe(false)
    expect(coverHeadlineIsCaveat(cover, ['caveat_slide'], { ...MEANING, operatorFields: ['headline'] })).toBe(false)
    expect(coverHeadlineIsCaveat(cover, ['caveat_slide'], { ...MEANING, language: 'ms' })).toBe(false)
    expect(coverCaveatCut(cover, ['caveat_slide'], MEANING)).toEqual({
      headline: 'Bursa Malaysia-listed Top Glove reports higher profits',
      highlightPhrase: 'higher profits',
    })
    expect(coverCaveatCut({ ...cover, highlightPhrase: 'capacity use' }, ['caveat_slide'], MEANING)?.highlightPhrase).toBeUndefined()
  })

  it('the loop asks a caveat cover for a fresh headline, and cuts it, measured and undone on a new fit reason', () => {
    const source = readFileSync(join(__dirname, '../render-html-carousel.ts'), 'utf8')
    const loop = source.slice(source.indexOf('export async function renderHtmlCarouselForRun('))
    expect(loop).toMatch(/lastReasons\.some\(isCoverMeaningReason\) \|\| coverHeadlineIsCaveat\(slide, lastReasons, meaning\)\)\s*\?\s*\{ freshCoverHeadline: true \}/)
    expect(loop).toContain('const cut = coverCaveatCut(slide, lastReasons, meaning)')
    // PR #1247 round 3, finding 10 — the undo uses the ONE acceptance rule the deck pass uses.
    expect(loop).toContain('if (!acceptsCoverCaveatRepair(slide, beforeCut, lastReasons, meaning)) {')
    expect(loop).toContain("copyShortening.push('cover_caveat_removed')")
    // The measure comes BEFORE the note is recorded: the undo check sits right after the reasons are read.
    expect(loop.indexOf('if (caveatCutUndo) {')).toBeGreaterThan(loop.indexOf('lastReasons = actionableReasons(verdict.reasons'))
    expect(loop.indexOf('if (caveatCutUndo) {')).toBeLessThan(loop.indexOf('if (lastReasons.length === 0) break'))
  })
})
