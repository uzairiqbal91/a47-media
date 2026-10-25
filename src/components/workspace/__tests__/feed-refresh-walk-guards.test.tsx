/**
 * ENG-588 (review of #2034) — the feed's link refresh after the viewer paged on:
 *  - fetches the number of pages the viewer loaded, never "until the last card comes back" (a card
 *    that left the filter never does), and that card no longer sets when the next refresh runs;
 *  - stops between pages once the view changed (a filter switch);
 *  - leaves a card the viewer approved while it was in flight as approved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed, preferReviewedLocally } from '../ContentFeed'
import type { FeedItem } from '../ContentFeedItem'
import { keepSignedLink, resetKeptSignedLinks } from '@/lib/storage/keep-signed-links'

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

const ORIGIN = 'https://proj.supabase.co'
const WS = 'ws-1'

function signed(run: string, expSeconds: number, salt: string): string {
  const payload = btoa(JSON.stringify({ exp: expSeconds })).replace(/=+$/, '')
  return `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/${run}/v-1/slide-1.png?token=eyJhbGciOiJIUzI1NiJ9.${payload}.${salt}`
}

function feedItem(id: string, thumbnailUrl: string, reviewStatus = 'pending_review') {
  return {
    id, runId: `run-${id}`, title: `Piece ${id}`, summary: '', imageUrl: null, thumbnailUrl,
    format: 'Carousel', formatName: 'Carousel', reviewStatus, reviewedBy: null,
    reviewedAt: null, rejectionReason: null, createdAt: '2026-10-25T00:00:00Z', hasCarousel: true,
    hasAudio: false, hasVideo: false, hasImages: true, heroImage: null, versionNumber: 1,
    creator: { id: 'staff-b', name: 'Bob B', avatarUrl: null },
  }
}

type Page = { items: unknown[]; nextCursor: string | null; hasMore: boolean }
let answers: Array<Page | Promise<Page>>
let fetchMock: ReturnType<typeof vi.fn>
const feedCalls = () => fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/content-feed?'))
const thumbs = () => Array.from(document.querySelectorAll('img')).map((img) => img.getAttribute('src'))

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  resetKeptSignedLinks()
  answers = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed?')) {
      const next = await (answers.shift() ?? { items: [], nextCursor: null, hasMore: false })
      return new Response(JSON.stringify({ ...next, regulated: false }), { status: 200 })
    }
    if (url.includes('/review')) return new Response(JSON.stringify({ ok: true }), { status: 200 })
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

function feed(statusFilter = 'pending_review') {
  return (
    <WorkspaceProvider workspace={{ id: WS } as never} stats={null} isStaffViewer={false} isExternalUser={false}>
      <ContentFeed statusFilter={statusFilter} formatFilter="all" />
    </WorkspaceProvider>
  )
}

describe('ENG-588 — the link refresh walk is bounded', () => {
  it('fetches only the pages loaded when the last card left the filter, and that card sets no further refresh', async () => {
    const now = Math.floor(Date.now() / 1000)
    answers = [
      { items: [feedItem('a', signed('a', now + 240, 'old'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', signed('b', now + 3000, 'old'))], nextCursor: 'cursor-3', hasMore: true },
      // Card c, the last loaded, is approved elsewhere and leaves "Pending review".
      { items: [feedItem('c', signed('c', now + 900, 'old'))], nextCursor: 'cursor-4', hasMore: true },
      // The refresh: three pages, as three were loaded. c never comes back; d moved up.
      { items: [feedItem('a', signed('a', now + 3600, 'new'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', signed('b', now + 3600, 'new'))], nextCursor: 'cursor-3', hasMore: true },
      { items: [feedItem('d', signed('d', now + 3600, 'new'))], nextCursor: 'cursor-4', hasMore: true },
    ]
    const intersect = installIntersectingObserver()
    render(feed())
    expect(await screen.findByText('Piece a')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece b')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece c')).toBeInTheDocument()
    expect(feedCalls()).toHaveLength(3)

    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(feedCalls()).toHaveLength(6))
    expect(await screen.findByText('Piece d')).toBeInTheDocument()
    // Card c stays below the fresh list until the next filter change, as before.
    expect(screen.getByText('Piece c')).toBeInTheDocument()

    // c's link dies in about 15 minutes and no refresh can renew it: no further walk meanwhile.
    await act(async () => { await vi.advanceTimersByTimeAsync(20 * 60_000) })
    expect(feedCalls()).toHaveLength(6)
  })

  it('stops between pages when the filter changes mid-walk', async () => {
    const now = Math.floor(Date.now() / 1000)
    const walkPageOne = deferred<Page>()
    answers = [
      { items: [feedItem('a', signed('a', now + 240, 'old'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', signed('b', now + 3600, 'old'))], nextCursor: 'cursor-3', hasMore: true },
      walkPageOne.promise,
      // The new filter's own page 1.
      { items: [feedItem('z', signed('z', now + 3600, 'z'), 'approved')], nextCursor: null, hasMore: false },
    ]
    const intersect = installIntersectingObserver()
    const view = render(feed('pending_review'))
    expect(await screen.findByText('Piece a')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece b')).toBeInTheDocument()

    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(feedCalls()).toHaveLength(3))
    view.rerender(feed('approved'))
    expect(await screen.findByText('Piece z')).toBeInTheDocument()

    await act(async () => {
      walkPageOne.resolve({ items: [feedItem('a', signed('a', now + 3600, 'new'))], nextCursor: 'cursor-2', hasMore: true })
      await vi.advanceTimersByTimeAsync(1_000)
    })
    // The walk's page 2 was never asked for, and the old filter's cards never came back.
    expect(feedCalls()).toHaveLength(4)
    expect(feedCalls().filter((u) => u.includes('cursor=cursor-2'))).toHaveLength(1)
    expect(screen.queryByText('Piece a')).not.toBeInTheDocument()
  })

  it('a card approved while the walk is in flight stays approved', async () => {
    const now = Math.floor(Date.now() / 1000)
    const walkPageTwo = deferred<Page>()
    const aNew = signed('a', now + 3600, 'new')
    answers = [
      { items: [feedItem('a', signed('a', now + 240, 'old'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', signed('b', now + 3600, 'old'))], nextCursor: null, hasMore: false },
      // The walk read both rows before the approve landed.
      { items: [feedItem('a', aNew)], nextCursor: 'cursor-2', hasMore: true },
      walkPageTwo.promise,
    ]
    const intersect = installIntersectingObserver()
    render(feed('all'))
    expect(await screen.findByText('Piece a')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece b')).toBeInTheDocument()

    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(feedCalls()).toHaveLength(4))
    // Approve card a while page 2 of the walk is still on its way.
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0]) })
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1))

    await act(async () => {
      walkPageTwo.resolve({ items: [feedItem('b', signed('b', now + 7200, 'new'))], nextCursor: null, hasMore: false })
      await vi.advanceTimersByTimeAsync(1_000)
    })
    // Card a keeps the approval (one Approve button left: card b's), with its renewed link.
    await waitFor(() => expect(thumbs()).toContain(signed('b', now + 7200, 'new')))
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1)
    expect(thumbs()).toContain(aNew)
  })
})

describe('ENG-588 — a link refresh renews links of pages loaded at different times', () => {
  it('takes the fresh link for every picture with under an hour left, never an older one', () => {
    const now = Math.floor(Date.now() / 1000)
    const kept = signed('b', now + 3000, 'kept')
    expect(keepSignedLink(kept, Date.now())).toBe(kept)
    const fresh = signed('b', now + 3600, 'fresh')
    // An ordinary fetch keeps the link while it has more than five minutes left.
    expect(keepSignedLink(fresh, Date.now())).toBe(kept)
    // A link refresh takes it.
    expect(keepSignedLink(fresh, Date.now(), 60 * 60_000)).toBe(fresh)
    // A response carrying an older link never replaces a newer kept one.
    expect(keepSignedLink(signed('b', now + 3300, 'older'), Date.now(), 60 * 60_000)).toBe(fresh)
  })

  it('preferReviewedLocally keeps the local copy only for cards reviewed since the fetch began', () => {
    const fresh = [feedItem('a', 'x'), feedItem('b', 'y')] as unknown as FeedItem[]
    const local = [{ ...feedItem('a', 'x'), reviewStatus: 'approved' }, feedItem('b', 'y')] as unknown as FeedItem[]
    const out = preferReviewedLocally(fresh, local, (id) => id === 'a')
    expect(out.map((i) => i.reviewStatus)).toEqual(['approved', 'pending_review'])
    expect(out[1]).toBe(fresh[1])
  })
})
