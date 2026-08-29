/**
 * ENG-119 (plan 2026-07-25-002, U8) — the chat switcher's archive surface.
 *
 * The scenario that earns this file is the R18 → R1 chain, asserted end to end: archiving the chat
 * you are CURRENTLY IN must reset the panel to a fresh empty chat AND clear an open piece in the
 * right-hand content panel. That second half only happens because `handleNewChat` sets
 * `conversationId = null`, which flows through the shared `activeConversationId` into `ContentFeed`
 * and trips U1's reset. A refactor that replaces the reset with something bespoke would leave the
 * right panel showing the archived chat's content — with nothing else failing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { routerMockState } from './fixtures/router-mock'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { WorkspaceProvider, useWorkspace } from '../WorkspaceProvider'
import { ChatPanel } from '../ChatPanel'
import { ContentFeed } from '../ContentFeed'
import { toast } from 'sonner'

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
// The open piece lives in a search param since U17, so these tests need a router that really
// navigates — see the fixture's header.
vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))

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

const WS = 'ws-1'
const CONV_A = 'conv-a'
const CONV_B = 'conv-b'

type Row = Record<string, unknown>
let activeList: Row[] = []
let archivedList: Row[] = []
let feedItems: Row[] = []
/** Status the archive/unarchive POST should answer with. */
let archiveStatus = 200
/** Status the `?archived=1` list GET should answer with. */
let archivedListStatus = 200
let fetchMock: ReturnType<typeof vi.fn>

const archivedListCalls = () =>
  fetchMock.mock.calls.filter(([u, i]) => String(u).includes('archived=1') && !(i as RequestInit | undefined)?.method)

const postsTo = (needle: string) =>
  fetchMock.mock.calls.filter(([u, i]) => String(u).includes(needle) && (i as RequestInit | undefined)?.method === 'POST')

function convRow(over: Row = {}): Row {
  return {
    id: CONV_A,
    title: 'Q3 campaign',
    created_at: '2026-07-25T00:00:00Z',
    canReply: true,
    owner: { id: 'u-1', name: 'Andre T' },
    archived_at: null,
    archivedBy: null,
    ...over,
  }
}

function feedRow(over: Row = {}): Row {
  return {
    id: 'co-a', runId: 'run-a', title: 'Chat A piece', summary: 's',
    imageUrl: null, thumbnailUrl: null, format: 'Social Post', formatName: 'Social Post',
    reviewStatus: 'pending_review', reviewedBy: null, reviewedAt: null,
    rejectionReason: null, createdAt: '2026-07-25T00:00:00Z', hasCarousel: false, hasAudio: false,
    hasVideo: false, hasImages: false, heroImage: null, versionNumber: 1,
    creator: { id: 'u-1', name: 'Andre T', avatarUrl: null },
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  routerMockState.reset()
  Element.prototype.scrollIntoView = vi.fn()
  activeList = []
  archivedList = []
  feedItems = []
  archiveStatus = 200
  archivedListStatus = 200
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'POST' && (url.includes('/archive') || url.includes('/unarchive'))) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: archiveStatus })
    }
    if (url.includes('/api/content-feed/')) {
      return new Response(
        JSON.stringify({
          id: 'co-a', title: 'Chat A piece', summary: 's', formatName: 'Social Post',
          formatCategory: 'social', reviewStatus: 'pending_review', rejectionReason: null,
          content: { body: 'x' }, carouselCopy: null, generatedImageUrls: [],
          infographicImage: null, heroImage: null, audioFile: null, videoUrl: null, videoStatus: null,
        }),
        { status: 200 },
      )
    }
    if (url.includes('/api/content-feed')) {
      return new Response(
        JSON.stringify({ items: feedItems, nextCursor: null, hasMore: false, regulated: false }),
        { status: 200 },
      )
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    }
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      const archived = url.includes('archived=1')
      return new Response(
        JSON.stringify({ conversations: archived ? archivedList : activeList }),
        { status: archived ? archivedListStatus : 200 },
      )
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * The real production wiring: ChatPanel and ContentFeed share one WorkspaceProvider, and the feed is
 * scoped to whatever conversation the chat has open — the same shape as `w/[workspaceId]/page.tsx`.
 */
