/**
 * ENG-848 (A5) — a deck's copy fits with every slide at once, and a refused rewrite is never sent
 * again as the identical prompt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  prepareCarouselDeckCopy,
  rewriteCarouselCopyRemembering,
  type CopyFitRefusalMemory,
} from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

// The default 5-slide contract: every headline 4–14 words, every body 12–42 words of complete prose.
const BODY = 'The committee voted to hold the policy rate and signalled patience about the next move.'
const LONG_HEADLINES = [
  'Central bank leaves borrowing costs untouched after a long and unusually divided policy meeting this week',
  'Committee members split over whether inflation pressure justifies keeping money tight through winter months ahead',
  'Markets had priced a cut yet traders now expect nothing before spring according to futures pricing',
  'Households carrying variable mortgages will wait longer for relief than most economists had forecast earlier',
  'Governor promises clearer guidance at December press conference once fresh wage and price figures finally arrive',
]

const currentHeadline = (prompt: string) => /Current headline: (.*)/.exec(prompt)?.[1]?.trim() ?? ''
const shortened = (headline: string) => headline.split(/\s+/).slice(0, 6).join(' ')

// ENG-918 — every slide its own body: a body said twice is cut before the fit pass.
const BODIES = [
  BODY,
  'Two members wanted a cut, arguing that weaker hiring already does the work of tighter policy.',
  'Futures traders moved their first expected cut from December to the spring after the statement.',
  'Borrowers on floating rates face at least three more months at the current repayment level.',
  'The governor said fresh wage and price figures will shape the guidance given in December.',
]

function deck(headlines: string[]) {
  return headlines.map((headline, index) => ({ headline, body: BODIES[index % BODIES.length] }))
}

const base = {
  profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  articleTitle: 'Central bank holds rates',
  articleSummary: 'The central bank held its policy rate.',
  runId: 'run-848',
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

describe('prepareCarouselDeckCopy', () => {
  it('fits every slide of the deck concurrently', async () => {
    let inFlight = 0
    let maxInFlight = 0
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 10))
      inFlight--
      const headline = shortened(currentHeadline(prompt))
      return JSON.stringify({ headline, body: BODY, highlightPhrase: headline.split(' ').slice(0, 2).join(' ') })
    })

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: deck(LONG_HEADLINES) })

    expect(maxInFlight).toBe(5)
    expect(openRouterMock).toHaveBeenCalledTimes(5)
    expect(prepared.map((slide) => slide.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass'])
    expect(prepared.map((slide) => slide.fitted.headline)).toEqual(LONG_HEADLINES.map(shortened))
    expect(prepared.map((slide) => slide.rewriteAttempts)).toEqual([1, 1, 1, 1, 1])
  })

  it("gives each slide the EARLIER slides' pre-fit copy as sibling context", async () => {
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
      const headline = shortened(currentHeadline(prompt))
      return JSON.stringify({ headline, body: BODY, highlightPhrase: '' })
    })

    await prepareCarouselDeckCopy({ ...base, sources: deck(LONG_HEADLINES) })

    const slide3Prompt = openRouterMock.mock.calls
      .map(([, prompt]) => prompt as string)
      .find((prompt) => currentHeadline(prompt) === LONG_HEADLINES[2])!
    const siblings = slide3Prompt.slice(slide3Prompt.indexOf('Other slides already cover:'), slide3Prompt.indexOf('Do not reuse'))
    expect(siblings).toContain(`Slide 1 (cover): ${LONG_HEADLINES[0]}`)
    expect(siblings).toContain(`Slide 2 (news): ${LONG_HEADLINES[1]}`)
    expect(siblings).not.toContain(LONG_HEADLINES[3])
  })

  it('never sends the same rewrite prompt twice: a refused attempt is followed by the refusal stated', async () => {
    // `{}` fails the rewrite schema → refused as "invalid JSON", on both attempts.
    openRouterMock.mockResolvedValue('{}')

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: deck(LONG_HEADLINES) })

    // Two attempts per slide, and each slide still ends where it did before — except the COVER,
    // which gets one more, stricter fresh-headline attempt (ENG-848) and then a fallback headline.
    expect(openRouterMock).toHaveBeenCalledTimes(11)
    expect(prepared.map((slide) => slide.rewriteAttempts)).toEqual([2, 2, 2, 2, 2])
    expect(prepared.map((slide) => slide.headlineFallback ?? null)).toEqual(['shortened', null, null, null, null])
    const calls = openRouterMock.mock.calls.map(([system, prompt]) => `${system}\n${prompt}`)
    expect(new Set(calls).size).toBe(calls.length)
    for (const headline of LONG_HEADLINES) {
      const forSlide = openRouterMock.mock.calls
        .map(([, prompt]) => prompt as string)
        .filter((prompt) => currentHeadline(prompt) === headline)
      expect(forSlide).toHaveLength(headline === LONG_HEADLINES[0] ? 3 : 2)
      expect(forSlide[0]).not.toContain('previous rewrite of this slide was rejected')
      expect(forSlide[1]).toContain('Your previous rewrite of this slide was rejected because: invalid JSON.')
    }
  })

  it('refits a slide whose headline an EARLIER slide’s rewrite landed on, against the fitted deck', async () => {
    const slide2Headline = 'Committee splits over the inflation outlook'
    const slide2Rewrite = 'Markets shrug off the surprise decision'
    openRouterMock.mockImplementation(async (_system: string, prompt: string) => {
      const current = currentHeadline(prompt)
      // Slide 1's rewrite lands exactly on slide 2's headline.
      const headline = current === LONG_HEADLINES[0] ? slide2Headline : slide2Rewrite
      return JSON.stringify({ headline, body: BODY, highlightPhrase: '' })
    })
    const headlines = [
      LONG_HEADLINES[0],
      slide2Headline,
      'Traders now expect nothing before the spring',
      'Variable mortgage holders wait longer for relief',
      'Governor promises clearer guidance in December',
    ]

    const prepared = await prepareCarouselDeckCopy({ ...base, sources: deck(headlines) })

    // Slide 1 rewritten; slide 2 passed on its own, then was refitted once the collision showed.
    expect(prepared[0].fitted.headline).toBe(slide2Headline)
    expect(prepared[1].fitted.headline).toBe(slide2Rewrite)
    expect(prepared[1].status).toBe('pass')
    const slide2Call = openRouterMock.mock.calls
      .map(([, prompt]) => prompt as string)
      .find((prompt) => currentHeadline(prompt) === slide2Headline)!
    expect(slide2Call).toContain(`Slide 1 (cover): ${slide2Headline}`)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[carousel-copy-fit] run=run-848 slide 2 collides'))
    // Nothing else was touched.
    expect(prepared.slice(2).map((slide) => slide.rewriteAttempts)).toEqual([0, 0, 0])
  })
})

describe('ENG-975 — an exact-copy deck is never rewritten', () => {
  const meaning = { totalSlides: 5, painted: true, exactCopy: true, operatorCopy: LONG_HEADLINES.join('\n') }

  it('keeps every over-long, empty-headline, duplicate and quoted slide exactly as the operator wrote it, with no model call', async () => {
    const sources = [
      { headline: LONG_HEADLINES[0], body: '' },
      { headline: '', body: `${BODY} ${BODY} ${BODY} ${BODY}` },
      { headline: LONG_HEADLINES[0], body: BODY },
      { headline: '"Patience" is the word', body: 'Short.' },
      { headline: 'Follow us', body: 'and' },
    ]

    const prepared = await prepareCarouselDeckCopy({ ...base, sources, meaning })

    expect(openRouterMock).not.toHaveBeenCalled()
    expect(prepared.map((slide) => ({ headline: slide.fitted.headline, body: slide.fitted.body }))).toEqual(sources)
    expect(prepared.map((slide) => slide.status)).toEqual(['pass', 'pass', 'pass', 'pass', 'pass'])
    expect(prepared.every((slide) => slide.reasons.length === 0 && slide.rewriteAttempts === 0 && !slide.headlineFallback && !slide.coverScope)).toBe(true)
    // Every field is marked theirs, so the lesson check and the layered render leave it alone too.
    expect(prepared.map((slide) => slide.operatorFields)).toEqual(Array(5).fill(['headline', 'body', 'secondaryBody']))
  })
})

/**
 * ENG-848 (A5) — the render-time copy-fit loop in `renderHtmlCarouselForRun` used to call the
 * rewriter bare, so its second attempt was the first prompt sent again. Both loops now go through
 * `rewriteCarouselCopyRemembering`.
 */
