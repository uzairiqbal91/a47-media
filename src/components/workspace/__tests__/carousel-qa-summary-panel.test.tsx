/**
 * ENG-526 — the panel renders the evidence the gate now accepts.
 *
 * The gate fix widened `readCarouselQaFromCarouselCopy` to fall back to the five-field SUMMARY, so
 * `GET /detail` began sending `carouselQa` for `ai_reference` carousels where it had always sent
 * `null`. `CarouselQaDetails` was written against the FULL snapshot and dereferenced
 * `qa.paletteStatus.replace(...)` and `qa.slides.map(...)` unconditionally — neither of which a
 * summary carries, because `carouselQaSummarySchema` has no such keys and zod strips the rest.
 *
 * Measured on production 2026-09-04: 254 of 277 gated carousels return a summary-only object under
 * the new reader — the SAME 254 the fix unblocks. Every one of them would have thrown
 * `Cannot read properties of undefined (reading 'replace')` on open, trading a blocked Approve
 * button for a broken screen. The client already believed this: `selectVariant` sets `setQa(null)`
 * for `ai_reference` precisely because it has no renderable per-slide QA.
 *
 * These assert what the operator SEES, because a type-check could not catch it — the boundary is
 * `NextResponse.json` and an `as CarouselQaSnapshot` cast.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

import { ContentDetailPanel } from '../ContentDetailPanel'

vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))

/** Exactly what `readCarouselQaFromCarouselCopy` returns for an `ai_reference` row: five fields. */
const SUMMARY_ONLY = {
  status: 'needs_review',
  renderedCount: 5,
  expectedCount: 5,
  reasonCodes: ['ai_generated_whole_slide', 'exact_copy_ocr_pending'],
  safeSummary: 'AI-reference slides rendered. Compare visually and verify exact copy before selecting.',
}

/** A measured `html_css` snapshot — the shape the panel was originally written against. */
const MEASURED = {
  version: 1,
  status: 'needs_review',
  renderedCount: 1,
  expectedCount: 1,
  reasonCodes: ['headline_overflow'],
  safeSummary: 'One slide needs a look.',
  paletteStatus: 'degraded',
  slides: [{
    position: 1,
    status: 'needs_review',
    reasonCodes: ['headline_overflow'],
    style: { archetypeId: 'a1', archetypeRole: 'content' },
    asset: { type: 'real_photo', imageRegister: 'photo', candidateCount: 2, matchScore: 0.9, sourceUrl: 'https://e.test/a.jpg' },
    fonts: {
      heading: { requestedFamily: 'Inter', resolvedFamily: 'Inter', loaded: true },
      body: { requestedFamily: 'Inter', resolvedFamily: 'Inter', loaded: true },
    },
    copyFit: { headlineLines: 3, bodyLines: 2, fitScale: 0.9, rewriteAttempts: 1 },
  }],
}

function detailPayload(carouselQa: unknown) {
  return {
    id: 'co-carousel',
    title: 'A carousel',
    summary: '',
    formatName: 'Carousel',
    formatCategory: 'carousel',
    reviewStatus: 'draft',
    rejectionReason: null,
    content: null,
    carouselCopy: { caption: 'A caption.', slides: [{ content: { headline: 'One' } }] },
    carouselQa,
    generatedImageUrls: [],
    renderVariants: [],
    infographicImage: null,
    heroImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
    publishOptions: [],
    socialConnections: [],
    socialPosts: [],
    createdAt: '2026-09-01T09:00:00Z',
    guidelineVerdict: null,
  }
}

function mountWith(carouselQa: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/detail')) {
      return new Response(JSON.stringify(detailPayload(carouselQa)), { status: 200 })
    }
    return new Response(JSON.stringify({}), { status: 200 })
  }))
  return render(
    <ContentDetailPanel contentOutputId="co-carousel" workspaceId="ws-1" onClose={() => {}} />,
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('ENG-526 — a summary-only QA record renders instead of crashing the panel', () => {
  it('opens an ai_reference carousel and shows its counts', async () => {
    mountWith(SUMMARY_ONLY)

    // Before the guard this threw inside render and the panel never mounted.
    expect(await screen.findByText('Render details')).toBeInTheDocument()
    expect(await screen.findByText(/5\/5 slides/)).toBeInTheDocument()
  })

  it('says plainly that there are no per-slide measurements, rather than inventing them', async () => {
    mountWith(SUMMARY_ONLY)

    expect(await screen.findByText(/no per-slide measurements to show/)).toBeInTheDocument()
    // `palette undefined` / `snapshot vundefined` must never reach the operator.
    expect(screen.queryByText(/palette/)).not.toBeInTheDocument()
    expect(screen.queryByText(/snapshot v/)).not.toBeInTheDocument()
    // And it is NOT the "older render" message — this render is current, it is just unmeasurable.
    expect(screen.queryByText(/No versioned QA snapshot/)).not.toBeInTheDocument()
  })

  it('still shows the full per-slide breakdown when the renderer did measure it', async () => {
    mountWith(MEASURED)

    expect(await screen.findByText(/palette degraded/)).toBeInTheDocument()
    expect(await screen.findByText(/snapshot v1/)).toBeInTheDocument()
    expect(await screen.findByText('Style')).toBeInTheDocument()
    expect(await screen.findByText('Copy fit')).toBeInTheDocument()
    expect(screen.queryByText(/no per-slide measurements to show/)).not.toBeInTheDocument()
  })

  it('keeps the older-render message when there is genuinely no evidence', async () => {
    mountWith(null)

    expect(await screen.findByText(/No versioned QA snapshot/)).toBeInTheDocument()
  })
})
