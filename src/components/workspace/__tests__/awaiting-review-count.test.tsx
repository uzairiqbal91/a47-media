/**
 * ENG-439 U4 (R3, R4) — keeping the phone pill's awaiting-review count honest.
 *
 * The count is the SERVER's number, re-read rather than adjusted locally (KTD3). So every test here
 * asserts one thing: that `router.refresh()` fires when it should and stays quiet when it should
 * not. A local decrement would have to be reconciled against every later server value, and the
 * reconciliation is wrong in exactly the case that matters — a new piece landing in the window
 * between a decision and the server reflecting it leaves the two numbers equal and the delta still
 * applied, so the badge under-counts and never self-corrects.
 *
 * Three refresh sources, and the reason each exists:
 *   - `feedRefreshKey` covers ARRIVALS. Its three producers (chat SSE turn end, the debounced
 *     realtime INSERT, useInFlightRunWatcher) all mean work arrived; none observes a decision,
 *     because the realtime subscription is INSERT-only by design and a review is an UPDATE.
 *   - `ContentFeed.applyReviewResult` covers the VIEWER'S OWN decisions.
 *   - the interval covers decisions taken ELSEWHERE — another tab, a colleague, desktop. It is the
 *     mechanism for those, not a backstop.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { WorkspaceProvider, useWorkspace } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const WS = 'ws-1'
const SUBSCRIPTION = {
  event: 'INSERT',
  schema: 'public',
  table: 'content_output_feed_signals',
  filter: `client_workspace_id=eq.${WS}`,
}

let insertCallback: (() => void) | null = null
const fakeChannel = {
  on: vi.fn((event: string, config: unknown, cb: () => void) => {
    if (event === 'postgres_changes' && JSON.stringify(config) === JSON.stringify(SUBSCRIPTION)) {
      insertCallback = cb
    }
    return fakeChannel
  }),
  subscribe: vi.fn(function (this: unknown) {
    return fakeChannel
  }),
}
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: () => fakeChannel,
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
  }),
}))

const workspace = { id: WS, name: 'Test client' } as never

function pendingItem() {
  return {
    id: 'co-1', runId: 'run-1', title: 'A piece awaiting review', summary: 's',
    imageUrl: null, thumbnailUrl: null, format: 'Social Post', formatName: 'Social Post',
    reviewStatus: 'pending_review', reviewedBy: null, reviewedAt: null, rejectionReason: null,
    createdAt: '2026-08-29T00:00:00Z', hasCarousel: false, hasAudio: false, hasVideo: false,
    hasImages: false, heroImage: null, versionNumber: 1, creator: null,
  }
}

let reviewStatus = 200
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  insertCallback = null
  reviewStatus = 200
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/review')) {
      return new Response(
        JSON.stringify(reviewStatus === 200 ? { review_status: 'approved' } : { error: 'nope' }),
        { status: reviewStatus },
      )
    }
    if (url.includes('/api/content-feed')) {
      return new Response(
        JSON.stringify({ items: [pendingItem()], nextCursor: null, hasMore: false, regulated: false }),
        { status: 200 },
      )
    }
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function renderWorkspace(stats: { pending_review_count: number } | null) {
  return render(
    <WorkspaceProvider workspace={workspace} stats={stats as never} isStaffViewer={false}>
      <ContentFeed statusFilter="all" formatFilter="all" />
    </WorkspaceProvider>,
  )
}

describe('the viewer’s own decision (R4)', () => {
  it('re-reads the server count after a successful approve', async () => {
    renderWorkspace({ pending_review_count: 3 })
    const approve = await screen.findByRole('button', { name: /approve/i })

    refresh.mockClear()
    await act(async () => {
      approve.click()
    })

    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('does NOT re-read when the review is refused', async () => {
    // A 403 from the regulated gate, or a 422 from carousel QA, leaves the piece pending. Refreshing
    // would be harmless but wrong-headed: it would claim the count moved when nothing did.
    reviewStatus = 403
    renderWorkspace({ pending_review_count: 3 })
    const approve = await screen.findByRole('button', { name: /approve/i })

    refresh.mockClear()
    await act(async () => {
      approve.click()
    })

    await new Promise((r) => setTimeout(r, 20))
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('work arriving (R4)', () => {
  it('re-reads the count when a realtime INSERT bumps the feed', async () => {
    renderWorkspace({ pending_review_count: 0 })
    await screen.findByRole('button', { name: /approve/i })
    expect(insertCallback).toBeTypeOf('function')

    refresh.mockClear()
    await act(async () => {
      insertCallback!()
      // The provider coalesces a burst into one bump on a 400ms trailing edge.
      await new Promise((r) => setTimeout(r, 500))
    })

    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })
})

describe('a decision taken somewhere else (R4)', () => {
  it('re-reads on the interval while the tab is visible', async () => {
    vi.useFakeTimers()
    renderWorkspace({ pending_review_count: 3 })

    refresh.mockClear()
    await act(async () => {
      // 60s to fire the interval, then past the 400ms coalescing window the refresh now rides.
      vi.advanceTimersByTime(60_000)
      vi.advanceTimersByTime(500)
    })
    expect(refresh).toHaveBeenCalled()
  })

  it('stops polling while the tab is hidden, and re-reads once on return', async () => {
    // The release's own success walk is "send an instruction, put the phone down, come back".
    // Polling a backgrounded tab spends battery keeping a number nobody is looking at correct.
    vi.useFakeTimers()
    renderWorkspace({ pending_review_count: 3 })

    refresh.mockClear()
    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(180_000)
      vi.advanceTimersByTime(500)
    })
    expect(refresh, 'polled while hidden').not.toHaveBeenCalled()

    await act(async () => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      vi.advanceTimersByTime(500)
    })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('stops polling once the workspace unmounts', async () => {
    vi.useFakeTimers()
    const { unmount } = renderWorkspace({ pending_review_count: 3 })

    refresh.mockClear()
    unmount()
    await act(async () => {
      vi.advanceTimersByTime(180_000)
      vi.advanceTimersByTime(500)
    })
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('a workspace with no stats row', () => {
  it('reads as zero rather than throwing or rendering a blank badge', async () => {
    // A client with no content has no `workspace_content_stats` row at all — the normal state for a
    // brand-new workspace, not an error.
    renderWorkspace(null)
    await screen.findByRole('button', { name: /approve/i })
    expect(screen.queryByText('NaN')).toBeNull()
  })
})

describe('a burst does not become a burst of server loads', () => {
  it('coalesces several REVIEW decisions into one refresh', async () => {
    // The trigger matters. A first version fired three realtime INSERTs — which the provider
    // ALREADY coalesced on its own 400ms window — so removing this debounce changed nothing and
    // the test passed either way. The undebounced path was the review decision: clearing a backlog
    // fired the whole workspace layout (an auth call plus seven Supabase reads) once per decision.
    vi.useFakeTimers()

    let refreshStats: () => void = () => {}
    function Probe() {
      const { refreshWorkspaceStats } = useWorkspace()
      refreshStats = refreshWorkspaceStats
      return null
    }
    render(
      <WorkspaceProvider workspace={workspace} stats={{ pending_review_count: 5 } as never} isStaffViewer={false}>
        <Probe />
      </WorkspaceProvider>,
    )
    refresh.mockClear()

    await act(async () => {
      refreshStats()
      refreshStats()
      refreshStats()
      vi.advanceTimersByTime(2_000)
    })

    expect(refresh.mock.calls.length, 'each decision fired its own layout load').toBe(1)
  })
})
