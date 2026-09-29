/**
 * ENG-890 — PR #1241 review round 3: the operator's words marked once and never cut at render, meaning
 * reasons as review notes, the second text block counted, and a brief that spans the request's turns.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import {
  carouselStorySlideWordsRule,
  compileCarouselGenerationCopyContracts,
  evaluateCarouselCopyContract,
  isCarouselMeaningReason,
  prepareCarouselDeckCopy,
  resolveCarouselCopySlots,
  rewriteCarouselCopyToFit,
  shortenCarouselCopyToFit,
  type CarouselGenerationCopyContract,
} from '@/lib/content/carousel-copy-fit'
import type { CarouselCopyMeaningPolicy } from '@/lib/content/carousel-copy-meaning'
import type { CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { composeOperatorBrief, OPERATOR_BRIEF_MAX_CHARS } from '@/lib/content/operator-brief'
import { AURUM_PROFILE } from './fixtures/eng890-style-profiles'

function slideAt(contract: CarouselGenerationCopyContract, headline: string, body = '', secondaryBody?: string): CarouselRenderSlide {
  return {
    position: contract.position,
    kind: contract.kind,
    headline,
    body,
    ...(secondaryBody ? { secondaryBody } : {}),
    styleArchetypeId: contract.archetypeId,
    styleArchetypeRole: contract.archetypeRole,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }
}

/** `count` distinct made-up words, closed as one sentence. */
const sentence = (seed: string, count: number) => `${Array.from({ length: count }, (_, index) => `${seed}${String.fromCharCode(97 + index)}`).join(' ')}.`

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  delete process.env.OPENROUTER_API_KEY
  openRouterMock.mockReset()
  vi.restoreAllMocks()
})

describe('finding 2 — the operator\'s words are marked ONCE, from the writer\'s copy', () => {
  it('the deck pass marks the field and hands the mark back for the slide to store', async () => {
    const draft = 'Behind most ticker symbols is a founder who started small, sometimes with just one vehicle.'
    openRouterMock.mockResolvedValue('{}')
    const [cover] = await prepareCarouselDeckCopy({
      sources: [{ headline: draft, body: '' }],
      profile: AURUM_PROFILE,
      articleTitle: 'x',
      articleSummary: 'y',
      meaning: { totalSlides: 1, painted: true, operatorCopy: draft },
    })
    expect(cover.operatorFields).toEqual(['headline'])
    expect(cover.fitted.headline).toBe(draft)
  })
})

describe('findings 6 and 1 — an operator sentence may move between fields; at render none is cut', () => {
  const meaning: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: false, operatorCopy: 'draft', operatorFields: ['headline', 'body'] }
  // The house profile: a layered story slide with a real body box.
  const profile = DEFAULT_CAROUSEL_STYLE_PROFILE
  const [, story] = compileCarouselGenerationCopyContracts(profile, 5, { meaning })
  const slots = resolveCarouselCopySlots(profile, slideAt(story, 'x', 'y'), { meaning })
  const k = Math.max(1, slots.headline.minWords)
  const rewrite = (slide: CarouselRenderSlide, reply: { headline: string; body: string }, layered: boolean) => {
    openRouterMock.mockResolvedValueOnce(JSON.stringify({ ...reply, highlightPhrase: '' }))
    const refusals: string[] = []
    return rewriteCarouselCopyToFit({
      slide,
      metric: { headlineLines: 3, bodyLines: 3, fitScale: 1 },
      profile,
      articleTitle: 'x',
      articleSummary: 'y',
      reasons: ['headline_overfilled'],
      siblingSlides: [],
      meaning,
      layered,
      onRefusal: (reason) => refusals.push(reason),
    }).then((result) => ({ result, refusals }))
  }

  it('a sentence moved from the body to the headline is kept (the union of the old fields is the source)', async () => {
    const a = sentence('alp', k)
    const b = sentence('bet', k)
    const c = sentence('gam', Math.max(1, slots.body.minWords - k))
    const { result, refusals } = await rewrite(slideAt(story, a, `${b} ${c}`), { headline: b, body: `${a} ${c}` }, false)
    expect(refusals).toEqual([])
    expect(result?.headline).toBe(b)
  })

  it('at render, a rewrite that drops one of their sentences is refused, and the prompt says so', async () => {
    const a = sentence('alp', k)
    const b = sentence('bet', Math.max(1, slots.body.minWords))
    const c = sentence('gam', 2)
    const { result, refusals } = await rewrite(slideAt(story, a, `${b} ${c}`), { headline: a, body: b }, true)
    expect(result).toBeNull()
    expect(refusals).toEqual(["a sentence of the operator's own words was cut"])
    expect(openRouterMock.mock.calls[0][1]).toContain('You may only split them between the headline and the body; keep every sentence')
  })

  it('the shortener never cuts a field it is told to keep', () => {
    const long = sentence('wor', slots.headline.maxWords + 6)
    const kept = shortenCarouselCopyToFit({ headline: long, body: '' }, slots, { headline: true })
    expect(kept.headline).toBe(long)
    expect(kept.changes).not.toContain('headline_shortened_to_fit')
    expect(shortenCarouselCopyToFit({ headline: long, body: '' }, slots).changes).toContain('headline_shortened_to_fit')
  })
})

