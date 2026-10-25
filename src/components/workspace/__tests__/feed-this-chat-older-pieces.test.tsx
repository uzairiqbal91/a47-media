/**
 * ENG-1658 — an older chat's pieces are under "From this chat" however many newer pieces sit above
 * them. The feed fetches the open chat's own pieces (`conversation_id`), merges in the ones no
 * loaded page reached, and drops them again when the viewer switches to another chat.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { WorkspaceProvider, useWorkspace } from '../WorkspaceProvider'
import { ContentFeed, PINNED_CHAT_LIMIT, withPinnedPieces } from '../ContentFeed'
import type { FeedItem } from '../ContentFeedItem'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const fakeChannel = { on: vi.fn(() => fakeChannel), subscribe: vi.fn(() => fakeChannel) }
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: vi.fn(() => fakeChannel),
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) },
  }),
}))

const WS = 'ws-1'
const OLD_CHAT = '11111111-1111-4111-8111-111111111111'
const NEW_CHAT = '22222222-2222-4222-8222-222222222222'

function feedItem(id: string, conversationId: string | null, createdAt: string, title = `Piece ${id}`) {
  return {
    id, runId: `run-${id}`, title, summary: '', imageUrl: null, thumbnailUrl: null,
    format: 'Carousel', formatName: 'Carousel', reviewStatus: 'pending_review', reviewedBy: null,
    reviewedAt: null, rejectionReason: null, createdAt, hasCarousel: false, hasAudio: false,
    hasVideo: false, hasImages: false, heroImage: null, versionNumber: 1, creator: null, conversationId,
  }
}

/** Page 1 is all other chats' newer pieces; the old chat's carousel sits on page 2. */
const PAGE_1 = [
  feedItem('n1', 'conv-other', '2026-10-25T09:00:00Z', 'Newer piece 1'),
  feedItem('n2', null, '2026-10-25T08:00:00Z', 'Newer piece 2'),
]
const OLD_CAROUSEL = feedItem('pm', OLD_CHAT, '2026-10-22T05:00:00Z', 'Press Metal carousel')
const PAGE_2 = [feedItem('o1', 'conv-other', '2026-10-23T00:00:00Z', 'Older other piece'), OLD_CAROUSEL]

let fetchMock: ReturnType<typeof vi.fn>
/** What the old chat's own fetch answers, and (when set) what it waits on first. */
let pinnedAnswer: unknown[]
let pinnedGate: Promise<void> | null
let page1: unknown[]
const feedUrls = () => fetchMock.mock.calls.map(([u]) => new URL(String(u), 'http://x')).filter((u) => u.pathname === '/api/content-feed')

