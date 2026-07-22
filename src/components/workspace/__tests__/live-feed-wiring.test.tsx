/**
 * ENG-40 (plan 2026-07-22-001, U4) — the live-delivery loop, end to end in jsdom:
 *
 *   realtime INSERT event (content_outputs, this workspace)
 *     → WorkspaceProvider's subscription callback
 *     → bumpFeedRefresh()
 *     → ContentFeed refetches page 1 via /api/content-feed
 *     → the colleague's / cron's new item renders — no manual refresh.
 *
 * The RLS arm that lets the browser RECEIVE a colleague's event is proven against real
 * Postgres in __tests__/integration/rls-smoke.test.ts; this test proves that once the event
 * arrives, the client wiring actually surfaces it (and that no client-side filter re-imposes
 * creator scoping). It also pins the R4 rendering of the creator mark.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

// ─── Realtime channel mock — captures the INSERT callback so the test can fire it ────────
let insertCallback: (() => void) | null = null
const fakeChannel = {
  on: vi.fn((_event: string, _config: unknown, cb: () => void) => {
    insertCallback = cb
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

const WS = 'ws-1'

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
    confidenceScore: null,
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

/** Queue of page-1 responses; each content-feed fetch shifts one. */
let feedPages: Array<Array<ReturnType<typeof feedItem>>> = []
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  insertCallback = null
  feedPages = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed')) {
      const items = feedPages.shift() ?? []
      return new Response(JSON.stringify({ items, nextCursor: null, hasMore: false, regulated: false }), {
        status: 200,
      })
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
    <WorkspaceProvider workspace={workspace} stats={null}>
      <ContentFeed statusFilter="all" formatFilter="all" />
    </WorkspaceProvider>,
  )
}

describe('live feed wiring (U4)', () => {
  it('a colleague INSERT event refetches the feed and the new item renders live (R3)', async () => {
    const colleagueItem = feedItem({
      id: 'co-y',
      title: 'Colleague live piece',
      creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
    })
    feedPages = [[feedItem()], [colleagueItem, feedItem()]]
    renderFeed()

    // Initial page: only my own earlier piece.
    expect(await screen.findByText('My earlier piece')).toBeInTheDocument()
    expect(screen.queryByText('Colleague live piece')).not.toBeInTheDocument()
    const contentFeedCalls = () =>
      fetchMock.mock.calls.filter(([u]) => String(u).includes('/api/content-feed'))
    expect(contentFeedCalls()).toHaveLength(1)

    // The realtime INSERT event arrives (post-RLS-arm, a colleague's row IS delivered).
    expect(insertCallback).not.toBeNull()
    act(() => insertCallback!())

    // The feed refetched page 1 — workspace-scoped, no creator scoping re-imposed client-side.
    expect(await screen.findByText('Colleague live piece')).toBeInTheDocument()
    expect(contentFeedCalls()).toHaveLength(2)
    expect(String(contentFeedCalls()[0][0])).toContain(`workspace_id=${WS}`)
  })

  it('renders the creator mark with initials fallback when no avatar (R4)', async () => {
    feedPages = [
      [
        feedItem({
          id: 'co-y',
          title: 'Colleague live piece',
          creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
        }),
      ],
    ]
    renderFeed()

    expect(await screen.findByText('Alice A')).toBeInTheDocument()
    expect(screen.getByText('AA')).toBeInTheDocument() // initials fallback
  })

  it('a cron/background INSERT (no chat stream) surfaces the same way (R3)', async () => {
    const cronItem = feedItem({
      id: 'co-cron',
      title: 'Morning automation draft',
      fromAutomation: true,
      creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
    })
    feedPages = [[], [cronItem]]
    renderFeed()

    // Empty feed first (no content yet).
    expect(await screen.findByText('No content yet')).toBeInTheDocument()

    // Cron's INSERT event — no SSE stream, no watcher adoption involved.
    act(() => insertCallback!())

    expect(await screen.findByText('Morning automation draft')).toBeInTheDocument()
    expect(screen.getByText('Automation')).toBeInTheDocument()
  })
})
