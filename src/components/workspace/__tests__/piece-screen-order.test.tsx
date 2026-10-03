/**
 * ENG-1009 — opening a carousel shows the slides, the caption and Approve/Reject first; the render
 * strip and the Canva tools sit below, collapsed but still reachable.
 *
 * jsdom has no layout, so "without scrolling" is asserted as DOCUMENT ORDER: everything a reviewer
 * needs comes before the first tool for changing the piece, and those tools start closed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { ContentDetailPanel } from '../ContentDetailPanel'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), message: vi.fn() } }))

function carousel(overrides: Record<string, unknown> = {}) {
  return {
    id: 'co-1', title: 'Three things', summary: '', formatName: 'Carousel', formatCategory: 'carousel',
    reviewStatus: 'pending_review', rejectionReason: null, content: {},
    carouselCopy: {
      slides: [1, 2, 3].map((n) => ({ content: { headline: `Slide ${n}`, image_url: `https://example.com/s${n}.png` } })),
      caption: 'The caption a reviewer must read.',
    },
    photoCredits: ['Photo: example.com'],
    carouselQa: null, generatedImageUrls: [], renderVariants: [],
    audioFile: null, videoUrl: null, videoStatus: null,
    createdAt: '2026-10-01T00:00:00Z', guidelineVerdict: null,
    ...overrides,
  }
}

function mount(detail: Record<string, unknown>, props: Partial<Parameters<typeof ContentDetailPanel>[0]> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/detail')) return new Response(JSON.stringify(detail), { status: 200 })
    if (url.endsWith('/review')) return new Response(JSON.stringify({ ok: true }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  const utils = render(
    <ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} {...props} />,
  )
  return { ...utils, fetchMock }
}

/** True when `a` comes before `b` in the document. */
function before(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

beforeEach(() => setPhone(false))
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
})

describe('a desktop reviewer opening a carousel', () => {
  it('meets the slides, caption and Approve/Reject before any render or Canva tool', async () => {
    const { container } = mount(carousel(), { onRequestReject: vi.fn() })
    const approve = await screen.findByRole('button', { name: 'Approve' })
    const reject = screen.getByRole('button', { name: 'Reject' })
    const viewer = container.querySelector('[data-testid="slide-viewer"]')!
    const caption = screen.getByText('The caption a reviewer must read.')
    const credit = screen.getByTestId('caption-photo-credits')

    const tools = screen.getByText('Re-render and Canva export').closest('details')!
    const render = screen.getByRole('button', { name: 'Render' })
    const editSlides = screen.getByText('Edit slides one by one').closest('details')!

    for (const first of [viewer, approve, reject, caption, credit]) {
      expect(before(first, tools), 'a review element sits below the Canva tools').toBe(true)
      expect(before(first, editSlides), 'a review element sits below the per-slide edits').toBe(true)
    }
    // Reachable, but collapsed.
    expect(tools.contains(render)).toBe(true)
    expect((tools as HTMLDetailsElement).open).toBe(false)
    expect((editSlides as HTMLDetailsElement).open).toBe(false)
  })

  it('approves from the piece itself, through the review endpoint the feed card uses', async () => {
    const onReviewChanged = vi.fn()
    const { fetchMock } = mount(carousel(), { onReviewChanged })
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(onReviewChanged).toHaveBeenCalledWith('co-1', 'approved'))
    const reviewCall = fetchMock.mock.calls.find(([url]) => String(url) === '/api/content-feed/co-1/review')
    expect(reviewCall?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ action: 'approve' }) })
    // The decision is made: the buttons give way to the outcome.
    expect(await screen.findByText('Approved')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('hands Reject to the feed’s reason dialog', async () => {
    const onRequestReject = vi.fn()
    mount(carousel(), { onRequestReject })
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))
    expect(onRequestReject).toHaveBeenCalledWith('co-1')
  })

  it('points a regulated client at the compliance gate instead of offering a button the server refuses', async () => {
    mount(carousel({ regulated: true }))
    expect(await screen.findByRole('link', { name: 'Open compliance approvals' })).toHaveAttribute(
      'href',
      '/dashboard/clients/ws-1/approvals',
    )
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('keeps the operator’s-own-figures note beside the caption, not inside a closed panel', async () => {
    // ENG-977's "check them before approving" note used to sit inside the closed "Slide details".
    mount(carousel({
      carouselCopy: { ...carousel().carouselCopy, own_copy_claims: { unsupported: ['40%'], off_slides: [] } },
    }))
    const note = await screen.findByText(/operator.s own, from their copy, and no source backs them: 40%/)
    expect(note.closest('details'), 'the note is inside a collapsible panel').toBeNull()
    const tools = screen.getByText('Re-render and Canva export').closest('details')!
    expect(before(note, tools)).toBe(true)
  })

  it('opens the render tools by itself when the render failed, since Render is the next step', async () => {
    mount(carousel({
      carouselCopy: { slides: [{ content: { headline: 'One' } }], caption: 'c' },
      renderVariants: [{
        id: 'v1', contentOutputId: 'co-1', runId: 'r1', clientWorkspaceId: 'ws-1', method: 'ai_reference',
        status: 'failed', attemptNumber: 1, isSelected: true, imageUrls: [], qaSnapshot: null,
        renderMetadata: {}, model: 'gpt-image-2', promptVersion: 'v1',
        createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
      }],
    }))
    expect(await screen.findByText(/The images were not rendered/)).toBeInTheDocument()
    const tools = screen.getByText('Re-render and Canva export').closest('details') as HTMLDetailsElement
    expect(tools.open).toBe(true)
  })
})

describe('a phone reviewer', () => {
  it('gets one Approve — the pinned bar — and the slides and caption without opening anything', async () => {
    setPhone(true)
    const { container } = mount(carousel(), { onRequestReject: vi.fn() })
    // The first paint is the desktop branch (the viewport hook resolves after mount); wait for the
    // phone treatment to settle rather than reading the first frame.
    await waitFor(() => expect(container.querySelector('.above-mobile-nav-flush'), 'the pinned bar').not.toBeNull())
    await waitFor(() => expect(screen.queryByTestId('piece-decision-row')).toBeNull())
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
    const viewer = container.querySelector('[data-testid="slide-viewer"]')!
    expect(viewer.closest('details')).toBeNull()
    expect(screen.getByText('The caption a reviewer must read.').closest('details')).toBeNull()
  })
})
