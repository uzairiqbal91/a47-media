import { describe, expect, it, vi } from 'vitest'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'

// The compose and the text layout are stubbed: this test is about which WORDS the template rescue draws.
// The layout says a headline holding the quote never fits (production: the merged headline overflowed and
// even the smaller type could not hold it), while a body box holds the quote.
const composeMock = vi.fn()
const QUOTE_WORDS = 'not about what you do'
vi.mock('@/lib/content/carousel-satori-compositor', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/content/carousel-satori-compositor')>()
  return {
    ...actual,
    composeSatoriCarouselSlide: (...args: unknown[]) => composeMock(...args),
    layoutSatoriSlideText: async (params: { slide: { headline: string; body?: string } }) => ({
      metrics: {
        headline: { lines: 3, truncated: params.slide.headline.includes(QUOTE_WORDS) },
        body: params.slide.body?.trim() ? { lines: 2, truncated: false } : null,
      },
    }),
  }
})
vi.mock('@/lib/content/carousel-copy-fit', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/content/carousel-copy-fit')>()
  return { ...actual, rewriteCarouselCopyRemembering: async () => null }
})

import { composeHtmlFallbackSlide } from '@/lib/content/render-html-carousel'
import { carouselBodyFallbackCandidates, drawnCopyKeepsQuotation } from '@/lib/content/carousel-copy-fit'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

/**
 * ENG-1955 (production, 6 Nov, andre-trungphan, variant a7eed298 slide 4) — after a Fix-slides "Use a
 * different still" swap, the photo window failed and slide 4 went to this template. The style's slide
 * forbids a body box, so the quote ("“It's not about what you do when things are going well.” — Kenn
 * Ricci, 1:10:01") was merged into the headline; the merged headline overflowed, and the copy-fit swapped
 * in the writer's planned headline. The slide shipped with no quote (`drawn_copy.body: ""`).
 */
const HEADLINE = 'Then comes the service test: what happens when things go wrong?'
const QUOTE = '“It\'s not about what you do when things are going well.” — Kenn Ricci, 1:10:01'

function style(headlineBox: { y: number; height: number }) {
  return {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceCount: 1,
    referenceSequence: [{
      position: 1,
      slideClass: 'content',
      layout: {
        source: 'reconciled_component_analysis',
        confidence: 0.95,
        mediaBox: { x: 0.07, y: 0.42, width: 0.86, height: 0.3 },
        logoSlot: { box: { x: 0.048, y: 0.9, width: 0.1, height: 0.05 }, confidence: 0.95 },
        headlineSlot: { box: { x: 0.067, ...headlineBox, width: 0.854 }, align: 'left', maxLines: 5, maxWords: 20, minLines: 2, minWords: 6, overflow: 'fit', presence: 'required', targetLines: 4, verticalAlign: 'top', typography: { family: 'sans', sizePx: 64, weight: 800, lineHeight: 1.05, letterSpacingEm: 0 } },
        bodySlot: { box: { x: 0.07, y: 0.9, width: 0.86, height: 0.05 }, align: 'left', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'fit', presence: 'forbidden', targetLines: 0, verticalAlign: 'top' },
        warnings: [],
        overlayTreatments: [],
      },
    }],
  }
}

function contextFor(profile: unknown) {
  return {
    input: {
      runId: 'run-quote', contentOutputId: 'output-quote', width: 1080, height: 1440,
      theme: {
        background: '#fff', surface: '#fff', foreground: '#111', muted: '#666',
        accent: '#2563eb', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example',
      },
      styleProfile: profile,
      slides: [],
    } as unknown as CarouselRenderInput,
    // The writer's own copy for the slide, which the copy-fit offers as `planned_copy`.
    carouselCopy: { slides: [{ source_content: { headline: HEADLINE, body: QUOTE } }] },
  } as never
}

const slide = {
  position: 1, kind: 'body', headline: HEADLINE, body: QUOTE,
  resolvedImageUrl: `data:image/png;base64,${Buffer.from('still').toString('base64')}`,
  asset: { assetType: 'real_photo', reasonCode: 'operator_supplied_photo' },
} as unknown as CarouselRenderSlide

const png = Buffer.from('composite')

describe('composeHtmlFallbackSlide — a quotation is never dropped (ENG-1955)', () => {
  it('room under the headline: the quote keeps its own box, even on a rescue that is not keepBody', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: png, metrics: {} })
    const result = await composeHtmlFallbackSlide({ context: contextFor(style({ y: 0.08, height: 0.3 })), slide })
    const drawn = composeMock.mock.calls.at(-1)![0].slide
    expect(drawn.headline).toBe(HEADLINE)
    expect(drawn.body).toBe(QUOTE)
    expect(result.copyShortening ?? []).not.toContain('copy_did_not_fit')
  })

  it('no room under the headline: the quote stays in the merged headline, set smaller, kept whole and flagged', async () => {
    composeMock.mockReset()
    composeMock.mockResolvedValue({ composite: png, background: png, metrics: {} })
    // The headline box reaches the foot: no body box fits under it, so the quote joins the headline.
    const result = await composeHtmlFallbackSlide({ context: contextFor(style({ y: 0.78, height: 0.15 })), slide })
    const drawn = composeMock.mock.calls.at(-1)![0].slide
    expect(`${drawn.headline} ${drawn.body ?? ''}`).toContain(QUOTE_WORDS)
    expect(drawnCopyKeepsQuotation(QUOTE, drawn)).toBe(true)
    expect(result.copyShortening).toContain('copy_did_not_fit')
  })
})

describe('carouselBodyFallbackCandidates — a quotation body is tried whole (ENG-1955)', () => {
  it('offers the quote whole, never cut to its leading sentences, though its attribution ends on a time', () => {
    const candidates = carouselBodyFallbackCandidates({
      current: { headline: HEADLINE, body: QUOTE },
      planned: [{ headline: HEADLINE, body: QUOTE }],
      slot: { maxWords: 8, maxCharacters: 40 },
      completeProse: true,
    })
    expect(candidates).toEqual([{ text: QUOTE, fallback: 'smaller_type' }])
  })

  it('a plain body still gets its shortened candidates', () => {
    const candidates = carouselBodyFallbackCandidates({
      current: { headline: HEADLINE, body: 'Service matters most. Money matters too. Jets come last.' },
      planned: [],
      slot: { maxWords: 6, maxCharacters: 60 },
      completeProse: true,
    })
    expect(candidates.some((candidate) => candidate.fallback === 'shortened')).toBe(true)
  })
})

describe('drawnCopyKeepsQuotation (ENG-1955)', () => {
  it('true only when the quoted words are still drawn', () => {
    expect(drawnCopyKeepsQuotation(QUOTE, { headline: HEADLINE, body: QUOTE })).toBe(true)
    expect(drawnCopyKeepsQuotation(QUOTE, { headline: `${HEADLINE} ${QUOTE}`, body: '' })).toBe(true)
    // Production a7eed298: the planned headline, no body.
    expect(drawnCopyKeepsQuotation(QUOTE, { headline: HEADLINE, body: '' })).toBe(false)
    // A curly apostrophe inside the quote does not end it.
    expect(drawnCopyKeepsQuotation('“It’s the whole game.” — K. Ricci', { headline: 'x', body: '' })).toBe(false)
    expect(drawnCopyKeepsQuotation('No quote here.', { headline: 'x', body: '' })).toBe(true)
  })
})