function ScopedFeed() {
  const { activeConversationId } = useWorkspace()
  return <ContentFeed statusFilter="all" formatFilter="all" conversationId={activeConversationId} />
}

function renderWorkspace() {
  return render(
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
      <ChatPanel />
      <ScopedFeed />
    </WorkspaceProvider>,
  )
}

const openSwitcher = () => fireEvent.click(screen.getByRole('button', { name: /Online/ }))
const openArchivedTab = () => fireEvent.click(screen.getByRole('button', { name: 'archived' }))

describe('chat switcher — archive (R14/R15)', () => {
  it('archiving a chat you are NOT in removes it from the active list and leaves the open chat alone', async () => {
    activeList = [convRow(), convRow({ id: CONV_B, title: 'Reel scripts' })]
    renderWorkspace()
    await waitFor(() => expect(screen.queryByText('Q3 campaign')).toBeNull())

    // Open the switcher and switch INTO Q3 campaign, then archive the OTHER chat.
    openSwitcher()
    fireEvent.click(await screen.findByText('Q3 campaign'))
    await waitFor(() => expect(screen.getByText('Q3 campaign')).toBeInTheDocument())

    openSwitcher()
    const reelRow = (await screen.findByText('Reel scripts')).closest('div.group') as HTMLElement
    await act(async () => {
      fireEvent.click(reelRow.querySelector('button[aria-label="Archive chat"]')!)
    })

    await waitFor(() => expect(postsTo('/archive')).toHaveLength(1))
    expect(String(postsTo('/archive')[0][0])).toContain(`/conversations/${CONV_B}/archive`)
    // Gone from the active list…
    await waitFor(() => expect(screen.queryByText('Reel scripts')).toBeNull())
    // …and the chat we were in is untouched — still the header's conversation title.
    expect(screen.getByRole('button', { name: /Online/ })).toHaveTextContent('Q3 campaign')
  })

  it('R18 → R1 — archiving the OPEN chat resets to an empty chat AND clears the open content detail', async () => {
    activeList = [convRow()]
    feedItems = [feedRow()]
    renderWorkspace()

    // Enter Q3 campaign; its scoped feed loads.
    openSwitcher()
    fireEvent.click(await screen.findByText('Q3 campaign'))
    // Open a piece in the right-hand panel.
    fireEvent.click(await screen.findByText('Chat A piece'))
    expect(await screen.findByText('Back to feed')).toBeInTheDocument()

    openSwitcher()
    const row = (await screen.findAllByText('Q3 campaign'))
      .map((el) => el.closest('div.group'))
      .find(Boolean) as HTMLElement
    await act(async () => {
      fireEvent.click(row.querySelector('button[aria-label="Archive chat"]')!)
    })

    await waitFor(() => expect(postsTo('/archive')).toHaveLength(1))
    // The chat reset to a fresh, empty session…
    expect(await screen.findByText(/Find trending articles about/)).toBeInTheDocument()
    // …and the right panel cleared, because conversationId → null tripped U1's reset.
    await waitFor(() => expect(screen.queryByText('Back to feed')).toBeNull())
  })

  it('the Archived tab lists archived chats with the tag and the archiver’s name', async () => {
    activeList = []
    archivedList = [
      convRow({
        id: CONV_B, title: 'Old campaign',
        archived_at: '2026-07-25T02:00:00Z',
        archivedBy: { id: 'u-2', name: 'Bob B' },
      }),
    ]
    renderWorkspace()

    openSwitcher()
    openArchivedTab()

    expect(await screen.findByText('Old campaign')).toBeInTheDocument()
    expect(screen.getByText('Archived')).toBeInTheDocument()
    expect(screen.getByText(/by Bob B/)).toBeInTheDocument()
  })

  it('KTD4 — an archived chat whose archiver was deleted still shows the Archived tag', async () => {
    archivedList = [
      convRow({ id: CONV_B, title: 'Orphaned', archived_at: '2026-07-25T02:00:00Z', archivedBy: null }),
    ]
    renderWorkspace()

    openSwitcher()
    openArchivedTab()

    expect(await screen.findByText('Orphaned')).toBeInTheDocument()
    expect(screen.getByText('Archived')).toBeInTheDocument()
    // The meta line stops at the timestamp — no dangling "by" with nobody after it.
    expect(screen.getByText(/^Archived /)).not.toHaveTextContent(' by ')
  })

  it('restoring OPENS the restored chat, so the action is visible wherever it lands in the list', async () => {
    // Restoring used to only refresh the active list and leave you on the Archived tab. The active
    // list is the 20 newest by `created_at`, so a chat restored after a while can land outside that
    // page — leaving a "Chat restored" toast and no restored chat visible anywhere in the switcher.
    // It now opens the chat and shows the Active tab, which is true regardless of list position.
    archivedList = [
      convRow({ id: CONV_B, title: 'Old campaign', archived_at: '2026-07-25T02:00:00Z' }),
    ]
    renderWorkspace()
    openSwitcher()
    openArchivedTab()
    await screen.findByText('Old campaign')

    // Deliberately NOT added to `activeList`: this is the out-of-page case.
    const row = (await screen.findByText('Old campaign')).closest('div.group') as HTMLElement
    await act(async () => {
      fireEvent.click(row.querySelector('button[aria-label="Restore chat"]')!)
    })

    await waitFor(() => expect(postsTo('/unarchive')).toHaveLength(1))
    // The restored chat is now the open one — its title is in the panel header…
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Old campaign/ })).toBeInTheDocument(),
    )
    // …and it is open as an ACTIVE chat, so the composer is writable again (not the archived
    // read-only state), which is the whole point of restoring it.
    expect(screen.getByPlaceholderText(/Message Acme agent/)).not.toBeDisabled()
  })

  it('REGRESSION — archiving the open chat, then switching away, does not reset the chat you moved to', async () => {
    // `handleArchive` decides the R18 reset AFTER its POST resolves. Reading the captured
    // `conversationId` closure there meant: archive the chat you're in, switch to another one while
    // the request is in flight, and the response still ran handleNewChat() — blowing away a chat the
    // operator had already moved to, and (via R18 → R1) its open content detail too.
    activeList = [convRow(), convRow({ id: CONV_B, title: 'Reel scripts' })]
    renderWorkspace()

    openSwitcher()
    fireEvent.click(await screen.findByText('Q3 campaign'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Online/ })).toHaveTextContent('Q3 campaign'))

    // Hold the archive POST open so we can switch away mid-request.
    let releaseArchive: (() => void) | null = null
    const archiveGate = new Promise<void>((resolve) => { releaseArchive = resolve })
    const passthrough = fetchMock as unknown as (i: RequestInfo | URL, x?: RequestInit) => Promise<Response>
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && String(input).includes('/archive')) await archiveGate
      return passthrough(input, init)
    })
    vi.stubGlobal('fetch', fetchMock)

    openSwitcher()
    // 'Q3 campaign' is now BOTH the header title and a switcher row — take the row.
    const ownRow = (await screen.findAllByText('Q3 campaign'))
      .map((el) => el.closest('div.group'))
      .find(Boolean) as HTMLElement
    fireEvent.click(ownRow.querySelector('button[aria-label="Archive chat"]')!)

    // Move to the other chat while the archive is still in flight. The switcher is still open — the
    // archive control stops propagation and does not close it — so do NOT re-toggle it here.
    fireEvent.click(await screen.findByText('Reel scripts'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Online/ })).toHaveTextContent('Reel scripts'))

    // Now let the archive land.
    releaseArchive!()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    // Still in Reel scripts — the late response reset nothing.
    expect(screen.getByRole('button', { name: /Online/ })).toHaveTextContent('Reel scripts')
  })

  it('an archived chat opened from the switcher is READ-ONLY, not silently writable', async () => {
    // Archive hides a chat from the active list. A reply posted into it would be invisible to
    // everyone — including its author — and posting does not auto-restore, so the composer closes.
    // The chat route enforces the same rule with a 409; this is the affordance.
    archivedList = [
      convRow({ id: CONV_B, title: 'Old campaign', archived_at: '2026-07-25T02:00:00Z' }),
    ]
    renderWorkspace()
    openSwitcher()
    openArchivedTab()

    fireEvent.click(await screen.findByText('Old campaign'))

    expect(await screen.findByText(/Archived — restore this chat/)).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Archived — restore this chat to reply/)).toBeDisabled()
    expect(screen.getByTitle('Send')).toBeDisabled()
  })

  it('a FAILED archived-list fetch says so instead of claiming "No archived chats."', async () => {
    // The active tab was hardened against exactly this (listError + Retry); the Archived tab shipped
    // without it, so a failed fetch read as "the chats you retired are gone".
    archivedListStatus = 500
    renderWorkspace()
    openSwitcher()
    openArchivedTab()

    expect(await screen.findByText(/Couldn’t load your archived chats/)).toBeInTheDocument()
    expect(screen.queryByText('No archived chats.')).toBeNull()

    // Retry recovers.
    archivedListStatus = 200
    archivedList = [
      convRow({ id: CONV_B, title: 'Old campaign', archived_at: '2026-07-25T02:00:00Z' }),
    ]
    fireEvent.click(screen.getByText('Retry'))
    expect(await screen.findByText('Old campaign')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t load your archived chats/)).toBeNull()
  })

  it('a FAILED archive surfaces an error toast and leaves both lists unchanged', async () => {
    activeList = [convRow()]
    archiveStatus = 500
    renderWorkspace()

    openSwitcher()
    const row = (await screen.findByText('Q3 campaign')).closest('div.group') as HTMLElement
    await act(async () => {
      fireEvent.click(row.querySelector('button[aria-label="Archive chat"]')!)
    })

    await waitFor(() => expect(vi.mocked(toast.error)).toHaveBeenCalledWith('Could not archive that chat'))
    // Still listed — nothing was optimistically hidden.
    expect(screen.getByText('Q3 campaign')).toBeInTheDocument()
  })

  it('a FAILED archived-list fetch does not retry in a loop, and retries on the next open', async () => {
    // The lazy load must not be guarded by state that its own failure resets — that combination
    // (loadingArchived flips false → effect re-runs → fetch fails → …) hammers the route for as
    // long as the tab stays open. The guard is a ref, re-armed only when the switcher closes.
    archivedListStatus = 500
    renderWorkspace()

    openSwitcher()
    openArchivedTab()
    await waitFor(() => expect(archivedListCalls()).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 300))
    expect(archivedListCalls()).toHaveLength(1)

    // Closing and reopening re-arms it, so a transient failure isn't permanent.
    fireEvent.mouseDown(document.body)
    openSwitcher()
    openArchivedTab()
    await waitFor(() => expect(archivedListCalls()).toHaveLength(2))
  })

  it('the archive control is a SIBLING of the row button, never nested inside it', async () => {
    activeList = [convRow()]
    renderWorkspace()
    openSwitcher()

    const control = await screen.findByRole('button', { name: 'Archive chat' })
    // A button inside a button is invalid HTML and resolves unpredictably — the click would switch
    // the conversation instead of archiving it.
    expect(control.closest('button:not([aria-label="Archive chat"])')).toBeNull()
  })
})
