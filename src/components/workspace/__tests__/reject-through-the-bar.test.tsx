/**
 * ENG-439 U11 (R13, R19) — Reject driven through the REAL wiring, end to end.
 *
 * Every other reject test renders `RejectDialog` directly with `open` hardcoded, so all of them
 * stayed green while the button that opens it was dead: the sheet lived only in the feed branch,
 * below `ContentFeed`'s `if (openId)` early return, so with a piece open nothing could mount it.
 * A phone operator tapped Reject and the app did nothing at all, silently.
 *
 * So this file asserts the SEQUENCE — card → open piece → the pinned bar's Reject → the sheet —
 * and never renders the sheet itself. It is the only test that can see that seam break.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { routerMockState, routerPush } from './fixtures/router-mock'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

const fakeChannel = {
  on: vi.fn(function (this: unknown) { return fakeChannel }),
  subscribe: vi.fn(function (this: unknown) { return fakeChannel }),
}
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: () => fakeChannel,
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
  }),
}))

let reviewPosts: Array<Record<string, unknown>> = []
let reviewResponse: { ok: boolean; body: Record<string, unknown> } = { ok: true, body: { ok: true } }

const FEED_ITEM = {
  id: 'co-1', runId: 'run-1', title: 'A piece to reject', summary: 's',
  imageUrl: null, thumbnailUrl: null, format: 'Social Post', formatName: 'Social Post',
  reviewStatus: 'pending_review', reviewedBy: null, reviewedAt: null, rejectionReason: null,
  createdAt: '2026-08-29T00:00:00Z', hasCarousel: false, hasAudio: false, hasVideo: false,
  hasImages: false, heroImage: null, versionNumber: 1, creator: null,
}

const DETAIL = {
  id: 'co-1', title: 'A piece to reject', summary: '', formatName: 'Text', formatCategory: 'text',
  reviewStatus: 'pending_review', rejectionReason: null,
  content: { body: 'One.\n\nTwo.\n\nThree.' },
  carouselCopy: null, carouselQa: null, generatedImageUrls: [], renderVariants: [],
  infographicImage: null, audioFile: null, videoUrl: null, videoStatus: null,
  createdAt: '2026-08-29T00:00:00Z', guidelineVerdict: null, regulated: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
  reviewPosts = []
  reviewResponse = { ok: true, body: { ok: true } }
  routerMockState.reset('/w/ws-1/library')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/review') && init?.method === 'POST') {
      reviewPosts.push(JSON.parse(String(init.body ?? '{}')))
      return new Response(JSON.stringify(reviewResponse.body), { status: reviewResponse.ok ? 200 : 403 })
    }
    if (url.includes('/detail')) return new Response(JSON.stringify(DETAIL), { status: 200 })
    if (url.includes('/api/content-feed')) {
      return new Response(JSON.stringify({ items: [FEED_ITEM], nextCursor: null, hasMore: false, regulated: false }), { status: 200 })
    }
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }))
})
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
})

function renderFeed() {
  return render(
    <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
      <ContentFeed statusFilter="all" formatFilter="all" />
    </WorkspaceProvider>,
  )
}

/**
 * The bar is the ONLY `fixed inset-x-0` element in this tree, and scoping to it is load-bearing:
 * jsdom has no CSS engine, so the desktop panel's own Reject renders too and an unscoped query
 * would find it and pass while the phone control stayed dead.
 */
/**
 * Is the piece still open?
 *
 * `hidden: true` is load-bearing in BOTH directions. Radix marks the entire background
 * `aria-hidden` while the sheet is open, so the default accessibility-tree query cannot see the
 * still-mounted panel — and a `queryBy` without it would report "closed" for a piece that is merely
 * behind a modal, passing the closes-on-accept assertion even if nothing closed.
 */
function pieceIsOpen() {
  return screen.queryByRole('button', { name: /back to feed/i, hidden: true }) !== null
}

async function openPieceAndFindBar(container: HTMLElement) {
  await waitFor(() => expect(screen.getByText('A piece to reject')).toBeInTheDocument())
  fireEvent.click(screen.getByText('A piece to reject'))
  await waitFor(() => expect(screen.getByRole('button', { name: /back to feed/i })).toBeInTheDocument())
  // The bar mounts a render AFTER the piece: `useIsPhoneViewport` resolves in an effect, so the
  // first render of the loaded panel still reads desktop. Sampling once here found nothing and
  // looked exactly like the dead-control bug this file exists to catch.
  let bar: HTMLElement | null = null
  await waitFor(() => {
    bar = container.querySelector<HTMLElement>('.fixed.inset-x-0')
    expect(bar, 'the pinned phone decision bar never rendered').toBeTruthy()
  })
  return bar!
}

