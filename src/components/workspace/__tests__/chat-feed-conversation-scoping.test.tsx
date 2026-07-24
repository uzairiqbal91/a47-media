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
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import { WorkspaceProvider, useWorkspace, type WorkspaceContextValue } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { ChatPanel } from '../ChatPanel'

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
    confidenceScore: null,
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
let fetchMock: ReturnType<typeof vi.fn>

const callsMatching = (needle: string) =>
  fetchMock.mock.calls.filter(([u]) => String(u).includes(needle))

beforeEach(() => {
  vi.clearAllMocks()
  // jsdom implements no layout, so the chat's auto-scroll-to-bottom effect would throw.
  Element.prototype.scrollIntoView = vi.fn()
  itemsByConversation = {}
  conversationList = []
  messagesByConversation = {}
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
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
          infographicImage: null,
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
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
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
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null}>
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
})

describe('ChatPanel — workspace entry lands in a fresh, empty chat (ENG-118)', () => {
  function renderChat() {
    return render(
      <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null}>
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
})
