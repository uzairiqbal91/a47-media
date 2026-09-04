/**
 * ENG-40 (plan 2026-07-22-001, U4) — the live-delivery loop, end to end in jsdom:
 *
 *   realtime INSERT event (content_outputs, this workspace)
 *     → WorkspaceProvider's subscription callback
 *     → (debounced) bumpFeedRefresh()
 *     → ContentFeed refetches page 1 via /api/content-feed
 *     → the colleague's / cron's new item renders — no manual refresh.
 *
 * The RLS arm that lets the browser RECEIVE a colleague's event is proven against real
 * Postgres in __tests__/integration/rls-smoke.test.ts; this test proves that once the event
 * arrives, the client wiring actually surfaces it (and that no client-side filter re-imposes
 * creator scoping). It also pins:
 *   - the subscription CONFIG itself (event/schema/table/filter) — the loop's most fragile
 *     joint; the callback is only captured when the production config matches exactly, so a
 *     wrong filter ships red here, not green-and-dead;
 *   - burst coalescing (a cron cycle's N INSERTs → ONE refetch);
 *   - the stale-response generation guard (a slow initial load must never clobber a newer
 *     live refetch);
 *   - merge-not-replace on bump when pages 2+ are loaded (the tail and its cursor survive);
 *   - channel cleanup on unmount;
 *   - the R4 creator-mark rendering (avatar, initials, fallbacks).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const WS = 'ws-1'

/** The production subscription the tests below are allowed to drive — anything else and the
 *  callback is never captured, so every live-loop test fails instead of passing on a wrong
 *  filter (green-while-red guard). */
const EXPECTED_SUBSCRIPTION = {
  event: 'INSERT',
  schema: 'public',
  table: 'content_outputs',
  filter: `client_workspace_id=eq.${WS}`,
}

// ─── Realtime channel mock — captures the INSERT callback so the test can fire it ────────
let insertCallback: (() => void) | null = null
let capturedOn: { event: string; config: unknown } | null = null
const fakeChannel = {
  on: vi.fn((event: string, config: unknown, cb: () => void) => {
    capturedOn = { event, config }
    if (event === 'postgres_changes' && JSON.stringify(config) === JSON.stringify(EXPECTED_SUBSCRIPTION)) {
      insertCallback = cb
    }
    return fakeChannel
  }),
  subscribe: vi.fn(function (this: unknown) {
    return fakeChannel
  }),
}
const fakeSupabase = {
  channel: vi.fn(() => fakeChannel),
  removeChannel: vi.fn(),
  realtime: { setAuth: vi.fn() },
  auth: {
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  },
}
vi.mock('@/lib/supabase/client', () => ({ createClient: () => fakeSupabase }))

function feedItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-x',
    runId: 'run-x',
    title: 'My earlier piece',
    summary: 'Something I made',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Social Post',
    formatName: 'Social Post',
    reviewStatus: 'pending_review',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: '2026-07-22T00:00:00Z',
    hasCarousel: false,
    hasAudio: false,
    hasVideo: false,
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    creator: { id: 'staff-b', name: 'Bob B', avatarUrl: null },
    ...over,
  }
}

type FeedPage = { items: Array<ReturnType<typeof feedItem>>; nextCursor: string | null; hasMore: boolean }
function page(items: FeedPage['items'], nextCursor: string | null = null, hasMore = false): FeedPage {
  return { items, nextCursor, hasMore }
}

/** Queue of feed responses; each content-feed fetch shifts one. */
let feedPages: FeedPage[] = []
let fetchMock: ReturnType<typeof vi.fn>

function feedResponse(p: FeedPage) {
  return new Response(JSON.stringify({ items: p.items, nextCursor: p.nextCursor, hasMore: p.hasMore, regulated: false }), {
    status: 200,
  })
}

const contentFeedCalls = () =>
  fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/content-feed'))

