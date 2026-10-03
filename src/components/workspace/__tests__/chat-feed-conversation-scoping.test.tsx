/**
 * ENG-117 PR1 (plan 2026-07-25-002, U4) — the conversation-scoping contract of the chat+feed panel.
 *
 * Three defects of one class ship together here, because ENG-118 (fresh chat on entry) makes the
 * other two fire on the most common path:
 *
 *   ENG-121 (R1/R2) — `ContentFeed.openId` short-circuits the whole render, and nothing reset it
 *     when the scoped conversation changed, so a New Chat or a history switch left the PREVIOUS
 *     conversation's piece painted over an already-empty feed.
 *   R5 — `pendingGeneration` is workspace-level, so chat A's "Creating content…" placeholder
 *     painted into chat B's feed and suppressed B's "No content yet".
 *   ENG-118 (R6/R7/R8) — entry resumed `conversations[0]` instead of opening an empty chat.
 *
 * The two NEGATIVE guarantees (R3, R4) are the point of this file. They are what a later
 * "consistency" edit breaks silently: adding `feedRefreshKey` to U1's dependency array makes every
 * colleague/cron INSERT slam a reader's open detail shut, and it looks like a tidy-up. The R4 test
 * below fails in exactly that case — that is the only reason it earns its place.
 *
 * Transitions are driven through the props and the shared context directly (not through ChatPanel's
 * internals) so the assertions pin the CONTRACT, not the current wiring.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { routerMockState } from './fixtures/router-mock'
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { WorkspaceProvider, useWorkspace, type WorkspaceContextValue } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { ChatPanel } from '../ChatPanel'

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
// The open piece lives in a search param since U17, so these tests need a router that really
// navigates — see the fixture's header.
vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/app/w/[workspaceId]/actions', () => ({ uploadChatAttachment: vi.fn() }))

// The provider opens a realtime channel on mount; jsdom has no Supabase.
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

function feedItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-a',
    runId: 'run-a',
    title: 'Chat A piece',
    summary: 'Made in chat A',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Social Post',
    formatName: 'Social Post',
    reviewStatus: 'pending_review',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: '2026-07-25T00:00:00Z',
    hasCarousel: false,
    hasAudio: false,
    hasVideo: false,
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    creator: { id: 'staff-a', name: 'Alice A', avatarUrl: null },
    ...over,
  }
}

/** Feed items keyed by the `conversation_id` query param ('' = the unscoped Content Library). */
let itemsByConversation: Record<string, Array<ReturnType<typeof feedItem>>> = {}
/** Conversation list + per-conversation messages for the ChatPanel describe. */
let conversationList: Array<Record<string, unknown>> = []
let messagesByConversation: Record<string, Array<Record<string, unknown>>> = {}
/** `/active-runs` payload — drives `useInFlightRunWatcher`'s mount adoption. */
let activeRuns: Array<Record<string, unknown>> = []
/** URL substrings that should reject, so failure paths can be driven. */
let failingUrls: string[] = []
let fetchMock: ReturnType<typeof vi.fn>

const callsMatching = (needle: string) =>
  fetchMock.mock.calls.filter(([u]) => String(u).includes(needle))

