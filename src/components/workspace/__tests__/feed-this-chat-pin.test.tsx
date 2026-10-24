/**
 * ENG-497 — REORDER AND LABEL, NEVER FILTER. Filtering is the original bug: the panel promised
 * workspace scope, showed one session, and switching chats read as content disappearing. Every
 * test here asserts the other chats' pieces are still on screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const fakeChannel = {
  on: vi.fn(function (this: unknown) { return fakeChannel }),
  subscribe: vi.fn(function (this: unknown) { return fakeChannel }),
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
const OPEN_CHAT = 'conv-open'

function feedItem(over: Record<string, unknown>) {
  return {
    id: 'co-x',
    runId: 'run-x',
    title: 'Untitled',
    summary: '',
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
    creator: null,
    ...over,
  }
}

/**
 * Newest first, as the server sends it. The open chat's piece is the oldest, so date order would
 * bury it — reordering is the point of the pin.
 */
const PAGE = [
  feedItem({ id: 'co-newest', title: 'Made by another chat', conversationId: 'conv-other', createdAt: '2026-07-24T00:00:00Z' }),
  feedItem({ id: 'co-middle', title: 'Made by an automation', conversationId: null, createdAt: '2026-07-23T00:00:00Z' }),
  feedItem({ id: 'co-mine', title: 'Made by the open chat', conversationId: OPEN_CHAT, createdAt: '2026-07-22T00:00:00Z' }),
]

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed')) {
      return new Response(
        JSON.stringify({ items: PAGE, nextCursor: null, hasMore: false, regulated: false }),
        { status: 200 },
      )
    }
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => vi.unstubAllGlobals())

function renderFeed(pinConversationId?: string, viewMode: 'list' | 'grid' = 'list') {
  return render(
    <WorkspaceProvider workspace={{ id: WS } as never} stats={null} isStaffViewer={false}>
      <ContentFeed
        statusFilter="all"
        formatFilter="all"
        pinConversationId={pinConversationId}
        viewMode={viewMode}
      />
    </WorkspaceProvider>,
  )
}

const renderedOrder = () =>
  screen.getAllByText(/^Made by /).map((node) => node.textContent)