beforeEach(() => {
  vi.clearAllMocks()
  insertCallback = null
  capturedOn = null
  feedPages = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed')) {
      return feedResponse(feedPages.shift() ?? page([]))
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderFeed() {
  const workspace = { id: WS } as never
  return render(
    <WorkspaceProvider workspace={workspace} stats={null} isStaffViewer={false}>
      <ContentFeed statusFilter="all" formatFilter="all" />
    </WorkspaceProvider>,
  )
}

function installIntersectingObserver() {
  let callback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null
  class FakeIO {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { callback = cb }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeIO)
  return () => callback!([{ isIntersecting: true }])
}

describe('live feed wiring (U4)', () => {
  it('subscribes to content_outputs INSERTs for THIS workspace — the loop’s fragile joint', async () => {
    feedPages = [page([feedItem()])]
    renderFeed()
    expect(await screen.findByText('My earlier piece')).toBeInTheDocument()
    expect(capturedOn?.event).toBe('postgres_changes')
    expect(capturedOn?.config).toEqual(EXPECTED_SUBSCRIPTION)
    expect(insertCallback).not.toBeNull() // config matched, so tests may drive the callback
  })

  it('removes the realtime channel on unmount', () => {
    feedPages = [page([])]
    const { unmount } = renderFeed()
    unmount()
    expect(fakeSupabase.removeChannel).toHaveBeenCalledWith(fakeChannel)
  })

  it('a colleague INSERT event refetches the feed and the new item renders live (R3)', async () => {
    const colleagueItem = feedItem({
      id: 'co-y',
      title: 'Colleague live piece',
      creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
    })
    feedPages = [page([feedItem()]), page([colleagueItem, feedItem()])]
    renderFeed()

    // Initial page: only my own earlier piece.
    expect(await screen.findByText('My earlier piece')).toBeInTheDocument()
    expect(screen.queryByText('Colleague live piece')).not.toBeInTheDocument()
    expect(contentFeedCalls()).toHaveLength(1)

    // The realtime INSERT event arrives (post-RLS-arm, a colleague's row IS delivered).
    expect(insertCallback).not.toBeNull()
    act(() => insertCallback!())

    // The feed refetched page 1 — workspace-scoped, no creator scoping re-imposed client-side.
    expect(await screen.findByText('Colleague live piece')).toBeInTheDocument()
    expect(contentFeedCalls()).toHaveLength(2)
    expect(String(contentFeedCalls()[0][0])).toContain(`workspace_id=${WS}`)
  })

  it('coalesces a burst of INSERT events into ONE refetch (trailing-edge debounce)', async () => {
    feedPages = [page([feedItem()]), page([feedItem({ id: 'co-new', title: 'Burst piece' })])]
    renderFeed()
    expect(await screen.findByText('My earlier piece')).toBeInTheDocument()
    expect(contentFeedCalls()).toHaveLength(1)

    // A cron cycle landing 10 outputs at once must not burst 10 full page-1 refetches.
    act(() => {
      for (let i = 0; i < 10; i++) insertCallback!()
    })

    await waitFor(() => expect(contentFeedCalls()).toHaveLength(2), { timeout: 2000 })
    // Grace window: the same burst must not schedule any further refetch.
    await new Promise((r) => setTimeout(r, 600))
    expect(contentFeedCalls()).toHaveLength(2)
  })

  it('a stale initial-load response never clobbers a newer live refetch (generation guard)', async () => {
    let resolveInitial!: (v: Response) => void
    let resolveLive!: (v: Response) => void
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/content-feed')) {
        // calls already include this one — the first feed fetch is the initial load.
        return contentFeedCalls().length === 1
          ? new Promise<Response>((r) => { resolveInitial = r })
          : new Promise<Response>((r) => { resolveLive = r })
      }
      if (url.includes('/active-runs')) {
        return Promise.resolve(new Response(JSON.stringify({ runs: [] }), { status: 200 }))
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    renderFeed()

    // The live bump fires while the initial load is still in flight.
    act(() => insertCallback!())
    await waitFor(() => expect(contentFeedCalls()).toHaveLength(2), { timeout: 2000 })

    // The live refetch resolves FIRST…
    await act(async () => {
      resolveLive(feedResponse(page([feedItem({ id: 'co-live', title: 'Live piece' })])))
    })
    // …then the stale initial load resolves with the OLD item — it must be discarded.
    await act(async () => {
      resolveInitial(feedResponse(page([feedItem({ id: 'co-old', title: 'Stale initial' })])))
    })

    expect(await screen.findByText('Live piece')).toBeInTheDocument()
    expect(screen.queryByText('Stale initial')).not.toBeInTheDocument()
  })

  it('a FAILED live refetch relinquishes its claim — the in-flight initial load still lands', async () => {
    let resolveInitial!: (v: Response) => void
    let rejectLive!: (e: Error) => void
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/content-feed')) {
        return contentFeedCalls().length === 1
          ? new Promise<Response>((r) => { resolveInitial = r })
          : new Promise<Response>((_r, reject) => { rejectLive = reject })
      }
      if (url.includes('/active-runs')) {
        return Promise.resolve(new Response(JSON.stringify({ runs: [] }), { status: 200 }))
      }
      throw new Error(`unexpected fetch: ${url}`)
    })
    renderFeed()

    // The live bump fires while the initial load is still in flight — and its fetch FAILS.
    act(() => insertCallback!())
    await waitFor(() => expect(contentFeedCalls()).toHaveLength(2), { timeout: 2000 })
    await act(async () => {
      rejectLive(new Error('network down'))
    })

    // The initial load's GOOD response must still apply (not be discarded into an empty feed).
    await act(async () => {
      resolveInitial(feedResponse(page([feedItem()])) )
    })
    expect(await screen.findByText('My earlier piece')).toBeInTheDocument()
  })

  it('a live bump keeps already-loaded pages 2+ and the tail’s cursor (merge, not collapse)', async () => {
    const p1 = feedItem({ id: 'p1', title: 'Page one' })
    const p2 = feedItem({ id: 'p2', title: 'Page two' })
    const p3 = feedItem({ id: 'p3', title: 'Page three' })
    const live = feedItem({ id: 'co-live', title: 'Live arrival' })
    feedPages = [
      page([p1], 'cursor-2', true), // initial: page 1, more available
      page([p2], 'cursor-3', true), // loadMore: page 2, still more
      page([live, p1], 'cursor-2', true), // the bump's fresh page 1 — its cursor must NOT be adopted
      page([p3], null, false), // the post-bump loadMore MUST continue from cursor-3
    ]

    const intersect = installIntersectingObserver()

    renderFeed()
    expect(await screen.findByText('Page one')).toBeInTheDocument()

    await act(async () => { intersect() })
    expect(await screen.findByText('Page two')).toBeInTheDocument()

    // A colleague's INSERT lands while the viewer is two pages deep.
    act(() => insertCallback!())
    expect(await screen.findByText('Live arrival')).toBeInTheDocument()

    // The tail survived: page 2 is still there (no collapse), page 1 refreshed alongside.
    expect(screen.getByText('Page two')).toBeInTheDocument()
    expect(screen.getByText('Page one')).toBeInTheDocument()

    // Pagination continues from the TAIL's cursor (cursor-3), not the fresh page-1 cursor.
    await act(async () => { intersect() })
    await waitFor(() => expect(contentFeedCalls()).toHaveLength(4), { timeout: 2000 })
    expect(String(contentFeedCalls()[3][0])).toContain('cursor=cursor-3')
    expect(await screen.findByText('Page three')).toBeInTheDocument()
  })

  it('does not request the same next page twice when the scroll observer fires in one tick', async () => {
    const p1 = feedItem({ id: 'p1', title: 'Page one' })
    const p2 = feedItem({ id: 'p2', title: 'Page two' })
    feedPages = [page([p1], 'cursor-2', true), page([p2])]

    const intersect = installIntersectingObserver()

    renderFeed()
    expect(await screen.findByText('Page one')).toBeInTheDocument()

    await act(async () => {
      intersect()
      intersect()
    })

    expect(await screen.findByText('Page two')).toBeInTheDocument()
    expect(contentFeedCalls()).toHaveLength(2)
  })

  it('renders one card when adjacent pages contain the same item id', async () => {
    const boundary = feedItem({ id: 'boundary', title: 'Boundary piece' })
    const p2 = feedItem({ id: 'p2', title: 'Page two' })
    feedPages = [page([boundary], 'cursor-2', true), page([boundary, p2])]

    const intersect = installIntersectingObserver()

    renderFeed()
    expect(await screen.findByText('Boundary piece')).toBeInTheDocument()

    await act(async () => { intersect() })

    expect(await screen.findByText('Page two')).toBeInTheDocument()
    expect(screen.getAllByText('Boundary piece')).toHaveLength(1)
  })

  it('renders the creator mark with initials fallback when no avatar (R4)', async () => {
    feedPages = [
      page([
        feedItem({
          id: 'co-y',
          title: 'Colleague live piece',
          creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
        }),
      ]),
    ]
    renderFeed()

    expect(await screen.findByText('Alice A')).toBeInTheDocument()
    expect(screen.getByText('AA')).toBeInTheDocument() // initials fallback
  })

  it('renders the creator avatar when one exists (R4)', async () => {
    feedPages = [
      page([
        feedItem({
          id: 'co-y',
          title: 'Avatar piece',
          creator: { id: 'staff-a', name: 'Alice A', avatarUrl: 'https://cdn.example/alice.png' },
        }),
      ]),
    ]
    const { container } = renderFeed()

    expect(await screen.findByText('Avatar piece')).toBeInTheDocument()
    const img = container.querySelector('img[src="https://cdn.example/alice.png"]')
    expect(img).not.toBeNull()
  })

  it('renders single-letter initials for a single-word creator name', async () => {
    feedPages = [
      page([
        feedItem({
          id: 'co-y',
          title: 'Single name piece',
          creator: { id: 'staff-a', name: 'Madonna', avatarUrl: null },
        }),
      ]),
    ]
    renderFeed()

    expect(await screen.findByText('Madonna')).toBeInTheDocument()
    expect(screen.getByText('M')).toBeInTheDocument()
  })

  it("renders the '?' fallback for an empty creator name", async () => {
    feedPages = [
      page([
        feedItem({
          id: 'co-y',
          title: 'Empty name piece',
          creator: { id: 'staff-a', name: '', avatarUrl: null },
        }),
      ]),
    ]
    renderFeed()

    expect(await screen.findByText('Empty name piece')).toBeInTheDocument()
    expect(screen.getByText('?')).toBeInTheDocument()
  })

  it('a cron/background INSERT (no chat stream) surfaces the same way (R3)', async () => {
    const cronItem = feedItem({
      id: 'co-cron',
      title: 'Morning automation draft',
      fromAutomation: true,
      creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
    })
    feedPages = [page([]), page([cronItem])]
    renderFeed()

    // Empty feed first (no content yet).
    expect(await screen.findByText('No content yet')).toBeInTheDocument()

    // Cron's INSERT event — no SSE stream, no watcher adoption involved.
    act(() => insertCallback!())

    expect(await screen.findByText('Morning automation draft')).toBeInTheDocument()
    expect(screen.getByText('Automation')).toBeInTheDocument()
  })
})
