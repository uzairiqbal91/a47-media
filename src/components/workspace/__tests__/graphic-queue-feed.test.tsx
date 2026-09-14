/**
 * ENG-179 U4/U6/U7 in the browser: the caption is VISIBLE, a failed graphic is retryable where the
 * operator is already looking, and the in-flight state comes from the server, scoped to this chat.
 *
 * The caption test asserts the RENDERED surface rather than the stored value on purpose — "the row
 * carries it and the feed ignores it" is a silent half-fix, and it is exactly the failure mode a
 * storage-only assertion would call green.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { ContentDetailPanel } from '../ContentDetailPanel'

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const fakeChannel = {
  on: vi.fn(function (this: unknown) {
    return fakeChannel
  }),
  subscribe: vi.fn(function (this: unknown) {
    return fakeChannel
  }),
}
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: vi.fn(() => fakeChannel),
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) },
  }),
}))

const WS = 'ws-1'
const CONV_A = 'conv-a'
const CONV_B = 'conv-b'

function graphicItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-graphic',
    runId: 'run-graphic',
    title: 'Port fees reshape Gulf shipping',
    summary: 'A summary.',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Infographic',
    formatName: 'Infographic',
    reviewStatus: 'pending_review',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: '2026-07-26T00:00:00Z',
    hasCarousel: false,
    hasAudio: false,
    hasVideo: false,
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    creator: null,
    graphicStatus: 'completed',
    graphicError: null,
    caption: 'Gulf ports just repriced the route. #shipping #gulf',
    ...over,
  }
}

let items: Record<string, unknown>[] = []
let activeRuns: { id: string; status: string; createdAt: string; conversationId: string | null }[] = []
let retryCalls: string[] = []
let retryResponse = { ok: true, body: { requeued: true } as Record<string, unknown> }
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  items = []
  activeRuns = []
  retryCalls = []
  retryResponse = { ok: true, body: { requeued: true } }
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/retry-graphic')) {
      retryCalls.push(url)
      expect(init?.method).toBe('POST')
      return new Response(JSON.stringify(retryResponse.body), { status: retryResponse.ok ? 200 : 500 })
    }
    if (url.includes('/api/content-feed')) {
      return new Response(JSON.stringify({ items, nextCursor: null, hasMore: false, regulated: false }), { status: 200 })
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: activeRuns }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function renderFeed(conversationId?: string | null) {
  const workspace = { id: WS } as never
  return render(
    <WorkspaceProvider workspace={workspace} stats={null} isStaffViewer={false}>
      {conversationId === undefined ? (
        <ContentFeed statusFilter="all" formatFilter="all" />
      ) : (
        <ContentFeed statusFilter="all" formatFilter="all" conversationId={conversationId} />
      )}
    </WorkspaceProvider>,
  )
}

describe('U4 — the caption is visible with the piece', () => {
  it('renders the caption on the feed card', async () => {
    items = [graphicItem()]
    renderFeed()
    expect(await screen.findByText(/Gulf ports just repriced the route/)).toBeTruthy()
  })

  it('renders a caption on a graphic whose picture has NOT arrived yet', async () => {
    items = [graphicItem({ graphicStatus: 'pending' })]
    renderFeed()
    expect(await screen.findByText(/Gulf ports just repriced the route/)).toBeTruthy()
    expect(screen.getByText(/Image queued/)).toBeTruthy()
  })

  it('a legacy graphic with no caption renders without error', async () => {
    items = [graphicItem({ caption: null, graphicStatus: 'completed' })]
    renderFeed()
    expect(await screen.findByText('Port fees reshape Gulf shipping')).toBeTruthy()
    expect(screen.queryByText(/Image queued/)).toBeNull()
    expect(screen.queryByText(/Image failed/)).toBeNull()
  })
})

describe('U4 — the detail panel shows the caption and the render state', () => {
  function detail(over: Record<string, unknown> = {}) {
    return {
      id: 'co-graphic',
      title: 'Port fees reshape Gulf shipping',
      summary: 'A summary.',
      formatName: 'Infographic',
      formatCategory: 'graphic',
      reviewStatus: 'pending_review',
      rejectionReason: null,
      content: 'INFOGRAPHIC_FORMAT',
      carouselCopy: null,
      generatedImageUrls: [],
      heroImage: null,
      audioFile: null,
      videoUrl: null,
      videoStatus: null,
      infographicImage: { image_url: 'https://cdn.example/v1.png', status: 'completed', caption: 'Gulf ports just repriced the route.' },
      ...over,
    }
  }

  function renderDetail(payload: Record<string, unknown>) {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes('/detail')) return new Response(JSON.stringify(payload), { status: 200 })
      throw new Error(`unexpected fetch: ${input}`)
    })
    return render(<ContentDetailPanel workspaceId="ws-1" contentOutputId="co-graphic" onClose={() => {}} />)
  }

  it('renders the caption beside the finished picture', async () => {
    renderDetail(detail())
    expect(await screen.findByText(/Gulf ports just repriced the route/)).toBeTruthy()
  })

  it('a QUEUED graphic shows a placeholder and its caption — not raw INFOGRAPHIC_FORMAT JSON', async () => {
    renderDetail(detail({ infographicImage: { status: 'pending', caption: 'Gulf ports just repriced the route.' } }))
    expect(await screen.findByText(/Image queued/)).toBeTruthy()
    expect(screen.getByText(/Gulf ports just repriced the route/)).toBeTruthy()
    expect(screen.queryByText(/INFOGRAPHIC_FORMAT/)).toBeNull()
  })

  it('a FAILED graphic says why, and keeps the copy', async () => {
    renderDetail(detail({ infographicImage: { status: 'failed', error: 'provider 503', caption: 'Gulf ports just repriced the route.' } }))
    expect(await screen.findByText(/didn’t render/)).toBeTruthy()
    expect(screen.getByText(/provider 503/)).toBeTruthy()
    expect(screen.getByText(/Gulf ports just repriced the route/)).toBeTruthy()
  })

  it('a legacy graphic with no caption renders its image without error', async () => {
    renderDetail(detail({ infographicImage: { image_url: 'https://cdn.example/old.png' } }))
    await waitFor(() => expect(screen.queryByText(/Image queued/)).toBeNull())
    expect(screen.queryByText(/didn’t render/)).toBeNull()
  })
})

describe('U6 — a failed graphic is retryable in the feed', () => {
  it('shows the reason and a retry control', async () => {
    items = [graphicItem({ graphicStatus: 'failed', graphicError: 'provider 503' })]
    renderFeed()
    expect(await screen.findByText(/Image failed — provider 503/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Retry image/ })).toBeTruthy()
  })

  it('AE6 — clicking retry twice sends ONE request', async () => {
    items = [graphicItem({ graphicStatus: 'failed', graphicError: 'provider 503' })]
    renderFeed()
    const button = await screen.findByRole('button', { name: /Retry image/ })

    fireEvent.click(button)
    fireEvent.click(button)

    await waitFor(() => expect(retryCalls.length).toBeGreaterThan(0))
    expect(retryCalls).toHaveLength(1)
    expect(retryCalls[0]).toContain('/api/content-feed/co-graphic/retry-graphic')
  })

  /**
   * Two failed graphics in one feed is ordinary — a provider outage fails every render in its
   * window. With a single shared lock, retrying A disabled B's button and swallowed a click on B
   * with no error, so the operator pressed a live-looking control and nothing happened.
   */
  it('retries two different cards independently', async () => {
    items = [
      graphicItem({ id: 'co-a', runId: 'run-a', graphicStatus: 'failed', graphicError: 'provider 503' }),
      graphicItem({ id: 'co-b', runId: 'run-b', graphicStatus: 'failed', graphicError: 'provider 503' }),
    ]
    renderFeed()
    const buttons = await screen.findAllByRole('button', { name: /Retry image/ })
    expect(buttons).toHaveLength(2)

    fireEvent.click(buttons[0])
    fireEvent.click(buttons[1])

    await waitFor(() => expect(retryCalls).toHaveLength(2))
    expect(retryCalls.some((u) => u.includes('/co-a/'))).toBe(true)
    expect(retryCalls.some((u) => u.includes('/co-b/'))).toBe(true)
  })

  it('flips the card to queued once the retry lands', async () => {
    items = [graphicItem({ graphicStatus: 'failed', graphicError: 'provider 503' })]
    renderFeed()
    fireEvent.click(await screen.findByRole('button', { name: /Retry image/ }))
    expect(await screen.findByText(/Image queued/)).toBeTruthy()
  })
})

