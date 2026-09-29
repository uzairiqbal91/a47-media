/**
 * ENG-890 — PR #1241 review round 2: language, the operator's own words, what the deck pass
 * records for the layered render, and when quotation marks come off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import {
  compileCarouselGenerationCopyContracts,
  evaluateCarouselCopyContract,
  prepareCarouselDeckCopy,
  rewriteCarouselCopyToFit,
  unquoteNarrationHeadline,
  type CarouselGenerationCopyContract,
} from '@/lib/content/carousel-copy-fit'
import type { CarouselCopyMeaningPolicy } from '@/lib/content/carousel-copy-meaning'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { AURUM_PROFILE, MYCO_PROFILE, TRUNGPHAN_PROFILE } from './fixtures/eng890-style-profiles'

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

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.OPENROUTER_API_KEY
  openRouterMock.mockReset()
  vi.restoreAllMocks()
})

describe('finding 1 — language', () => {
  it('a CJK deck keeps the design\'s word range and is held to a character floor instead', () => {
    const zh: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true, language: 'zh' }
    const [cover] = compileCarouselGenerationCopyContracts(MYCO_PROFILE, 5, { meaning: zh })
    expect(cover.headline).toMatchObject({ minWords: 1, maxWords: 2 })
    expect(evaluateCarouselCopyContract(slideAt(cover, '马来西亚央行维持利率不变'), MYCO_PROFILE, [], zh).reasons).not.toContain('headline_not_standalone')
    expect(evaluateCarouselCopyContract(slideAt(cover, '央行降息'), MYCO_PROFILE, [], zh).reasons).toContain('headline_not_standalone')
  })

  it('a Malay or French deck never runs the English caveat, fragment or keyword lists', () => {
    const ms: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true, language: 'ms', topicTexts: ['Oiltek disenaraikan Bursa'] }
    const [cover] = compileCarouselGenerationCopyContracts(TRUNGPHAN_PROFILE, 5, { meaning: ms })
    const verdict = evaluateCarouselCopyContract(
      slideAt(cover, 'Oiltek disenaraikan. Apa seterusnya?', 'The report does not establish the date of the listing on Bursa Malaysia.'),
      TRUNGPHAN_PROFILE, [], ms,
    )
    expect(verdict.reasons).not.toContain('headline_fragmented')
    expect(verdict.reasons).not.toContain('caveat_slide')
    const fr: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true, language: 'fr' }
    const [frCover] = compileCarouselGenerationCopyContracts(TRUNGPHAN_PROFILE, 5, { meaning: fr })
    const frVerdict = evaluateCarouselCopyContract(
      slideAt(frCover, 'La BCE maintient ses taux directeurs', 'La Banque centrale européenne a laissé ses taux inchangés jeudi à Francfort.'),
      TRUNGPHAN_PROFILE, [], fr,
    )
    expect(frVerdict.reasons).not.toContain('headline_not_standalone')
  })

  it('the fit rewrite and the fresh-cover rewrite are told the deck\'s language', async () => {
    openRouterMock.mockResolvedValue(JSON.stringify({ headline: 'Harga minyak sawit naik ke paras tertinggi', body: '', highlightPhrase: '' }))
    await prepareCarouselDeckCopy({
      sources: [{ headline: 'Sawit naik', body: '' }],
      profile: MYCO_PROFILE,
      articleTitle: 'x',
      articleSummary: 'Harga minyak sawit naik.',
      meaning: { totalSlides: 1, painted: true, language: 'ms' },
    })
    expect((openRouterMock.mock.calls[0][1] as string).startsWith('Write in Malay — the language of this deck.')).toBe(true)

    openRouterMock.mockReset()
    openRouterMock.mockResolvedValue(JSON.stringify({ headline: 'La BCE maintient ses taux directeurs', body: '', highlightPhrase: '' }))
    const query = 'BCE taux directeurs zone euro inflation décision'
    await prepareCarouselDeckCopy({
      sources: [{ headline: query, body: '' }],
      profile: MYCO_PROFILE,
      articleTitle: query,
      articleSummary: 'La BCE a maintenu ses taux.',
      meaning: { totalSlides: 1, painted: true, language: 'fr', topicTexts: [query] },
    })
    const fresh = openRouterMock.mock.calls[0][1] as string
    expect(fresh).toContain('Write the new headline in French. LAST ATTEMPT FOR THIS COVER')
  })
})

describe('finding 6 — the operator\'s own words', () => {
  const operatorCopy = 'Behind most ticker symbols is a founder who started small, sometimes with just one vehicle.\nThe supplied report does not establish how many there are.'
  // Round 3, finding 2 — marked once when the slide was built; the checks read the mark.
  const meaning: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true, operatorCopy, operatorFields: ['headline', 'body'] }
  const aurum = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 5, { meaning })

  it('a field carrying their words is exempt from story_underfilled, caveat and duplicate', () => {
    const verdict = evaluateCarouselCopyContract(
      slideAt(aurum[1], 'Behind most ticker symbols is a founder', 'The supplied report does not establish how many there are.'),
      AURUM_PROFILE,
      ['Behind most ticker symbols is a founder'],
      meaning,
    )
    expect(verdict.reasons).not.toContain('story_underfilled')
    expect(verdict.reasons).not.toContain('caveat_slide')
    expect(verdict.reasons).not.toContain('duplicate_headline')
  })

  it('a fit rewrite is told not to reword them, and one that does is refused', async () => {
    openRouterMock.mockResolvedValueOnce(JSON.stringify({ headline: 'Most listed firms began with a single van', body: '', highlightPhrase: '' }))
    const refusals: string[] = []
    const result = await rewriteCarouselCopyToFit({
      slide: slideAt(aurum[1], 'Behind most ticker symbols is a founder who started small, sometimes with just one vehicle.'),
      metric: { headlineLines: 3, bodyLines: 0, fitScale: 1 },
      profile: AURUM_PROFILE,
      articleTitle: 'x',
      articleSummary: 'y',
      reasons: ['headline_overfilled'],
      siblingSlides: [],
      meaning: { ...meaning, painted: false, operatorFields: ['headline'] },
      onRefusal: (reason) => refusals.push(reason),
    })
    expect(result).toBeNull()
    expect(refusals).toEqual(["the operator's own headline was reworded"])
    expect(openRouterMock.mock.calls[0][1]).toContain("the headline is the OPERATOR'S OWN WORDS: do not reword them. You may only split them or cut whole sentences")
  })

  it('an unsupported claim is read from the draft and flagged on the slide that carries it', async () => {
    const draft = 'One of them started in 1987 with a single van in Klang, and now employs hundreds.'
    const [slide] = await prepareCarouselDeckCopy({
      sources: [{ headline: draft, body: '' }],
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'Butterfield IPO',
      articleSummary: 'Butterfield plans to raise RM72 million.',
      meaning: { totalSlides: 1, painted: true, operatorCopy: draft },
    })
    // ENG-893 — a word of scale is a figure: "employs hundreds" is a claim a reviewer checks.
    expect(slide.unsupportedOperatorClaims).toEqual(['1987', 'Klang', 'hundreds'])
  })
})

describe('finding 4 — the deck pass records only what it could not fix', () => {
  const meaning: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true }
  const story = (text: string) => ({ headline: text, body: 'Butterfield supplies syrups and flavourings to cafés and bottlers across the region, the company said.' })
  const deck = [
    { headline: 'Butterfield plans to raise RM72 million on the ACE Market', body: 'The listing is set for October.' },
    { headline: 'Local jobs are the open question here', body: 'The supplied report does not establish whether company proceeds will create local jobs.' },
    story('What the company makes'),
    story('Where the money is going'),
    { headline: 'What would you want to know about a company before it lists on Bursa?', body: 'Tell us below.' },
  ]
  const fixedBody = 'Butterfield says the proceeds will fund a second plant in Selangor and about 120 new jobs.'

  it('a reason a rewrite fixed is not recorded', async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => JSON.stringify(
      prompt.includes('Current headline: Local jobs')
        ? { headline: 'Local jobs are the open question here', body: fixedBody, highlightPhrase: '' }
        : {},
    ))
    const prepared = await prepareCarouselDeckCopy({ sources: deck, profile: AURUM_PROFILE, articleTitle: 'x', articleSummary: fixedBody, meaning })
    expect(prepared[1].fitted.body).toBe(fixedBody)
    expect(prepared[1].reasons).not.toContain('caveat_slide')
    expect(prepared[1].attemptedReasons ?? []).not.toContain('caveat_slide')
  })

  it('one it could not fix is', async () => {
    openRouterMock.mockResolvedValue('{}')
    const prepared = await prepareCarouselDeckCopy({ sources: deck, profile: AURUM_PROFILE, articleTitle: 'x', articleSummary: 'y', meaning })
    expect(prepared[1].attemptedReasons).toContain('caveat_slide')
  })
})

describe('finding 5 — quotation marks come off only narration copied from the article', () => {
  const article = 'Butterfield makes beverage ingredients. Its chief executive said: "We will use the money to build a second plant."'

  it('narration the article has without quotation marks loses them', () => {
    expect(unquoteNarrationHeadline('“Butterfield makes beverage ingredients”', article)).toBe('Butterfield makes beverage ingredients')
  })

  it('words found nowhere keep their marks, and so does a real quote', () => {
    expect(unquoteNarrationHeadline('“Stokes is fit for the third Test”', article)).toBe('“Stokes is fit for the third Test”')
    expect(unquoteNarrationHeadline('“We will use the money to build a second plant”', article)).toBe('“We will use the money to build a second plant”')
  })
})
