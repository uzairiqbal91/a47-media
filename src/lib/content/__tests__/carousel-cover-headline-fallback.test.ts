/**
 * ENG-848 — a cover headline that copy-fit cannot fit never reaches the painter as it was written.
 *
 * Replays staging `content_render_variants` 6f694b76 (26 Sept 2026): GPT-6 Sol wrote the article's
 * keyword title "NASA Webb telescope smallest brown dwarfs IC 348" (8 words) as a 4-word cover.
 * Copy-fit's two Haiku rewrites were refused — "headline outside 2-4 words", then "figure dropped:
 * 348" — the slide was recorded `blocked`, and the painted renderer painted the keyword string.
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
  carouselCoverHeadlineRule,
  compileCarouselGenerationCopyContracts,
  prepareCarouselDeckCopy,
  rewriteCarouselCopyToFit,
} from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const coverArchetype = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((archetype) => archetype.role === 'cover')!

/** The staging cover: a required 2–4 word, one-line headline and no body box. */
const stickerCoverProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [{
    position: 1,
    archetypeId: coverArchetype.id,
    layout: {
      source: 'reconciled_component_analysis' as const,
      confidence: 0.9,
      warnings: [],
      headlineSlot: {
        ...coverArchetype.slots.headline,
        presence: 'required' as const,
        observedWords: 4,
        minWords: 2,
        maxWords: 4,
        minLines: 1,
        targetLines: 1,
        maxLines: 1,
      },
      bodySlot: {
        ...coverArchetype.slots.body,
        presence: 'forbidden' as const,
        minWords: 0,
        maxWords: 0,
      },
    },
  }],
}

const KEYWORD_TITLE = 'NASA Webb telescope smallest brown dwarfs IC 348'
const ARTICLE = 'Webb observations revealed brown dwarfs in IC 348 with masses as low as twice Jupiter’s mass, below what star-formation models predict.'
const COVER = {
  headline: KEYWORD_TITLE,
  body: '',
  highlightPhrase: 'smallest brown dwarfs',
  secondaryBody: 'As little as twice Jupiter’s mass',
}
const base = {
  profile: stickerCoverProfile,
  articleTitle: KEYWORD_TITLE,
  articleSummary: ARTICLE,
  runId: 'run-6f694b76',
}
const reply = (headline: string, highlightPhrase = '') => JSON.stringify({ headline, body: '', highlightPhrase })
const prompts = () => openRouterMock.mock.calls.map(([, prompt]) => prompt as string)

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.OPENROUTER_API_KEY
  openRouterMock.mockReset()
  vi.restoreAllMocks()
})

describe('the staging cover contract', () => {
  it('resolves to a required 2–4 word headline and no body, as persisted on 6f694b76', () => {
    const [cover] = compileCarouselGenerationCopyContracts(stickerCoverProfile, 1)
    expect(cover.kind).toBe('cover')
    expect(cover.headline).toMatchObject({ presence: 'required', minWords: 2, maxWords: 4 })
    expect(cover.body.presence).toBe('forbidden')
  })
})

describe('the writer is told the cover limits up front', () => {
  it('states the cover word range, that it is a hard limit, and that a keyword list is not a headline', () => {
    const [cover] = compileCarouselGenerationCopyContracts(stickerCoverProfile, 5)
    const rule = carouselCoverHeadlineRule(cover)
    expect(rule).toContain('2-4 words')
    expect(rule).toContain('4 is a hard limit')
    expect(rule).toMatch(/never a list of topic keywords/)
    expect(rule).toMatch(/never the article title copied/)
  })

  it('says nothing when the cover has no headline box', () => {
    const [cover] = compileCarouselGenerationCopyContracts(stickerCoverProfile, 5)
    expect(carouselCoverHeadlineRule({ headline: { ...cover.headline, presence: 'forbidden' } })).toBe('')
  })

  it('the carousel writer prompt carries the rule, built from slide 1’s own contract', () => {
    const source = readFileSync(join(__dirname, '../../automation/pipeline.ts'), 'utf8')
    expect(source).toContain('const coverHeadlineRule = carouselCoverHeadlineRule(generationCopyContracts[0], { plannedHeadline: operatorBrief.plannedHeadline })')
    const rules = source.slice(source.indexOf("- Follow every position's required, optional, and forbidden slots"))
    expect(rules.slice(0, 200)).toContain('${coverHeadlineRule ?')
  })
})

