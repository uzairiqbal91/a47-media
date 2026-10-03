/**
 * ENG-439 U10 (R17) — the carousel, one slide at a time, with an explicit position.
 *
 * The settled decision rejected the consumer pattern deliberately. Consumer apps show plain dots
 * because missing a slide does not matter there; here it does, because a reviewer approving a
 * five-slide carousel needs to know a fifth slide EXISTS. And Approve is NOT gated on having seen
 * them all — that was judged more annoying than useful on a clearing-out day, so the count informs
 * without blocking.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { ContentDetailPanel } from '../ContentDetailPanel'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))


/** `withImages` slides carry a picture; the rest are still being rendered. */
function carousel(total: number, withImages = total) {
  return {
    id: 'co-1', title: 'Five things', summary: '', formatName: 'Carousel', formatCategory: 'carousel',
    reviewStatus: 'pending_review', rejectionReason: null, content: {},
    carouselCopy: {
      slides: Array.from({ length: total }, (_, i) => ({
        content: {
          headline: `Slide ${i + 1}`,
          image_url: i < withImages ? `https://example.com/s${i + 1}.png` : '',
        },
      })),
      caption: 'Caption',
    },
    carouselQa: null, generatedImageUrls: [], renderVariants: [],
    audioFile: null, videoUrl: null, videoStatus: null,
    createdAt: '2026-08-29T00:00:00Z', guidelineVerdict: null,
  }
}

function renderCarousel(total: number, withImages = total) {
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify(carousel(total, withImages)), { status: 200 }),
  ))
  return render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
}

/**
 * The phone viewer's subtree.
 *
 * `jsdom` has no CSS engine, so `lg:hidden` hides nothing here and BOTH treatments are in the tree
 * at once — the desktop editing stack renders the same slide with the same `alt`. Every query below
 * scopes to this subtree, or it would match the desktop twin and prove nothing.
 */
function phoneViewer(container: HTMLElement): HTMLElement {
  const el = container.querySelector('[data-testid="slide-viewer"]')
  if (!(el instanceof HTMLElement)) throw new Error('slide viewer did not render')
  return el
}

const counter = () => screen.getByText(/^\d+ of \d+$/)

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
})
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
})