beforeEach(() => {
  pinnedAnswer = [OLD_CAROUSEL]
  pinnedGate = null
  page1 = PAGE_1
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x')
    if (url.pathname === '/api/content-feed') {
      const chat = url.searchParams.get('conversation_id')
      if (chat === OLD_CHAT) {
        if (pinnedGate) await pinnedGate
        return Response.json({ items: pinnedAnswer, nextCursor: null, hasMore: false })
      }
      if (chat) return Response.json({ items: [], nextCursor: null, hasMore: false })
      if (url.searchParams.get('cursor') === 'cursor-2') return Response.json({ items: PAGE_2, nextCursor: null, hasMore: false })
      return Response.json({ items: page1, nextCursor: 'cursor-2', hasMore: true })
    }
    if (url.pathname.includes('/active-runs')) return Response.json({ runs: [] })
    return Response.json({})
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function installIntersectingObserver() {
  let callback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null
  class FakeIO {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) { callback = cb }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', FakeIO)
  return () => {
    if (!callback) throw new Error('the feed has not observed its sentinel yet')
    callback([{ isIntersecting: true }])
  }
}

function ChatTurnEnds() {
  const { bumpFeedRefresh } = useWorkspace()
  return <button type="button" onClick={() => bumpFeedRefresh()}>turn ended</button>
}

function feed(pin: string | null) {
  return (
    <WorkspaceProvider workspace={{ id: WS } as never} stats={null} isStaffViewer={false} isExternalUser={false}>
      <ChatTurnEnds />
      <ContentFeed statusFilter="all" formatFilter="all" pinConversationId={pin} />
    </WorkspaceProvider>
  )
}

const thisChatSection = () => screen.queryByRole('region', { name: /^From this chat/ })

describe('ENG-1658 — From this chat, for an older chat', () => {
  it('shows the old chat’s carousel under "From this chat" though no loaded page reached it', async () => {
    render(feed(OLD_CHAT))

    await waitFor(() => expect(thisChatSection()).not.toBeNull())
    expect(within(thisChatSection()!).getByText('Press Metal carousel')).toBeInTheDocument()
    // Nothing else is hidden: the newer pieces stay under the other heading.
    expect(screen.getByText('Newer piece 1')).toBeInTheDocument()
    expect(screen.getByText('Newer piece 2')).toBeInTheDocument()

    const pinned = feedUrls().find((u) => u.searchParams.get('conversation_id') === OLD_CHAT)
    expect(pinned?.searchParams.get('workspace_id')).toBe(WS)
    expect(pinned?.searchParams.get('limit')).toBe(String(PINNED_CHAT_LIMIT))
  })

  it('drops that carousel when the viewer switches to another chat, instead of mixing it in', async () => {
    const view = render(feed(OLD_CHAT))
    await waitFor(() => expect(screen.getByText('Press Metal carousel')).toBeInTheDocument())

    view.rerender(feed(NEW_CHAT))

    await waitFor(() => expect(screen.queryByText('Press Metal carousel')).not.toBeInTheDocument())
    expect(screen.getByText('Newer piece 1')).toBeInTheDocument()
    expect(thisChatSection()).toBeNull()
  })

  it('does not show the carousel twice when its page later loads', async () => {
    const intersect = installIntersectingObserver()
    render(feed(OLD_CHAT))
    await waitFor(() => expect(screen.getByText('Press Metal carousel')).toBeInTheDocument())

    await waitFor(() => intersect())
    await waitFor(() => expect(screen.getByText('Older other piece')).toBeInTheDocument())

    expect(screen.getAllByText('Press Metal carousel')).toHaveLength(1)
    expect(within(thisChatSection()!).getByText('Press Metal carousel')).toBeInTheDocument()
  })

  it('keeps the carousel after a chat turn refetches page 1, and asks for the chat’s pieces again', async () => {
    render(feed(OLD_CHAT))
    await waitFor(() => expect(screen.getByText('Press Metal carousel')).toBeInTheDocument())
    const asked = () => feedUrls().filter((u) => u.searchParams.get('conversation_id') === OLD_CHAT).length
    const before = asked()

    fireEvent.click(screen.getByText('turn ended'))

    await waitFor(() => expect(asked()).toBe(before + 1))
    await waitFor(() => expect(feedUrls().filter((u) => !u.searchParams.get('conversation_id')).length).toBeGreaterThan(1))
    expect(within(thisChatSection()!).getByText('Press Metal carousel')).toBeInTheDocument()
  })

  it('the Content Library (no chat) never asks for a chat’s pieces', async () => {
    render(feed(null))
    await waitFor(() => expect(screen.getByText('Newer piece 1')).toBeInTheDocument())
    expect(feedUrls().some((u) => u.searchParams.has('conversation_id'))).toBe(false)
  })
})

describe('ENG-1658 (review) — the chat fetch on a chat turn', () => {
  it('drops a pinned card the chat fetch no longer returns', async () => {
    render(feed(OLD_CHAT))
    await waitFor(() => expect(screen.getByText('Press Metal carousel')).toBeInTheDocument())

    // The carousel left the chat's answer (deleted, or no longer matches the filter).
    pinnedAnswer = []
    fireEvent.click(screen.getByText('turn ended'))

    await waitFor(() => expect(screen.queryByText('Press Metal carousel')).not.toBeInTheDocument())
    expect(screen.getByText('Newer piece 1')).toBeInTheDocument()
  })

  it('shows the turn’s new piece without waiting for the chat fetch', async () => {
    render(feed(OLD_CHAT))
    await waitFor(() => expect(screen.getByText('Press Metal carousel')).toBeInTheDocument())

    let release!: () => void
    pinnedGate = new Promise<void>((r) => { release = r })
    page1 = [feedItem('new', OLD_CHAT, '2026-10-25T10:00:00Z', 'Brand new piece'), ...PAGE_1]
    fireEvent.click(screen.getByText('turn ended'))

    await waitFor(() => expect(screen.getByText('Brand new piece')).toBeInTheDocument())
    // The old carousel stays while the chat fetch is still out.
    expect(screen.getByText('Press Metal carousel')).toBeInTheDocument()
    release()
    await waitFor(() => expect(within(thisChatSection()!).getByText('Press Metal carousel')).toBeInTheDocument())
  })
})

describe('withPinnedPieces', () => {
  const a = feedItem('a', null, '2026-10-25T00:00:00Z') as unknown as FeedItem
  const b = feedItem('b', OLD_CHAT, '2026-10-24T00:00:00Z') as unknown as FeedItem
  it('replaces a loaded copy in place and adds the rest at the end', () => {
    const fresher = { ...b, title: 'fresh' }
    expect(withPinnedPieces([a, b], [fresher]).map((i) => i.title)).toEqual(['Piece a', 'fresh'])
    expect(withPinnedPieces([a], [b]).map((i) => i.id)).toEqual(['a', 'b'])
    expect(withPinnedPieces([a], [])).toEqual([a])
  })
})