describe('copy-fit on the replayed cover', () => {
  it('ROOT CAUSE: a rewrite that drops the catalogue number of a name ("IC 348") is no longer refused', async () => {
    openRouterMock
      .mockResolvedValueOnce(reply('Webb finds tiny IC 348 dwarfs', 'tiny IC 348 dwarfs')) // 6 words — over the cap
      .mockResolvedValueOnce(reply('Tiniest brown dwarfs found', 'Tiniest brown dwarfs')) // drops "348"

    const [cover] = await prepareCarouselDeckCopy({ ...base, sources: [COVER] })

    expect(openRouterMock).toHaveBeenCalledTimes(2)
    expect(cover.status).toBe('pass')
    expect(cover.fitted.headline).toBe('Tiniest brown dwarfs found')
    expect(cover.headlineFallback).toBeUndefined()
  })

  it('two refused rewrites → one stricter fresh-headline attempt, and its headline ships', async () => {
    openRouterMock
      .mockResolvedValueOnce('{}')
      .mockResolvedValueOnce('{}')
      .mockResolvedValueOnce(reply('Webb finds lightest dwarfs', 'lightest dwarfs'))

    const [cover] = await prepareCarouselDeckCopy({ ...base, sources: [COVER] })

    expect(openRouterMock).toHaveBeenCalledTimes(3)
    expect(prompts()[2]).toContain('LAST ATTEMPT FOR THIS COVER')
    expect(prompts()[2]).toContain('NEW cover headline of 2-4 words')
    expect(prompts()[0]).not.toContain('LAST ATTEMPT')
    expect(cover.fitted.headline).toBe('Webb finds lightest dwarfs')
    expect(cover.headlineFallback).toBe('fresh_rewrite')
    expect(cover.status).toBe('pass')
  })

  it('every rewrite refused → the writer’s highlight phrase, never the keyword string', async () => {
    openRouterMock.mockResolvedValue('{}')

    const [cover] = await prepareCarouselDeckCopy({ ...base, sources: [COVER] })

    expect(openRouterMock).toHaveBeenCalledTimes(3)
    expect(cover.fitted.headline).toBe('smallest brown dwarfs')
    expect(cover.fitted.headline).not.toBe(KEYWORD_TITLE)
    expect(cover.headlineFallback).toBe('highlight_phrase')
    expect(cover.status).toBe('pass')
    // The writer's original stays on the record beside what ships.
    expect(cover.source.headline).toBe(KEYWORD_TITLE)
  })

  it('no usable highlight phrase → the first words inside the cap, never the over-cap original', async () => {
    openRouterMock.mockResolvedValue('{}')

    const [cover] = await prepareCarouselDeckCopy({
      ...base,
      sources: [{ ...COVER, highlightPhrase: 'dwarfs' }],
    })

    expect(cover.headlineFallback).toBe('shortened')
    expect(cover.fitted.headline.split(/\s+/).length).toBeLessThanOrEqual(4)
    expect(cover.fitted.headline).not.toBe(KEYWORD_TITLE)
  })

  it('a fresh headline that is still over the cap is not accepted', async () => {
    openRouterMock
      .mockResolvedValueOnce('{}')
      .mockResolvedValueOnce('{}')
      .mockResolvedValueOnce(reply('NASA Webb telescope finds smallest brown dwarfs'))

    const [cover] = await prepareCarouselDeckCopy({ ...base, sources: [COVER] })

    expect(cover.headlineFallback).toBe('highlight_phrase')
    expect(cover.fitted.headline).toBe('smallest brown dwarfs')
  })

  it('a cover that fits needs no fallback and no extra call', async () => {
    const [cover] = await prepareCarouselDeckCopy({ ...base, sources: [{ ...COVER, headline: 'Webb detects CO₂', highlightPhrase: 'CO₂' }] })
    expect(openRouterMock).not.toHaveBeenCalled()
    expect(cover.status).toBe('pass')
    expect(cover.headlineFallback).toBeUndefined()
  })
})

describe('the figure rule still guards real figures', () => {
  const coverSlide = {
    position: 1,
    kind: 'cover' as const,
    body: '',
    asset: { assetType: 'typographic_fallback' as const, reasonCode: 'no_eligible_real_image' as const },
  }
  const rewrite = (headline: string, replyHeadline: string) => {
    openRouterMock.mockResolvedValueOnce(reply(replyHeadline))
    return rewriteCarouselCopyToFit({
      slide: { ...coverSlide, headline },
      metric: { headlineLines: 1, bodyLines: 0, fitScale: 1 },
      profile: stickerCoverProfile,
      articleTitle: 'x',
      articleSummary: ARTICLE,
      reasons: ['headline_overfilled'],
      siblingSlides: [],
    })
  }

  it.each([
    ['a currency amount', 'Najib ordered to repay RM 500 million', 'Najib must repay'],
    ['a percentage', 'Inflation in Kenya rose to 7 percent', 'Kenya inflation rises'],
    ['a year', 'Kenya sold its Safaricom stake in June 2026', 'Kenya sold Safaricom stake'],
    ['a model number that is not in capitals', 'Boeing 737 grounded again after incident', 'Boeing jets grounded'],
  ])('%s must still survive a rewrite', async (_label, headline, replyHeadline) => {
    expect(await rewrite(headline, replyHeadline)).toBeNull()
  })

  it.each([
    ['a star cluster', 'Webb finds tiny brown dwarfs in IC 348', 'Webb finds tiny dwarfs'],
    ['a flight number', 'Search for MH370 resumes in the ocean', 'Plane search resumes'],
    ['a disease name', 'New COVID-19 variant spreads across region', 'New variant spreads'],
  ])('the number inside %s may be dropped', async (_label, headline, replyHeadline) => {
    expect(await rewrite(headline, replyHeadline)).toMatchObject({ headline: replyHeadline })
  })
})