describe('the pinned bar actually opens the reject sheet (R13 → R19)', () => {
  it('shows the reason chips over the open piece', async () => {
    const { container } = renderFeed()
    const bar = await openPieceAndFindBar(container)

    fireEvent.click(within(bar).getByRole('button', { name: /^reject$/i }))

    // The sheet, not a toast and not silence.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Wrong angle' })).toBeInTheDocument(),
    )
    // And the piece is still there underneath — the sheet renders OVER it.
    expect(pieceIsOpen(), 'the sheet replaced the piece instead of covering it').toBe(true)
  })

  it('sends the reason and returns to the feed once the rejection is accepted', async () => {
    const { container } = renderFeed()
    const bar = await openPieceAndFindBar(container)
    fireEvent.click(within(bar).getByRole('button', { name: /^reject$/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Wrong angle' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Wrong angle' }))
    fireEvent.click(screen.getByRole('button', { name: /reject piece/i }))

    await waitFor(() => expect(reviewPosts).toHaveLength(1))
    expect(reviewPosts[0]).toMatchObject({ action: 'reject', rejection_reason: 'Wrong angle' })

    // A rejected piece has nothing left to decide, so the panel closes and the address clears.
    await waitFor(() => expect(pieceIsOpen(), 'the rejected piece stayed open').toBe(false))
    expect(routerMockState.params.get('piece')).toBeNull()
  })

  it('keeps the piece open when the server REFUSES the rejection', async () => {
    // The refusal has to land somewhere the operator is still looking. Closing the piece on a
    // refusal would drop them back to the feed with the reason gone.
    reviewResponse = { ok: false, body: { error: 'Compliance gate governs this workspace.' } }
    const { container } = renderFeed()
    const bar = await openPieceAndFindBar(container)
    fireEvent.click(within(bar).getByRole('button', { name: /^reject$/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Wrong angle' })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Wrong angle' }))
    fireEvent.click(screen.getByRole('button', { name: /reject piece/i }))

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Compliance gate governs this workspace.'),
    )
    expect(pieceIsOpen(), 'a refusal dropped the operator back to the feed').toBe(true)
  })
})

describe('rejecting from the FEED LIST, with nothing open', () => {
  it('does not navigate', async () => {
    // `setOpenId(null)` on the accepted path is a `router.push`. With nothing open it pushed the URL
    // the operator is already on: the App Router scrolls to top, refetches the route's RSC payload,
    // and adds a history entry identical to the current one, so Back needs pressing twice. This is
    // the most common reject path, and it is the desktop one.
    const { container } = renderFeed()
    await waitFor(() => expect(screen.getByText('A piece to reject')).toBeInTheDocument())
    routerPush.mockClear()

    const card = screen.getByText('A piece to reject').closest('[class]')!.parentElement!
    fireEvent.click(within(container).getAllByRole('button', { name: /^reject$/i })[0])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Wrong angle' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Wrong angle' }))
    fireEvent.click(screen.getByRole('button', { name: /reject piece/i }))

    await waitFor(() => expect(reviewPosts).toHaveLength(1))
    expect(card).toBeTruthy()
    expect(routerPush, 'a reject with nothing open still navigated').not.toHaveBeenCalled()
  })
})

describe('the sheet is not part of any one branch', () => {
  it('survives the feed going empty underneath it', async () => {
    // A `feedRefreshKey` bump on a status-filtered feed whose last item was decided elsewhere sets
    // `items` to `[]`. The empty-state early return used to sit above the sheet, so the sheet
    // vanished mid-decision with `rejectingId` still set — the same shape as the P0.
    const { container, rerender } = renderFeed()
    await waitFor(() => expect(screen.getByText('A piece to reject')).toBeInTheDocument())
    fireEvent.click(within(container).getAllByRole('button', { name: /^reject$/i })[0])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Wrong angle' })).toBeInTheDocument())

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/content-feed')) {
        return new Response(JSON.stringify({ items: [], nextCursor: null, hasMore: false, regulated: false }), { status: 200 })
      }
      if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
      return new Response(JSON.stringify({}), { status: 200 })
    }))
    rerender(
      <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <ContentFeed statusFilter="approved" formatFilter="all" />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(screen.getByText(/no content yet/i)).toBeInTheDocument())
    expect(
      screen.queryByRole('button', { name: 'Wrong angle' }),
      'the empty feed took the reject sheet with it',
    ).not.toBeNull()
  })
})