describe('finding 7 — a meaning reason still standing is a review note, never a block', () => {
  it('the deck pass passes the slide and names the note', async () => {
    openRouterMock.mockResolvedValue('{}')
    const story = (text: string) => ({ headline: text, body: 'Butterfield supplies syrups and flavourings to cafés and bottlers across the region, the company said.' })
    const prepared = await prepareCarouselDeckCopy({
      sources: [
        { headline: 'Butterfield plans to raise RM72 million on the ACE Market', body: 'The listing is set for October.' },
        { headline: 'Local jobs are the open question here', body: 'The supplied report does not establish whether company proceeds will create local jobs.' },
        story('What the company makes'),
        story('Where the money is going'),
        { headline: 'What would you want to know about a company before it lists on Bursa?', body: 'Tell us below.' },
      ],
      profile: AURUM_PROFILE,
      articleTitle: 'x',
      articleSummary: 'y',
      meaning: { totalSlides: 5, painted: true },
    })
    expect(prepared[1].meaningNotes).toContain('caveat_slide')
    // Blocked only for a FIT reason; the meaning note alone never withholds it.
    const fitReasons = prepared[1].reasons.filter((reason) => !isCarouselMeaningReason(reason))
    expect(prepared[1].status).toBe(fitReasons.length > 0 ? 'blocked' : 'pass')
    expect(isCarouselMeaningReason('caveat_slide')).toBe(true)
    expect(isCarouselMeaningReason('headline_overfilled')).toBe(false)
  })
})

describe('finding 10 — the second text block counts toward a story slide\'s words and capacity', () => {
  const meaning: CarouselCopyMeaningPolicy = { totalSlides: 5, painted: true }
  const aurum = compileCarouselGenerationCopyContracts(AURUM_PROFILE, 5, { meaning })

  it('words in the second block are words the slide says', () => {
    const thin = slideAt(aurum[1], 'Butterfield makes beverage ingredients', 'In Selangor.')
    expect(evaluateCarouselCopyContract(thin, AURUM_PROFILE, [], meaning).reasons).toContain('story_underfilled')
    const withSecond = slideAt(aurum[1], 'Butterfield makes beverage ingredients', 'In Selangor.', 'Syrups and flavourings for cafés and bottlers across the region')
    expect(evaluateCarouselCopyContract(withSecond, AURUM_PROFILE, [], meaning).reasons).not.toContain('story_underfilled')
  })

  it('a slide whose second block gives it room is asked to tell its beat in full', () => {
    const slot = (maxWords: number) => ({ presence: 'optional' as const, minWords: 1, maxWords })
    const contract = { position: 2, kind: 'context' as CarouselGenerationCopyContract['kind'], archetypeRole: 'text_editorial' as CarouselGenerationCopyContract['archetypeRole'] }
    const rule = (secondaryMax?: number) => carouselStorySlideWordsRule([{
      ...contract,
      headline: slot(4),
      body: slot(6),
      ...(secondaryMax ? { secondaryBody: slot(secondaryMax) } : {}),
    } as unknown as CarouselGenerationCopyContract], meaning)
    expect(rule()).toContain('has a small text box')
    expect(rule(10)).toContain('tells its beat in full')
  })
})

describe('finding 12 — a brief over several turns keeps THIS turn whole and fits the earlier ones in', () => {
  it('the earlier request comes first; an over-long one is cut, never this turn', () => {
    const request = `Open with the Monday-morning hook. ${'Some pasted background. '.repeat(400)}`
    const brief = composeOperatorBrief({ message: 'yes go ahead', requestMessages: [request] })!
    expect(brief.length).toBeLessThanOrEqual(OPERATOR_BRIEF_MAX_CHARS)
    expect(brief).toContain('Open with the Monday-morning hook.')
    expect(brief.endsWith('yes go ahead')).toBe(true)
    expect(brief.indexOf('Monday-morning hook')).toBeLessThan(brief.indexOf('yes go ahead'))
  })
})
