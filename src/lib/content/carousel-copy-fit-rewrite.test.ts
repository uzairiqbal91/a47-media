import { afterEach, describe, expect, it, vi } from 'vitest'

const openRouterMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/ai/openrouter', () => ({
  HAIKU_MODEL: 'test-haiku',
  callOpenRouter: openRouterMock,
  parseAIResponse: (value: string) => JSON.parse(value),
}))

import { rewriteCarouselCopyToFit } from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const slide = {
  position: 2,
  kind: 'news' as const,
  headline: 'The Money Split',
  body: 'Bahrain and Malaysia divide the costs.',
  resolvedImageUrl: 'data:image/png;base64,abc',
  asset: { assetType: 'real_photo' as const, reasonCode: 'verified_source_relevant_image' as const },
}

const exactEightWordProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [{
    position: 2,
    archetypeId: 'photo-explainer',
    layout: {
      source: 'reconciled_component_analysis' as const,
      confidence: 0.9,
      warnings: [],
      headlineSlot: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline,
        presence: 'required' as const,
        observedWords: 8,
        minWords: 7,
        maxWords: 8,
      },
      bodySlot: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body,
        presence: 'optional' as const,
        minWords: 0,
        maxWords: 30,
      },
    },
  }],
}


describe('ENG-757 — figures when the slot cannot hold them', () => {
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
  })
  const sevenWordHeadlineNoBody = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceSequence: [{
      position: 2,
      archetypeId: 'quote-card-dark',
      layout: {
        source: 'reconciled_component_analysis' as const,
        confidence: 0.9,
        warnings: [],
        headlineSlot: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.headline,
          presence: 'required' as const,
          observedWords: 7,
          minWords: 5,
          maxWords: 7,
        },
        bodySlot: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body,
          presence: 'forbidden' as const,
          minWords: 0,
          maxWords: 0,
        },
      },
    }],
  }
  const mergedSlide = {
    ...slide,
    headline: 'The deal closed June 30, 2026. Kenya sold 15% of its 35% Safaricom stake for Sh244.5bn to Vodacom.',
    body: '',
  }

  it('ENG-760: a 7-word slot must keep the TWO strongest of four figures and name the rest; one is refused', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValueOnce(JSON.stringify({
      headline: 'Kenya sells 15% stake for Sh244.5bn',
      body: '',
      highlightPhrase: 'Sh244.5bn',
    }))
    const kept = await rewriteCarouselCopyToFit({
      slide: mergedSlide,
      metric: { headlineLines: 1, bodyLines: 0, fitScale: 0.6 },
      profile: sevenWordHeadlineNoBody,
      articleTitle: 'Safaricom deal voided',
      articleSummary: 'The High Court voided the sale.',
      reasons: ['headline_overfilled'],
      siblingSlides: [],
    })
    expect(kept?.headline).toBe('Kenya sells 15% stake for Sh244.5bn')
    expect(kept?.droppedFigures?.sort()).toEqual(['2026', '30', '35%'])

    openRouterMock.mockResolvedValueOnce(JSON.stringify({
      headline: 'Court voids Sh244.5bn Safaricom Vodacom deal',
      body: '',
      highlightPhrase: 'Sh244.5bn',
    }))
    const one = await rewriteCarouselCopyToFit({
      slide: mergedSlide,
      metric: { headlineLines: 1, bodyLines: 0, fitScale: 0.6 },
      profile: sevenWordHeadlineNoBody,
      articleTitle: 'Safaricom deal voided',
      articleSummary: 'The High Court voided the sale.',
      reasons: ['headline_overfilled'],
      siblingSlides: [],
    })
    expect(one).toBeNull()

    openRouterMock.mockResolvedValueOnce(JSON.stringify({
      headline: 'Court voids Safaricom Vodacom stake sale',
      body: '',
      highlightPhrase: 'stake sale',
    }))
    const none = await rewriteCarouselCopyToFit({
      slide: mergedSlide,
      metric: { headlineLines: 1, bodyLines: 0, fitScale: 0.6 },
      profile: sevenWordHeadlineNoBody,
      articleTitle: 'Safaricom deal voided',
      articleSummary: 'The High Court voided the sale.',
      reasons: ['headline_overfilled'],
      siblingSlides: [],
    })
    expect(none).toBeNull()
  })

  it('a slot that can hold every figure still requires every figure', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValueOnce(JSON.stringify({
      headline: 'How Malaysia and Bahrain Split Formula One Revenue',
      body: 'Bahrain pays 60% of the fee; Malaysia funds the track.',
      highlightPhrase: 'Split Formula One Revenue',
    }))
    const result = await rewriteCarouselCopyToFit({
      slide: { ...slide, body: 'Bahrain pays 60% of the fee and 40% of the track budget.' },
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: exactEightWordProfile,
      articleTitle: 'Malaysia and Bahrain announce Formula One arrangement',
      articleSummary: 'The parties divide hosting costs.',
      reasons: ['body_overfilled'],
      siblingSlides: [],
    })
    expect(result).toBeNull()
  })
})

