/**
 * ENG-475 — the OPEN PIECE reads the run, not just the feed card.
 *
 * The derivation already knew how to answer for the window before any variant row exists: with no
 * variants, the run says whether work is happening. The feed's poll passed it. The detail panel
 * passed a hardcoded `null` in both of its call sites, so the same carousel that showed "Drawing
 * 0/5" on the card showed a grey "Slide 1 — no image" frame under no banner once opened — two
 * surfaces disagreeing about one fact, which is the bug this ticket exists to remove.
 *
 * Measured on a live run 2026-09-01: a carousel a minute old, run in flight, zero variant rows.
 *
 * These assert what the operator SEES, because the defect was invisible to every unit test of the
 * derivation itself — that function was already correct.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import { ContentDetailPanel } from '../ContentDetailPanel'

vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))

/** A carousel with copy for two slides and no pictures yet — the state under test. */
function detailPayload(over: Record<string, unknown> = {}) {
  return {
    id: 'co-carousel',
    title: 'Anthropic expands Mythos 5 access',
    summary: '',
    formatName: 'Carousel',
    formatCategory: 'carousel',
    reviewStatus: 'draft',
    rejectionReason: null,
    content: null,
    carouselCopy: {
      caption: 'A caption.',
      slides: [
        { content: { headline: 'One' } },
        { content: { headline: 'Two' } },
      ],
    },
    carouselQa: null,
    generatedImageUrls: [],
    renderVariants: [],
    heroImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
    publishOptions: [],
    socialConnections: [],
    socialPosts: [],
    createdAt: '2026-09-01T09:00:00Z',
    guidelineVerdict: null,
    ...over,
  }
}

function mountWith(payload: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/detail')) return new Response(JSON.stringify(payload), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }))
  return render(
    <ContentDetailPanel contentOutputId="co-carousel" workspaceId="ws-1" onClose={() => {}} />,
  )
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('the open piece answers from the run before any variant exists', () => {
  it('says the slides are being drawn while the run is in flight', async () => {
    mountWith(detailPayload({ renderRun: { inFlight: true, rowAgeMs: 60_000 } }))

    // The banner: the question the operator opened the piece to answer.
    expect(await screen.findByText(/Drawing the images/)).toBeInTheDocument()
    // And the frames underneath agree with it, rather than reading as broken.
    expect(await screen.findByText('Drawing slide 1…')).toBeInTheDocument()
    expect(screen.queryByText('Slide 1 — no image')).not.toBeInTheDocument()
  })

  it('calls a variant-less piece failed once it is past the measured grace period', async () => {
    // Run finished, nothing produced, row hours old — the 14.4% measured on prod.
    mountWith(detailPayload({ renderRun: { inFlight: false, rowAgeMs: 4 * 60 * 60 * 1000 } }))

    expect(await screen.findByText(/The images were not rendered/)).toBeInTheDocument()
    expect(await screen.findByText('Slide 1 — not rendered')).toBeInTheDocument()
  })

  it('reads exactly as before when the deployment does not send the run', async () => {
    // The field is optional on purpose: an older server sends no `renderRun`, and the piece must
    // fall back to the silence it had rather than inventing a verdict.
    mountWith(detailPayload())

    expect(await screen.findByText('Slide 1 — no image')).toBeInTheDocument()
    expect(screen.queryByText(/Drawing the images/)).not.toBeInTheDocument()
    expect(screen.queryByText(/The images were not rendered/)).not.toBeInTheDocument()
  })
})

describe('ENG-1349 — a made video is never polled as a rendering carousel', () => {
  function detailCalls() {
    return vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes('/detail')).length
  }

  it('a styled video in its first minutes asks for its detail once, not every 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mountWith(detailPayload({
        formatName: 'Video', formatCategory: 'video', carouselCopy: null,
        content: { kind: 'styled_video', format: 'carousel', plan_status: 'made', pages: [] },
        renderRun: { inFlight: true, rowAgeMs: 60_000 },
      }))
      await waitFor(() => expect(detailCalls()).toBe(1))
      await vi.advanceTimersByTimeAsync(16_000)
      expect(detailCalls()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a carousel whose slides are still drawing keeps asking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mountWith(detailPayload({ renderRun: { inFlight: true, rowAgeMs: 60_000 } }))
      await waitFor(() => expect(detailCalls()).toBe(1))
      // The poll is armed only after the first response renders, which can land after the first
      // fast-forward on a busy machine. Step the clock until it asks again (bounded at 30 s).
      for (let step = 0; step < 6 && detailCalls() <= 1; step++) await vi.advanceTimersByTimeAsync(5_000)
      expect(detailCalls()).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
