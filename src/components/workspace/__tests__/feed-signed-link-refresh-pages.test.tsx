/**
 * ENG-588 — the feed's picture links are signed for an hour. Before they die the feed fetches again,
 * and once the viewer has scrolled to pages 2+, that refetch walks every loaded page (page 1, then
 * the cursors after it) so the cards further down get renewed links too, and paging carries on from
 * the end of the walk.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'

import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { resetKeptSignedLinks } from '@/lib/storage/keep-signed-links'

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

/** The feed is newest first (`created_at` DESC): n (a new post) is newest, then a, b, c, d. */
const AGE: Record<string, number> = { n: 0, a: 1, b: 2, c: 3, d: 4, e: 5, z: 6 }
function createdAtOf(id: string): string {
  return `2026-10-25T00:${String(59 - (AGE[id] ?? 30)).padStart(2, '0')}:00.5${AGE[id] ?? 0}+00:00`
}

function feedItem(id: string, thumbnailUrl: string) {
  return {
    id, runId: `run-${id}`, title: `Piece ${id}`, summary: '', imageUrl: null, thumbnailUrl,
    format: 'Carousel', formatName: 'Carousel', reviewStatus: 'pending_review', reviewedBy: null,
    reviewedAt: null, rejectionReason: null, createdAt: createdAtOf(id), hasCarousel: true,
    hasAudio: false, hasVideo: false, hasImages: true, heroImage: null, versionNumber: 1,
    creator: { id: 'staff-b', name: 'Bob B', avatarUrl: null },
  }
}

type Page = { items: unknown[]; nextCursor: string | null; hasMore: boolean }
let pages: Page[]
let fetchMock: ReturnType<typeof vi.fn>
const feedCalls = () => fetchMock.mock.calls.map(([u]) => String(u)).filter((u) => u.includes('/api/content-feed'))
const thumbs = () => Array.from(document.querySelectorAll('img')).map((img) => img.getAttribute('src'))

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  resetKeptSignedLinks()
  pages = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed')) {
      const next = pages.shift() ?? { items: [], nextCursor: null, hasMore: false }
      return new Response(JSON.stringify({ ...next, regulated: false }), { status: 200 })
    }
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

describe('ENG-588 — a link refresh renews pages 2+ too', () => {
  it('walks every loaded page and shows the renewed links further down', async () => {
    const now = Math.floor(Date.now() / 1000)
    const oneOld = signed('a', now + 240, 'old')
    const twoOld = signed('b', now + 3600, 'old')
    const oneNew = signed('a', now + 3600, 'new')
    const twoNew = signed('b', now + 7200, 'new')
    pages = [
      { items: [feedItem('a', oneOld)], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', twoOld)], nextCursor: 'cursor-3', hasMore: true },
      // The refresh: page 1, then page 2 from page 1's cursor (the two pages the viewer loaded).
      { items: [feedItem('a', oneNew)], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', twoNew)], nextCursor: 'cursor-3', hasMore: true },
      { items: [feedItem('c', signed('c', now + 3600, 'x'))], nextCursor: null, hasMore: false },
    ]
    const intersect = installIntersectingObserver()
    render(
      <WorkspaceProvider workspace={{ id: WS } as never} stats={null} isStaffViewer={false} isExternalUser={false}>
        <ContentFeed statusFilter="all" formatFilter="all" />
      </WorkspaceProvider>,
    )
    expect(await screen.findByText('Piece a')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece b')).toBeInTheDocument()
    expect(feedCalls()).toHaveLength(2)

    // Card a's link is in its last five minutes: the next timer refetches.
    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(feedCalls()).toHaveLength(4))
    expect(feedCalls()[2]).not.toContain('cursor=')
    expect(feedCalls()[3]).toContain('cursor=cursor-2')
    // A link refresh takes every fresh link, card b's too, so both pages now share one expiry.
    await waitFor(() => expect(thumbs()).toContain(oneNew))
    expect(thumbs()).not.toContain(oneOld)
    expect(thumbs()).toContain(twoNew)
    expect(thumbs()).not.toContain(twoOld)

    // Paging carries on after the walk.
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece c')).toBeInTheDocument()
    expect(feedCalls()[4]).toContain('cursor=cursor-3')
  })

  it('a page-2 link dying first refreshes page 2 as well', async () => {
    const now = Math.floor(Date.now() / 1000)
    const twoOld = signed('b', now + 240, 'old')
    const twoNew = signed('b', now + 3600, 'new')
    pages = [
      { items: [feedItem('a', signed('a', now + 3600, 'one'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', twoOld)], nextCursor: null, hasMore: false },
      { items: [feedItem('a', signed('a', now + 3600, 'two'))], nextCursor: 'cursor-2', hasMore: true },
      { items: [feedItem('b', twoNew)], nextCursor: null, hasMore: false },
    ]
    const intersect = installIntersectingObserver()
    render(
      <WorkspaceProvider workspace={{ id: WS } as never} stats={null} isStaffViewer={false} isExternalUser={false}>
        <ContentFeed statusFilter="all" formatFilter="all" />
      </WorkspaceProvider>,
    )
    expect(await screen.findByText('Piece a')).toBeInTheDocument()
    await waitFor(() => intersect())
    expect(await screen.findByText('Piece b')).toBeInTheDocument()

    await act(async () => { await vi.advanceTimersByTimeAsync(31_000) })
    await waitFor(() => expect(thumbs()).toContain(twoNew))
    expect(thumbs()).not.toContain(twoOld)
  })
})
