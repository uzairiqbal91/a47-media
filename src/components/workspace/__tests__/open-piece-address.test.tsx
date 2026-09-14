/**
 * ENG-439 U17 (R24a) — an open piece has its own address.
 *
 * The deep link must survive mount. ContentFeed clears the open piece when the conversation
 * changes, and that effect fires at mount; against URL state that is not a no-op.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { routerMockState, routerPush } from './fixtures/router-mock'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { OPEN_PIECE_PARAM, openPieceHref, workspaceLibraryPieceHref } from '../open-piece-param'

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

function feedItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-1', runId: 'run-1', title: 'A piece to open', summary: 's',
    imageUrl: null, thumbnailUrl: null, format: 'Social Post', formatName: 'Social Post',
    reviewStatus: 'pending_review', reviewedBy: null, reviewedAt: null, rejectionReason: null,
    createdAt: '2026-08-29T00:00:00Z', hasCarousel: false, hasAudio: false, hasVideo: false,
    hasImages: false, heroImage: null, versionNumber: 1, creator: null, ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  routerMockState.reset('/w/ws-1/library')
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed/') && url.includes('/detail')) {
      return new Response(JSON.stringify({
        id: 'co-1', title: 'A piece to open', summary: '', formatName: 'Text', formatCategory: 'text',
        reviewStatus: 'pending_review', rejectionReason: null,
        content: { body: 'One.\n\nTwo.\n\nThree.\n\nFour.\n\nFive.' },
        carouselCopy: null, carouselQa: null, generatedImageUrls: [], renderVariants: [],
        infographicImage: null, audioFile: null, videoUrl: null, videoStatus: null,
        createdAt: '2026-08-29T00:00:00Z', guidelineVerdict: null,
      }), { status: 200 })
    }
    if (url.includes('/api/content-feed')) {
      return new Response(JSON.stringify({ items: [feedItem()], nextCursor: null, hasMore: false, regulated: false }), { status: 200 })
    }
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => vi.unstubAllGlobals())

function renderFeed(conversationId?: string) {
  return render(
    <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
      <ContentFeed statusFilter="all" formatFilter="all" conversationId={conversationId} />
    </WorkspaceProvider>,
  )
}

describe('opening and closing writes the address (R24a)', () => {
  it('names the piece in the URL when it opens', async () => {
    renderFeed()
    await waitFor(() => expect(screen.getByText('A piece to open')).toBeInTheDocument())

    fireEvent.click(screen.getByText('A piece to open'))

    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBe('co-1'))
    expect(routerPush).toHaveBeenCalledWith('/w/ws-1/library?piece=co-1')
  })

  it('takes it back out when the piece closes', async () => {
    routerMockState.reset('/w/ws-1/library')
    renderFeed()
    await waitFor(() => expect(screen.getByText('A piece to open')).toBeInTheDocument())
    fireEvent.click(screen.getByText('A piece to open'))
    await waitFor(() => expect(screen.getByRole('button', { name: /back to feed/i })).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /back to feed/i }))

    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBeNull())
  })
})

describe('a link straight to a piece (R24a)', () => {
  it('opens it, and is NOT cleared by the mount-run reset', async () => {
    routerMockState.reset('/w/ws-1/library')
    window.history.replaceState({}, '', '/w/ws-1/library?piece=co-1')
    const push = routerPush.getMockImplementation()!
    push('/w/ws-1/library?piece=co-1')
    routerPush.mockClear()

    renderFeed()

    await waitFor(() => expect(screen.getByRole('button', { name: /back to feed/i })).toBeInTheDocument())
    expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBe('co-1')
  })
})

describe('changing conversation still closes the open piece (ENG-121)', () => {
  it('clears it on a real change, not on the first render', async () => {
    const { rerender } = renderFeed('conv-a')
    await waitFor(() => expect(screen.getByText('A piece to open')).toBeInTheDocument())
    fireEvent.click(screen.getByText('A piece to open'))
    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBe('co-1'))

    rerender(
      <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <ContentFeed statusFilter="all" formatFilter="all" conversationId="conv-b" />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBeNull())
  })

  it('clears it when the pinned chat is cleared (New Chat on Chat+Feed)', async () => {
    const { rerender } = render(
      <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <ContentFeed statusFilter="all" formatFilter="all" pinConversationId="conv-a" />
      </WorkspaceProvider>,
    )
    await waitFor(() => expect(screen.getByText('A piece to open')).toBeInTheDocument())
    fireEvent.click(screen.getByText('A piece to open'))
    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBe('co-1'))

    rerender(
      <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <ContentFeed statusFilter="all" formatFilter="all" pinConversationId={null} />
      </WorkspaceProvider>,
    )

    await waitFor(() => expect(routerMockState.params.get(OPEN_PIECE_PARAM)).toBeNull())
  })
})

describe('the address helper', () => {
  it('builds a link to this piece on the surface being viewed', () => {
    expect(openPieceHref('/w/ws-1/library', 'co-9')).toBe('/w/ws-1/library?piece=co-9')
  })

  it('escapes an id rather than pasting it raw into a query string', () => {
    expect(openPieceHref('/w/ws-1', 'a b&c')).toBe('/w/ws-1?piece=a%20b%26c')
  })

  it('sends a made Today pick to Library, not the phone chat route', () => {
    expect(workspaceLibraryPieceHref('ws-1', 'co-9')).toBe('/w/ws-1/library?piece=co-9')
  })
})