describe('ENG-497 — marking the open chat’s pieces in a workspace-wide feed', () => {
  it('lifts the open chat’s piece to the top even though it is the oldest', async () => {
    renderFeed(OPEN_CHAT)
    await waitFor(() => expect(screen.getByText('Made by the open chat')).toBeInTheDocument())

    expect(renderedOrder()).toEqual([
      'Made by the open chat',
      'Made by another chat',
      'Made by an automation',
    ])
  })

  it('badges only the open chat’s piece, and leaves every other chat’s piece on screen', async () => {
    renderFeed(OPEN_CHAT)
    await waitFor(() => expect(screen.getByText('Made by the open chat')).toBeInTheDocument())

    // The section heading also says "From this chat"; the badge is the span on the card.
    // An item with no conversation must not match a null pin.
    expect(screen.getAllByText('From this chat').filter((el) => el.tagName === 'SPAN')).toHaveLength(1)
    // Never filter: other chats' pieces stay on screen.
    expect(screen.getByText('Made by another chat')).toBeInTheDocument()
    expect(screen.getByText('Made by an automation')).toBeInTheDocument()
  })

  it('carries the badge in the grid card too, which is a second piece of markup', async () => {
    // The card renders twice in this file — a row and a grid tile — and the two have drifted before.
    renderFeed(OPEN_CHAT, 'grid')
    await waitFor(() => expect(screen.getByText('Made by the open chat')).toBeInTheDocument())

    expect(screen.getAllByText('From this chat').filter((el) => el.tagName === 'SPAN')).toHaveLength(1)
    expect(renderedOrder()[0]).toBe('Made by the open chat')
  })

  it('says nothing about chats on the Content Library, which has no chat to compare against', async () => {
    renderFeed(undefined)
    await waitFor(() => expect(screen.getByText('Made by the open chat')).toBeInTheDocument())

    expect(screen.queryByText('From this chat')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /from this chat/i })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: /from other chats and automations/i }),
    ).not.toBeInTheDocument()
    // Untouched server order — the library sorts by date, and nothing here should change that.
    expect(renderedOrder()).toEqual([
      'Made by another chat',
      'Made by an automation',
      'Made by the open chat',
    ])
  })

  it('lists each version from this chat as its own card, newest first', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/content-feed')) {
        return new Response(JSON.stringify({
          items: [feedItem({
            id: 'co-mine',
            title: 'Turning posts into a strategy',
            conversationId: OPEN_CHAT,
            thumbnailUrl: 'https://img/current.png',
            contentLog: [
              { version: 1, variantId: 'old', imageUrls: ['https://img/v1.png'] },
              { version: 2, variantId: 'new', changed: 'Redid slide 1.', imageUrls: ['https://img/v2.png'] },
            ],
          })],
          nextCursor: null,
          hasMore: false,
          regulated: false,
        }), { status: 200 })
      }
      if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
      throw new Error(`unexpected fetch: ${url}`)
    }))

    renderFeed(OPEN_CHAT)
    await waitFor(() => expect(screen.getAllByText('Turning posts into a strategy')).toHaveLength(2))

    expect(screen.getByRole('heading', { name: /from this chat/i })).toHaveTextContent('2')
    const thumbs = document.querySelectorAll('img')
    expect(thumbs[0]).toHaveAttribute('src', 'https://img/v2.png')
    expect(thumbs[1]).toHaveAttribute('src', 'https://img/v1.png')
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
    expect(screen.getByText('v2')).toBeInTheDocument()
    expect(screen.getByText('v1')).toBeInTheDocument()
  })

  it('keeps each version’s own reject note on its card', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/content-feed')) {
        return new Response(JSON.stringify({
          items: [feedItem({
            id: 'co-mine',
            title: 'Turning posts into a strategy',
            conversationId: OPEN_CHAT,
            thumbnailUrl: 'https://img/current.png',
            reviewStatus: 'rejected',
            rejectionReason: 'The photo on slide 2 is wrong.',
            reviewedAt: '2026-10-19T07:09:00.000Z',
            contentLog: [
              {
                version: 1,
                variantId: 'old',
                generatedAt: '2026-10-13T06:15:00.000Z',
                imageUrls: ['https://img/v1.png'],
                rejection: { issue: null, feedback: 'The photo on slide 1 is wrong.' },
              },
              {
                version: 2,
                variantId: 'new',
                generatedAt: '2026-10-19T06:54:00.000Z',
                changed: 'Redid slide 1.',
                imageUrls: ['https://img/v2.png'],
                rejection: { issue: null, feedback: 'The photo on slide 2 is wrong.' },
              },
            ],
          })],
          nextCursor: null,
          hasMore: false,
          regulated: false,
        }), { status: 200 })
      }
      if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
      throw new Error(`unexpected fetch: ${url}`)
    }))

    renderFeed(OPEN_CHAT)
    await waitFor(() => expect(screen.getAllByText('Turning posts into a strategy')).toHaveLength(2))
    expect(screen.getByText('Rejected — The photo on slide 1 is wrong.')).toBeInTheDocument()
    expect(screen.getByText('Rejected — The photo on slide 2 is wrong.')).toBeInTheDocument()
    const stamps = screen.getAllByText(/^Rejected \d/).map((node) => node.textContent)
    expect(new Set(stamps).size).toBe(stamps.length)
  })

  it('groups the open chat’s pieces under a heading and leaves the rest visible under another', async () => {
    renderFeed(OPEN_CHAT)
    await waitFor(() => expect(screen.getByText('Made by the open chat')).toBeInTheDocument())

    expect(screen.getByRole('heading', { name: /from this chat/i })).toHaveTextContent('1')
    expect(
      screen.getByRole('heading', { name: /from other chats and automations/i }),
    ).toHaveTextContent('2')
    expect(screen.getByText('Made by another chat')).toBeInTheDocument()
    expect(screen.getByText('Made by an automation')).toBeInTheDocument()
  })
})