describe('U7 — in-flight state comes from the server, scoped to this conversation', () => {
  it('AE7 — a render in flight shows in BOTH surfaces with no stream (a reload)', async () => {
    // `generating` is the state with no row yet, so it is the one a PLACEHOLDER stands in for. A
    // queued graphic is covered by its own card instead — see the duplication test below.
    activeRuns = [{ id: 'run-1', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: CONV_A }]

    const library = renderFeed()
    expect(await screen.findByText(/Creating content…/)).toBeTruthy()
    library.unmount()

    renderFeed(CONV_A)
    expect(await screen.findByText(/Creating content…/)).toBeTruthy()
  })

  /**
   * A skeleton stands in for a piece with NO CARD YET. ENG-179 made the row land before the picture,
   * so a graphic at `awaiting_image` has both — and counting it drew an empty "Creating content…"
   * tile directly above the very card it was standing in for, reading as two pieces in flight when
   * there is one.
   *
   * The in-flight vocabulary is still shared; it is the QUESTION that differs. "Is work happening?"
   * (the automation guard, the poll's own tracking) and "is there nothing to show yet?" (this
   * placeholder) stopped having the same answer, and `RUN_STATUSES_WITHOUT_A_ROW_YET` is that split.
   */
  it('does NOT draw a placeholder above a queued graphic that already has its card', async () => {
    items = [graphicItem({ runId: 'run-1', graphicStatus: 'pending' })]
    activeRuns = [{ id: 'run-1', status: 'awaiting_image', createdAt: '2026-07-26T00:00:00Z', conversationId: null }]

    renderFeed()

    // The card is there, and it says what is happening in its own words.
    expect(await screen.findByText(/Image queued/)).toBeTruthy()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
    await waitFor(() => expect(screen.queryByText(/Creating content…/)).toBeNull())
  })

  it('AE8 — a run in ANOTHER conversation shows in the library and NOT in this chat', async () => {
    activeRuns = [{ id: 'run-1', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: CONV_A }]

    const chatB = renderFeed(CONV_B)
    // Give the poll a chance to land before asserting an absence.
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
    await waitFor(() => expect(screen.queryByText(/Creating content…/)).toBeNull())
    chatB.unmount()

    renderFeed()
    expect(await screen.findByText(/Creating content…/)).toBeTruthy()
  })

  it('counts one placeholder per run that has no card yet', async () => {
    activeRuns = [
      { id: 'r1', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: null },
      { id: 'r2', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: null },
    ]
    renderFeed()
    expect(await screen.findByText(/Creating content… \(1 of 2\)/)).toBeTruthy()
  })

  it('does NOT count a completed, failed or draft run', async () => {
    activeRuns = [
      { id: 'r1', status: 'completed', createdAt: '2026-07-26T00:00:00Z', conversationId: null },
      { id: 'r2', status: 'failed', createdAt: '2026-07-26T00:00:00Z', conversationId: null },
      // `draft` is a storyboard PARKED awaiting a human — the opposite of work in flight.
      { id: 'r3', status: 'draft', createdAt: '2026-07-26T00:00:00Z', conversationId: null },
    ]
    renderFeed()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
    await waitFor(() => expect(screen.queryByText(/Creating content…/)).toBeNull())
  })

  /**
   * The card promises "it will appear here when it is rendered". Nothing was keeping that promise:
   * the queue only ever UPDATEs the row, and the workspace realtime channel subscribes to INSERT
   * only, so a render landing produced no event at all. The poll is now the observer.
   */
  it('refetches the feed when a tracked run leaves the in-flight set', async () => {
    items = [graphicItem({ runId: 'run-1', graphicStatus: 'rendering' })]
    activeRuns = [{ id: 'run-1', status: 'rendering', createdAt: '2026-07-26T00:00:00Z', conversationId: null }]

    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderFeed()
      await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
      const feedFetches = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/content-feed')).length

      // A second poll with the run STILL in flight must not refetch — otherwise the assertion below
      // would pass on any poll at all rather than on the transition.
      await vi.advanceTimersByTimeAsync(16_000)
      const whileInFlight = feedFetches()

      // The render lands: the run is no longer reported in flight.
      activeRuns = []
      await vi.advanceTimersByTimeAsync(16_000)

      await waitFor(() => expect(feedFetches()).toBeGreaterThan(whileInFlight))
    } finally {
      vi.useRealTimers()
    }
  })

  it('does NOT refetch while the run is still in flight', async () => {
    items = [graphicItem({ runId: 'run-1', graphicStatus: 'rendering' })]
    activeRuns = [{ id: 'run-1', status: 'rendering', createdAt: '2026-07-26T00:00:00Z', conversationId: null }]

    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderFeed()
      await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
      const before = fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/content-feed')).length

      // Several more polls, same in-flight run.
      await vi.advanceTimersByTimeAsync(20000)

      const after = fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/content-feed')).length
      expect(after).toBe(before)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a failed poll leaves the last known count rather than clearing the placeholder', async () => {
    activeRuns = [{ id: 'r1', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: null }]
    renderFeed()
    expect(await screen.findByText(/Creating content…/)).toBeTruthy()

    // Every later poll now fails. A blip must not make in-flight work look finished.
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/active-runs')) throw new Error('network')
      return new Response(JSON.stringify({ items, nextCursor: null, hasMore: false, regulated: false }), { status: 200 })
    })

    await new Promise((r) => setTimeout(r, 60))
    expect(screen.queryByText(/Creating content…/)).toBeTruthy()
  })

  it('ENG-625 — idle feed does not keep hitting /active-runs', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderFeed()
      await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/active-runs'))).toBe(true))
      const idleCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/active-runs')).length
      expect(idleCalls()).toBe(1)

      await vi.advanceTimersByTimeAsync(45_000)
      expect(idleCalls()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ENG-625 — ContentFeed and the watcher share one poller (no double fetch)', async () => {
    activeRuns = [{ id: 'run-1', status: 'generating', createdAt: '2026-07-26T00:00:00Z', conversationId: null }]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderFeed()
      await waitFor(() => expect(screen.getByText(/Creating content…/)).toBeTruthy())
      const runCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/active-runs')).length
      expect(runCalls()).toBe(1)

      await vi.advanceTimersByTimeAsync(16_000)
      await waitFor(() => expect(runCalls()).toBe(2))
      expect(runCalls()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