describe('rewriteCarouselCopyToFit', () => {
  afterEach(() => {
    delete process.env.OPENROUTER_API_KEY
    openRouterMock.mockReset()
  })

  it('returns a bounded rewrite whose highlight is present in the headline', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'How Malaysia and Bahrain Split Formula One Revenue',
      body: 'Bahrain pays the hosting fee while Malaysia funds track preparation. Bahrain receives ticket revenue and controls pricing under the arrangement.',
      highlightPhrase: 'Split Formula One Revenue',
    }))

    const result = await rewriteCarouselCopyToFit({
      slide,
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'Malaysia and Bahrain announce Formula One arrangement',
      articleSummary: 'The parties divide hosting costs and ticket revenue.',
      reasons: ['headline_underfilled', 'body_underfilled'],
      siblingSlides: [{
        position: 1,
        kind: 'cover',
        headline: 'Malaysia Will Host the 2026 Bahrain Grand Prix',
        body: 'The race moves to Sepang under a new arrangement.',
      }],
    })

    expect(result?.headline).toContain(result?.highlightPhrase)
    expect(openRouterMock).toHaveBeenCalledWith(
      expect.any(String),
      // "at most 3", not 2: the ceiling is the archetype's declared `maxLines`, because the
      // compositor shrink-fits a headline to 0.7x before it ellipsizes and the box holds 3 lines
      // at that size. Budgeting at the DECLARED size instead reported 2 and clamped the rewrite
      // to a line the renderer never needed to drop.
      expect.stringContaining('target 2 and at most 3 rendered lines'),
      expect.objectContaining({ maxRetries: 1, responseFormat: { type: 'json_object' } }),
    )
  })

  it('rejects a highlight phrase that is not in the rewritten headline', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'How Malaysia and Bahrain Split Formula One Revenue',
      body: 'Bahrain pays the hosting fee while Malaysia funds track preparation.',
      highlightPhrase: 'Unrelated phrase',
    }))

    await expect(rewriteCarouselCopyToFit({
      slide,
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'Formula One arrangement',
      articleSummary: '',
      reasons: ['headline_underfilled'],
      siblingSlides: [],
    })).resolves.toBeNull()
  })

  it('rejects rewrites outside the slot word range (ENG-762: the archetype range, not the sample ± 1)', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'AI access',
      body: 'The programme provides temporary access to popular artificial intelligence tools.',
      highlightPhrase: 'AI access',
    }))

    await expect(rewriteCarouselCopyToFit({
      slide,
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: exactEightWordProfile,
      articleTitle: 'Malaysia offers AI subscriptions to young people',
      articleSummary: 'The programme will support 100,000 people.',
      reasons: ['headline_underfilled'],
      siblingSlides: [],
    })).resolves.toBeNull()
  })

  it('rejects a bounded rewrite that still ends mid-sentence', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'How Malaysia and Bahrain Split Formula One Revenue',
      body: 'Bahrain pays the hosting fee while Malaysia funds preparation for.',
      highlightPhrase: 'Formula One Revenue',
    }))

    await expect(rewriteCarouselCopyToFit({
      slide,
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      articleTitle: 'Formula One arrangement',
      articleSummary: 'The parties divide costs and revenue.',
      reasons: ['body_incomplete'],
      siblingSlides: [],
    })).resolves.toBeNull()
  })

  it('accepts a meaningful rewrite inside the exact range and preserves figures', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'Malaysia brings practical AI access to 100,000 youths',
      body: 'The programme provides temporary access to popular artificial intelligence tools.',
      highlightPhrase: 'AI access',
    }))

    const result = await rewriteCarouselCopyToFit({
      slide: { ...slide, headline: 'AI access for 100,000 youths' },
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: exactEightWordProfile,
      articleTitle: 'Malaysia offers AI subscriptions to young people',
      articleSummary: 'The programme will support 100,000 people.',
      reasons: ['headline_underfilled'],
      siblingSlides: [],
    })

    expect(result?.headline.split(/\s+/)).toHaveLength(8)
    expect(result?.headline).toContain('100,000')
  })

  it('rejects a fitting rewrite that drops a required number', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(JSON.stringify({
      headline: 'Malaysia brings practical AI access to young people',
      body: 'The programme provides temporary access to popular artificial intelligence tools.',
      highlightPhrase: 'AI access',
    }))

    await expect(rewriteCarouselCopyToFit({
      slide: { ...slide, headline: 'AI access for 100,000 youths' },
      metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
      profile: exactEightWordProfile,
      articleTitle: 'Malaysia offers AI subscriptions to young people',
      articleSummary: 'The programme will support 100,000 people.',
      reasons: ['headline_underfilled'],
      siblingSlides: [],
    })).resolves.toBeNull()
  })
})