beforeEach(() => {
  vi.clearAllMocks()
  routerMockState.reset()
  // jsdom implements no layout, so the chat's auto-scroll-to-bottom effect would throw.
  Element.prototype.scrollIntoView = vi.fn()
  itemsByConversation = {}
  conversationList = []
  messagesByConversation = {}
  activeRuns = []
  failingUrls = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (failingUrls.some((f) => url.includes(f))) {
      throw new TypeError('network error')
    }
    if (url.includes('/api/content-feed/')) {
      // The inline detail panel's own fetch.
      return new Response(
        JSON.stringify({
          id: 'co-a',
          title: 'Chat A piece',
          summary: 'Made in chat A',
          formatName: 'Social Post',
          formatCategory: 'social',
          reviewStatus: 'pending_review',
          rejectionReason: null,
          content: { body: 'text' },
          carouselCopy: null,
          generatedImageUrls: [],
          heroImage: null,
          audioFile: null,
          videoUrl: null,
          videoStatus: null,
        }),
        { status: 200 },
      )
    }
    if (url.includes('/api/content-feed')) {
      const conv = new URL(url, 'http://t').searchParams.get('conversation_id') ?? ''
      return new Response(
        JSON.stringify({
          items: itemsByConversation[conv] ?? [],
          nextCursor: null,
          hasMore: false,
          regulated: false,
        }),
        { status: 200 },
      )
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: activeRuns }), { status: 200 })
    }
    if (url.includes('/messages')) {
      const convId = url.split('/conversations/')[1]?.split('/')[0] ?? ''
      return new Response(
        JSON.stringify({ messages: messagesByConversation[convId] ?? [] }),
        { status: 200 },
      )
    }
    if (url.includes('/conversations')) {
      return new Response(JSON.stringify({ conversations: conversationList }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ─── Harness ────────────────────────────────────────────────────────────────────────────────
// Captures the shared context so a test can drive `bumpFeedRefresh` / the pending-generation pair
// the way the real chat panel does, without going through the chat panel.
let ctx: WorkspaceContextValue | null = null
function CaptureContext() {
  ctx = useWorkspace()
  return null
}

/** `conversationId` is deliberately spread-conditional: OMITTING it is the Content Library (R3),
 *  which is a different mode from passing `null` (a chat with no conversation yet). */
function Harness({ conversationId, scoped = true }: { conversationId?: string | null; scoped?: boolean }) {
  return (
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
      <CaptureContext />
      <ContentFeed
        statusFilter="all"
        formatFilter="all"
        {...(scoped ? { conversationId: conversationId ?? null } : {})}
      />
    </WorkspaceProvider>
  )
}

/** Click a feed card open and wait for the inline detail panel. */
async function openDetail(title: string) {
  fireEvent.click(await screen.findByText(title))
  expect(await screen.findByText('Back to feed')).toBeInTheDocument()
}

describe('ContentFeed — the opened detail is scoped to its conversation (ENG-121)', () => {
  it('switching conversations closes an open detail and shows the new conversation’s feed (R1/R2)', async () => {
    itemsByConversation[CONV_A] = [feedItem()]
    itemsByConversation[CONV_B] = [feedItem({ id: 'co-b', title: 'Chat B piece' })]
    const { rerender } = render(<Harness conversationId={CONV_A} />)

    await openDetail('Chat A piece')

    // The history-dropdown switch: the same feed, a different conversation.
    rerender(<Harness conversationId={CONV_B} />)

    await waitFor(() => expect(screen.queryByText('Back to feed')).not.toBeInTheDocument())
    expect(await screen.findByText('Chat B piece')).toBeInTheDocument()
  })

  it('ENG-1002 — the open piece’s own "Made in chat" switches the chat and leaves THAT piece open', async () => {
    itemsByConversation[CONV_A] = [feedItem()]
    itemsByConversation[CONV_B] = [feedItem({ id: 'co-b', title: 'Chat B piece' })]
    const { rerender } = render(<Harness conversationId={CONV_A} />)
    await openDetail('Chat A piece')

    act(() => ctx!.requestChatOpen({ fromPieceId: 'co-a', conversationId: CONV_B, title: 'B', archived: false, canReply: true, messageId: null }))
    rerender(<Harness conversationId={CONV_B} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('Back to feed')).toBeInTheDocument()

    // The exemption is spent: the NEXT switch closes it as before.
    rerender(<Harness conversationId={CONV_A} />)
    await waitFor(() => expect(screen.queryByText('Back to feed')).not.toBeInTheDocument())
  })

  it('a New Chat (conversationId → null) closes the detail and shows the empty state (R1)', async () => {
    itemsByConversation[CONV_A] = [feedItem()]
    const { rerender } = render(<Harness conversationId={CONV_A} />)

    await openDetail('Chat A piece')

    // handleNewChat sets conversationId = null, which flows through activeConversationId.
    rerender(<Harness conversationId={null} />)

    await waitFor(() => expect(screen.queryByText('Back to feed')).not.toBeInTheDocument())
    expect(await screen.findByText('No content yet')).toBeInTheDocument()
  })

  it('R4 (negative) — a live feed refresh must NOT close an open detail', async () => {
    itemsByConversation[CONV_A] = [feedItem()]
    render(<Harness conversationId={CONV_A} />)

    await openDetail('Chat A piece')

    // A colleague's / cron's INSERT — the same bump the realtime subscription fires, many times a
    // session. If `feedRefreshKey` ever joins U1's dependency array, this is where it shows up.
    act(() => ctx!.bumpFeedRefresh())
    await act(async () => { await Promise.resolve() })

    expect(screen.getByText('Back to feed')).toBeInTheDocument()
  })

  it('R3 (negative) — the unscoped Content Library keeps today’s open/close behavior', async () => {
    itemsByConversation[''] = [feedItem({ title: 'Library piece' })]
    render(<Harness scoped={false} />)

    await openDetail('Library piece')

    // A refresh bump leaves it open, exactly as it does today…
    act(() => ctx!.bumpFeedRefresh())
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('Back to feed')).toBeInTheDocument()

    // …and Back still closes it.
    fireEvent.click(screen.getByText('Back to feed'))
    expect(await screen.findByText('Library piece')).toBeInTheDocument()
  })
})

describe('ContentFeed — the pending-generation placeholder is scoped to its conversation (R5)', () => {
  /** Put the workspace in "chat A is generating" — what a content-producing tool call does. */
  function generateInA() {
    act(() => {
      ctx!.setPendingGeneration(true)
      ctx!.setPendingGenerationConversationId(CONV_A)
    })
  }

  it('a feed scoped to B shows "No content yet" — not A’s placeholder', async () => {
    render(<Harness conversationId={CONV_B} />)
    await screen.findByText('No content yet')

    generateInA()

    expect(screen.queryByText('Creating content…')).not.toBeInTheDocument()
    // The empty state must be RESTORED, not merely un-replaced — it read the same flag.
    expect(screen.getByText('No content yet')).toBeInTheDocument()
  })

  it('a fresh chat (null conversation) shows neither A’s placeholder nor a blank panel', async () => {
    render(<Harness conversationId={null} />)
    await screen.findByText('No content yet')

    generateInA()

    expect(screen.queryByText('Creating content…')).not.toBeInTheDocument()
    expect(screen.getByText('No content yet')).toBeInTheDocument()
  })

  it('the feed scoped to A DOES show the placeholder', async () => {
    render(<Harness conversationId={CONV_A} />)
    await screen.findByText('No content yet')

    generateInA()

    expect(await screen.findByText('Creating content…')).toBeInTheDocument()
  })

  it('the unscoped Content Library shows it regardless of which chat is generating', async () => {
    render(<Harness scoped={false} />)
    await screen.findByText('No content yet')

    generateInA()

    expect(await screen.findByText('Creating content…')).toBeInTheDocument()
  })

  it('shows the placeholder ABOVE existing items in its own chat, and not in another chat’s', async () => {
    // The empty-state branch and the inline-placeholder branch are two different call sites of the
    // same `showPending`. Every test above exercises only the empty one; this covers the other.
    itemsByConversation[CONV_A] = [feedItem()]
    itemsByConversation[CONV_B] = [feedItem({ id: 'co-b', title: 'Chat B piece' })]

    const { unmount } = render(<Harness conversationId={CONV_A} />)
    await screen.findByText('Chat A piece')
    generateInA()
    expect(await screen.findByText('Creating content…')).toBeInTheDocument()
    unmount()

    render(<Harness conversationId={CONV_B} />)
    await screen.findByText('Chat B piece')
    generateInA()
    expect(screen.queryByText('Creating content…')).not.toBeInTheDocument()
  })
})

describe('ContentFeed — a generation adopted from an in-flight run is attributed to no chat', () => {
  /**
   * REGRESSION (ce-code-review, PR #444). `useInFlightRunWatcher` recovers a run that was already
   * generating when the page loaded, and it used to receive the bare `setPendingGeneration` setter —
   * flipping the boolean while `pendingGenerationConversationId` stayed at its `null` initial value.
   * Since ENG-118 lands workspace entry on `conversationId === null`, that null key MATCHED the
   * fresh chat via `null === null` and painted an unrelated run's placeholder into it: exactly the
   * cross-conversation leak R5 exists to close, reintroduced through the other door.
   *
   * The provider now keys the watcher's pending to ADOPTED_RUN_GENERATION, which equals no
   * conversation id and no fresh chat, so it shows only in the unscoped Content Library.
   */
  const adoptedRun = [{ id: 'run-1', status: 'generating', createdAt: '2026-07-25T00:00:00Z' }]

  it('does NOT paint into a fresh chat (the null-id collision)', async () => {
    activeRuns = adoptedRun
    render(<Harness conversationId={null} />)
    await screen.findByText('No content yet')

    // Let the watcher's first poll adopt the run.
    await waitFor(() => expect(callsMatching('/active-runs').length).toBeGreaterThan(0))
    await waitFor(() => expect(ctx!.pendingGeneration).toBe(true))

    expect(screen.queryByText('Creating content…')).not.toBeInTheDocument()
    // …and the fresh chat's honest empty state survives.
    expect(screen.getByText('No content yet')).toBeInTheDocument()
  })

  it('does NOT paint into a specific conversation either', async () => {
    activeRuns = adoptedRun
    render(<Harness conversationId={CONV_A} />)
    await screen.findByText('No content yet')

    await waitFor(() => expect(ctx!.pendingGeneration).toBe(true))

    expect(screen.queryByText('Creating content…')).not.toBeInTheDocument()
  })

  it('DOES paint into the unscoped Content Library — the one feed it can land in', async () => {
    activeRuns = adoptedRun
    render(<Harness scoped={false} />)

    // No "No content yet" pre-assertion here: adoption can win the race and replace the empty state
    // before the first assertion runs, which is the behavior this test is for.
    expect(await screen.findByText('Creating content…')).toBeInTheDocument()
    await waitFor(() => expect(ctx!.pendingGeneration).toBe(true))
  })

  it('REGRESSION — the adopted run finishing does not yank a live chat’s placeholder down', async () => {
    // The watcher gives up when its adopted run reaches a terminal state, which can land AFTER the
    // operator has started a real chat generation. An unconditional clear would then take that live
    // chat's placeholder with it, mid-generation. The clear is claim-checked, so it only clears the
    // pending it owns.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      activeRuns = adoptedRun
      render(<Harness conversationId={CONV_A} />)
      await waitFor(() => expect(ctx!.pendingGeneration).toBe(true))

      // The operator now sends in chat A — the chat takes ownership of the pending pair.
      act(() => {
        ctx!.setPendingGeneration(true)
        ctx!.setPendingGenerationConversationId(CONV_A)
      })
      expect(await screen.findByText('Creating content…')).toBeInTheDocument()

      // The adopted run reaches a terminal state; the watcher stops and tries to clear.
      activeRuns = [{ id: 'run-1', status: 'completed', createdAt: '2026-07-25T00:00:00Z' }]
      await act(async () => { await vi.advanceTimersByTimeAsync(16_000) })
      expect(callsMatching('/active-runs').length).toBeGreaterThan(1)

      // Chat A's own generation is still showing — the watcher cleared nothing it did not own.
      expect(screen.getByText('Creating content…')).toBeInTheDocument()
      expect(ctx!.pendingGeneration).toBe(true)
      expect(ctx!.pendingGenerationConversationId).toBe(CONV_A)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ChatPanel — workspace entry lands in a fresh, empty chat (ENG-118)', () => {
  function renderChat() {
    return render(
      <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <CaptureContext />
        <ChatPanel />
      </WorkspaceProvider>,
    )
  }

  it('R6/R8 — mounting fetches the conversation LIST and no messages, and shows the empty chat', async () => {
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    messagesByConversation[CONV_A] = [
      { id: 'm-1', role: 'user', message_type: 'text', content: 'older thread message', metadata: null },
    ]
    renderChat()

    await waitFor(() => expect(callsMatching('/conversations?limit=20')).toHaveLength(1))
    // The list is non-empty, and entry still opens EMPTY — no conversation resumed…
    expect(callsMatching('/messages')).toHaveLength(0)
    // …so nothing from the most recent thread is on screen.
    expect(screen.queryByText('older thread message')).not.toBeInTheDocument()
    // The agent empty state renders immediately — no spinner flash gated on the list fetch.
    expect(await screen.findByText(/Find trending articles about/)).toBeInTheDocument()
    // Re-assert AFTER that polling wait: the check above ran synchronously at mount, when it was
    // already true, so on its own it would not outlast a regression that reintroduces a *delayed*
    // messages fetch. This second assertion is the one with time on the clock.
    expect(callsMatching('/messages')).toHaveLength(0)
  })

  it('R7 — the switcher still lists prior chats, and selecting one loads its messages', async () => {
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    messagesByConversation[CONV_A] = [
      { id: 'm-1', role: 'user', message_type: 'text', content: 'older thread message', metadata: null },
    ]
    renderChat()
    await waitFor(() => expect(callsMatching('/conversations?limit=20')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    fireEvent.click(await screen.findByText('Q3 campaign'))

    await waitFor(() => expect(callsMatching('/messages')).toHaveLength(1))
    expect(await screen.findByText('older thread message')).toBeInTheDocument()
  })

  // ─── Switcher states other than "has chats" ──────────────────────────────────────────────────

  it('an empty workspace says so', async () => {
    renderChat()
    await waitFor(() => expect(callsMatching('/conversations?limit=20')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    expect(await screen.findByText('No previous chats yet.')).toBeInTheDocument()
  })

  it('REGRESSION — a FAILED list fetch does not claim "No previous chats yet."', async () => {
    // Two very different situations rendered identical copy before this fix: an empty workspace and
    // an unreachable API. The second one reads as "your chat history is gone".
    failingUrls = ['/conversations?limit=20']
    renderChat()
    await waitFor(() => expect(callsMatching('/conversations?limit=20')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: /Online/ }))

    expect(await screen.findByText(/Couldn’t load your chats/)).toBeInTheDocument()
    expect(screen.queryByText('No previous chats yet.')).not.toBeInTheDocument()

    // Retry recovers once the endpoint comes back — otherwise the operator's only move is a reload.
    failingUrls = []
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    fireEvent.click(screen.getByText('Retry'))

    expect(await screen.findByText('Q3 campaign')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t load your chats/)).not.toBeInTheDocument()
  })

  it('REGRESSION — a failed message fetch says so instead of showing the fresh-chat welcome', async () => {
    // `conversationId` and `canReply` commit to the target conversation BEFORE the fetch, so falling
    // through to the empty-chat welcome told the operator a real, non-empty chat was empty — and a
    // send from that state silently appends to history they cannot see.
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    failingUrls = ['/messages']
    renderChat()
    await waitFor(() => expect(callsMatching('/conversations?limit=20')).toHaveLength(1))

    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    fireEvent.click(await screen.findByText('Q3 campaign'))

    expect(await screen.findByText(/Could not load this chat’s messages/)).toBeInTheDocument()
    expect(screen.queryByText(/Find trending articles about/)).not.toBeInTheDocument()
  })

  it('REGRESSION — New Chat during an in-flight switch does not inherit the old chat’s messages', async () => {
    // The switch's message fetch used to land unguarded: it wrote the previous conversation's
    // history into the fresh chat and its `finally` un-spun a spinner that belonged to nobody.
    // Same stale-async class as ENG-121 itself, which is why it must not live in this file.
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    let releaseMessages: (() => void) | null = null
    const messagesGate = new Promise<void>((resolve) => { releaseMessages = resolve })
    messagesByConversation[CONV_A] = [
      { id: 'm-1', role: 'user', message_type: 'text', content: 'older thread message', metadata: null },
    ]
    // `vi.fn()`'s inferred type isn't callable, so pin the shape we actually installed above.
    const realFetch = fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/messages')) await messagesGate
      return realFetch(input)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderChat()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/conversations?limit=20'))).toBe(true))

    // Start the switch…
    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    fireEvent.click(await screen.findByText('Q3 campaign'))
    // …then abandon it for a New Chat while the fetch is still in flight.
    fireEvent.click(screen.getByTitle('New Chat'))

    // Now let the abandoned response land.
    releaseMessages!()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    expect(screen.queryByText('older thread message')).not.toBeInTheDocument()
    // The fresh chat's own empty state is showing — not a stranded spinner.
    expect(await screen.findByText(/Find trending articles about/)).toBeInTheDocument()
  })

  it('REGRESSION — the composer is closed while a switch’s messages are still loading', async () => {
    // A send that lands mid-switch is silently eaten: the switch's own response REPLACES the message
    // list, taking the optimistic bubble with it. Blocking the composer for that one fetch is the
    // cheap correct fix — bumping the switch generation from handleSend would strand the spinner.
    conversationList = [
      { id: CONV_A, title: 'Q3 campaign', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    let releaseMessages: (() => void) | null = null
    const messagesGate = new Promise<void>((resolve) => { releaseMessages = resolve })
    messagesByConversation[CONV_A] = []
    const realFetch = fetchMock as unknown as (input: RequestInfo | URL) => Promise<Response>
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/messages')) await messagesGate
      return realFetch(input)
    })
    vi.stubGlobal('fetch', fetchMock)

    renderChat()
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/conversations?limit=20'))).toBe(true))

    fireEvent.click(screen.getByRole('button', { name: /Online/ }))
    fireEvent.click(await screen.findByText('Q3 campaign'))

    // Mid-switch: the composer must not accept a send that the landing fetch would erase.
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/Message Acme agent/)).toBeDisabled(),
    )
    expect(screen.getByTitle('Send')).toBeDisabled()

    // …and it reopens once the switch settles.
    releaseMessages!()
    await waitFor(() =>
      expect(screen.getByPlaceholderText(/Message Acme agent/)).not.toBeDisabled(),
    )
  })
})