describe('knowing where you are (R17)', () => {
  it('opens on the first slide and says how many there are', async () => {
    renderCarousel(5)
    await waitFor(() => expect(counter()).toHaveTextContent('1 of 5'))
  })

  it('advances with the next control', async () => {
    renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    expect(counter()).toHaveTextContent('3 of 5')
  })

  it('goes back again', async () => {
    renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    fireEvent.click(screen.getByRole('button', { name: /previous slide/i }))
    expect(counter()).toHaveTextContent('1 of 5')
  })

  it('stops at both ends rather than wrapping', async () => {
    renderCarousel(3)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    expect(screen.getByRole('button', { name: /previous slide/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    expect(counter()).toHaveTextContent('3 of 3')
    expect(screen.getByRole('button', { name: /next slide/i })).toBeDisabled()
  })

  it('offers no navigation for a single slide', async () => {
    const { container } = renderCarousel(1)
    await waitFor(() => expect(within(phoneViewer(container)).getByAltText('Slide 1')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /next slide/i })).toBeNull()
    expect(screen.queryByText(/1 of 1/)).toBeNull()
  })
})

describe('swiping', () => {
  it('moves on a real swipe', async () => {
    const { container } = renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())
    const stage = within(phoneViewer(container)).getByAltText('Slide 1').parentElement!

    fireEvent.touchStart(stage, { changedTouches: [{ identifier: 1, clientX: 300 }] })
    fireEvent.touchEnd(stage, { changedTouches: [{ identifier: 1, clientX: 200 }] })

    expect(counter()).toHaveTextContent('2 of 5')
  })

  it('does not wrap round when you swipe past the last slide', async () => {
    // The buttons disable themselves at the ends, so they can never exercise the clamp — a swipe
    // can. Without it, swiping on the final slide jumps back to the first, which reads as the
    // carousel losing your place. This mutation survived until the test existed.
    const { container } = renderCarousel(3)
    await waitFor(() => expect(counter()).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    expect(counter()).toHaveTextContent('3 of 3')

    const stage = within(phoneViewer(container)).getByAltText('Slide 3').parentElement!
    fireEvent.touchStart(stage, { changedTouches: [{ identifier: 1, clientX: 300 }] })
    fireEvent.touchEnd(stage, { changedTouches: [{ identifier: 1, clientX: 200 }] })
    expect(counter()).toHaveTextContent('3 of 3')
  })

  it('does not wrap round when you swipe back from the first slide', async () => {
    const { container } = renderCarousel(3)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    const stage = within(phoneViewer(container)).getByAltText('Slide 1').parentElement!
    fireEvent.touchStart(stage, { changedTouches: [{ identifier: 1, clientX: 200 }] })
    fireEvent.touchEnd(stage, { changedTouches: [{ identifier: 1, clientX: 300 }] })
    expect(counter()).toHaveTextContent('1 of 3')
  })

  it('ignores a tap, and a drag too small to be a swipe', async () => {
    // Without a floor, a tap on the picture or a vertical scroll would flick the slide.
    const { container } = renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())
    const stage = within(phoneViewer(container)).getByAltText('Slide 1').parentElement!

    fireEvent.touchStart(stage, { changedTouches: [{ identifier: 1, clientX: 300 }] })
    fireEvent.touchEnd(stage, { changedTouches: [{ identifier: 1, clientX: 290 }] })

    expect(counter()).toHaveTextContent('1 of 5')
  })
})

describe('a carousel whose pictures are still being made', () => {
  it('says so, rather than showing a blank frame with no explanation', async () => {
    // ENG-429 measured a ~3m49s production window in this state. "3 of 5" over an empty frame reads
    // as a broken piece; saying pictures are still arriving reads as an unfinished one.
    renderCarousel(5, 2)
    await waitFor(() => expect(counter()).toBeInTheDocument())
    expect(screen.getByText(/3 of 5 pictures are still being made/i)).toBeInTheDocument()
  })

  it('still lets you reach the slides that have no picture yet', async () => {
    renderCarousel(5, 2)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: /next slide/i }))
    expect(counter()).toHaveTextContent('4 of 5')
    expect(screen.getByText(/Slide 4 — no image yet/)).toBeInTheDocument()
  })

  it('says nothing when every picture has landed', async () => {
    renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())
    expect(screen.queryByText(/still being made/i)).toBeNull()
  })
})

describe('the decision is never gated on slides seen (R17)', () => {
  it('Approve is available on slide one', async () => {
    renderCarousel(5)
    // Wait for the BAR, not the counter. They are separate components resolving off the same
    // viewport effect, and under load they settle in different ticks — waiting on the counter and
    // then querying the bar is a race, which is exactly how this test flaked.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })
})

describe('one treatment per breakpoint', () => {
  it('shows the viewer at every width and keeps the editing stack desktop-only and collapsed', async () => {
    // ENG-1009 — the viewer is the REVIEW view on every screen, so it carries no breakpoint class.
    // The full-size editing stack is a desktop editing surface: `hidden lg:block`, and inside a
    // closed <details> so it never sits between the reviewer and the caption. jsdom applies no CSS,
    // so the honest assertions are the classes and the closed state, never absence.
    const { container } = renderCarousel(5)
    await waitFor(() => expect(counter()).toBeInTheDocument())

    expect(phoneViewer(container).className).not.toMatch(/lg:hidden|hidden lg:/)
    const stack = container.querySelector('details.hidden.lg\\:block')
    expect(stack, 'the desktop editing stack did not render').toBeTruthy()
    expect((stack as HTMLDetailsElement).open).toBe(false)
    // The Regenerate controls are editing surfaces and belong only to the desktop stack.
    expect(within(phoneViewer(container)).queryByRole('button', { name: /regenerate/i })).toBeNull()
  })
})