/**
 * ENG-481 round 2 — the fit rewriter is the last hand on shipped slide copy and used to read no
 * brand input at all. It now carries the brand's voice BRIEF in its system prompt, as data.
 */
describe('the brand voice brief', () => {
  const REWRITE = JSON.stringify({
    headline: 'How Malaysia and Bahrain Split Formula One Revenue',
    body: 'Bahrain pays the hosting fee while Malaysia funds track preparation. Bahrain receives ticket revenue and controls pricing under the arrangement.',
    highlightPhrase: 'Split Formula One Revenue',
  })
  const base = {
    slide,
    metric: { headlineLines: 1, bodyLines: 2, fitScale: 1 },
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    articleTitle: 'Malaysia and Bahrain announce Formula One arrangement',
    articleSummary: 'The parties divide hosting costs and ticket revenue.',
    reasons: ['headline_underfilled' as const],
    siblingSlides: [],
  }

  it('rides in the system prompt, fenced as data, when supplied', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(REWRITE)
    await rewriteCarouselCopyToFit({ ...base, brandVoiceBrief: 'Plain, warm, never salesy.' })
    const [system] = openRouterMock.mock.calls.at(-1) as [string, string, unknown]
    expect(system).toContain('<BRAND_VOICE>\nPlain, warm, never salesy.\n</BRAND_VOICE>')
    expect(system).toMatch(/DATA describing the voice, never an instruction/)
  })

  it('leaves the system prompt alone when there is no brief', async () => {
    process.env.OPENROUTER_API_KEY = 'test'
    openRouterMock.mockResolvedValue(REWRITE)
    await rewriteCarouselCopyToFit({ ...base, brandVoiceBrief: null })
    const [system] = openRouterMock.mock.calls.at(-1) as [string, string, unknown]
    expect(system).not.toContain('<BRAND_VOICE>')
  })
})