describe('rewriteCarouselCopyRemembering — the render-time loop tells its second attempt why the first was refused', () => {
  const slide = {
    position: 2,
    kind: 'body',
    headline: LONG_HEADLINES[1],
    body: BODY,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  } as unknown as Parameters<typeof rewriteCarouselCopyRemembering>[1]['slide']
  const params = {
    slide,
    metric: { headlineLines: 4, bodyLines: 3, fitScale: 1 },
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    articleTitle: base.articleTitle,
    articleSummary: base.articleSummary,
    reasons: ['headline_overfilled'] as Parameters<typeof rewriteCarouselCopyRemembering>[1]['reasons'],
    siblingSlides: [],
  }

  it('a refused first attempt makes the second prompt differ, carrying the refusal reason', async () => {
    openRouterMock.mockResolvedValue('{}')
    const memory: CopyFitRefusalMemory = { previousRefusal: null }

    expect(await rewriteCarouselCopyRemembering(memory, params)).toBeNull()
    expect(memory.previousRefusal).toBe('invalid JSON')
    await rewriteCarouselCopyRemembering(memory, params)

    const [first, second] = openRouterMock.mock.calls.map(([, prompt]) => prompt as string)
    expect(second).not.toBe(first)
    expect(first).not.toContain('previous rewrite of this slide was rejected')
    expect(second).toContain('Your previous rewrite of this slide was rejected because: invalid JSON.')
  })

  it('an accepted answer that changed nothing is remembered as a refusal too', async () => {
    const memory: CopyFitRefusalMemory = { previousRefusal: null }
    const unchanged = { ...params, slide: { ...slide, headline: 'Committee splits over inflation outlook', highlightPhrase: undefined } }
    openRouterMock.mockResolvedValue(JSON.stringify({ headline: unchanged.slide.headline, body: BODY, highlightPhrase: '' }))
    const rewritten = await rewriteCarouselCopyRemembering(memory, unchanged)
    expect(rewritten?.headline).toBe(unchanged.slide.headline)
    expect(memory.previousRefusal).toBe('it returned the copy unchanged, which still fails: headline_overfilled')
  })

  it('a clean rewrite clears the memory', async () => {
    const memory: CopyFitRefusalMemory = { previousRefusal: 'invalid JSON' }
    openRouterMock.mockResolvedValue(JSON.stringify({ headline: 'Committee splits over inflation outlook', body: BODY, highlightPhrase: '' }))
    const rewritten = await rewriteCarouselCopyRemembering(memory, params)
    expect(rewritten?.headline).toBe('Committee splits over inflation outlook')
    expect(memory.previousRefusal).toBeNull()
    expect(openRouterMock.mock.calls[0][1]).toContain('rejected because: invalid JSON.')
  })

  it('the render-time loop in renderHtmlCarouselForRun rewrites through it, never the bare rewriter', () => {
    const source = readFileSync(resolve(__dirname, '../render-html-carousel.ts'), 'utf8')
    const loop = source.slice(source.indexOf('export async function renderHtmlCarouselForRun('))
    expect(loop).toContain('rewriteCarouselCopyRemembering(refusalMemory, {')
    expect(loop).not.toMatch(/await rewriteCarouselCopyToFit\(/)
    // One memory per slide, declared beside that slide's attempt counter.
    expect(loop).toMatch(/let rewriteAttempts = 0[\s\S]{0,400}const refusalMemory: CopyFitRefusalMemory = \{ previousRefusal: null \}/)
  })
})
