/**
 * ENG-120 (plan 2026-07-25-002, U11) — search in the chat switcher, and the jump-or-note behavior.
 *
 * The two scenarios that earn this file are the ones a naive implementation gets silently wrong:
 *
 *   R23 — selecting a hit whose message is NOT in the loaded window. The messages route caps at the
 *     last 200, so `scrollIntoView` on a missing element is a no-op that reads as a broken feature.
 *     The panel must SAY the match is older than the loaded history.
 *   KTD8 — selecting a TITLE-only hit (null messageId). Same "no jump" outcome, but for a different
 *     reason and with NO note: nothing is missing, the match WAS the title. Collapsing these two
 *     branches produces a confusing note on a perfectly good result.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ChatPanel } from '../ChatPanel'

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
const CONV = 'conv-a'

type Row = Record<string, unknown>
let searchResults: Row[] = []
let messages: Row[] = []
let fetchMock: ReturnType<typeof vi.fn>

const searchCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('/search?'))

function result(over: Row = {}): Row {
  return {
    conversationId: CONV,
    title: 'Q3 campaign',
    messageId: 'msg-1',
    snippet: 'we should run the carousel next week',
    snippetSegments: [
      { text: 'we should run the ', match: false },
      { text: 'carousel', match: true },
      { text: ' next week', match: false },
    ],
    senderName: 'Andre T',
    createdAt: '2026-07-25T00:00:00Z',
    archived: false,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  searchResults = []
  messages = []
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/search?')) {
      return new Response(JSON.stringify({ results: searchResults, query: 'x' }), { status: 200 })
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    }
    if (url.includes('/messages')) {
      return new Response(JSON.stringify({ messages }), { status: 200 })
    }
    if (url.includes('/conversations')) {
      return new Response(JSON.stringify({ conversations: [] }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderChat() {
  return render(
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null}>
      <ChatPanel />
    </WorkspaceProvider>,
  )
}

const openSwitcher = () => fireEvent.click(screen.getByRole('button', { name: /Online/ }))

/** Type a query and wait past the debounce for the results to land. */
async function search(q: string) {
  openSwitcher()
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: q } })
  })
  await waitFor(() => expect(searchCalls().length).toBeGreaterThan(0), { timeout: 2000 })
}

describe('chat search in the switcher (R22/R24/R25)', () => {
  it('typing a query renders results with snippet, sender, time and the Archived tag', async () => {
    searchResults = [result({ archived: true })]
    renderChat()

    await search('carousel')

    expect(await screen.findByText('Q3 campaign')).toBeInTheDocument()
    expect(screen.getByText('carousel')).toBeInTheDocument() // the highlighted run
    expect(screen.getByText(/Andre T/)).toBeInTheDocument()
    expect(screen.getByText('Archived')).toBeInTheDocument()
    expect(String(searchCalls()[0][0])).toContain('q=carousel')
  })

  it('renders the snippet as escaped text, never as HTML', async () => {
    searchResults = [
      result({
        snippet: '<img src=x onerror=alert(1)>',
        snippetSegments: [{ text: '<img src=x onerror=alert(1)>', match: false }],
      }),
    ]
    const { container } = renderChat()

    await search('img')

    // The payload is visible as literal text and produced no element.
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(container.querySelector('img[src="x"]')).toBeNull()
  })

  it('a no-match query renders the empty-results state, not a spinner', async () => {
    searchResults = []
    renderChat()

    await search('zzzznothing')

    expect(await screen.findByText('No matches in this workspace.')).toBeInTheDocument()
  })

  it('clearing the query restores the conversation list and issues no further search', async () => {
    searchResults = [result()]
    renderChat()
    await search('carousel')
    await screen.findByText('Q3 campaign')
    const before = searchCalls().length

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: '' } })
    })

    // Back to U8's list slot (this workspace has no conversations) — and no request fired.
    expect(await screen.findByText('No previous chats yet.')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 400))
    expect(searchCalls()).toHaveLength(before)
  })
})

describe('selecting a result — jump or note (R23, KTD5, KTD8)', () => {
  it('switches conversation and scrolls to the matched message when it is loaded', async () => {
    searchResults = [result()]
    messages = [
      { id: 'msg-0', role: 'user', message_type: 'text', content: 'first', metadata: null },
      { id: 'msg-1', role: 'user', message_type: 'text', content: 'we should run the carousel', metadata: null },
    ]
    const { container } = renderChat()
    await search('carousel')

    await act(async () => {
      fireEvent.click(await screen.findByText('Q3 campaign'))
    })

    await waitFor(() =>
      expect(container.querySelector('[data-message-id="msg-1"]')).not.toBeNull(),
    )
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
    // No note — the jump landed.
    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
  })

  it('R23 — a hit OUTSIDE the loaded window still opens the chat and renders the honest note', async () => {
    searchResults = [result({ messageId: 'msg-ancient' })]
    // The loaded window does not contain msg-ancient (it is older than the route's last 200).
    messages = [
      { id: 'msg-9', role: 'user', message_type: 'text', content: 'recent turn', metadata: null },
    ]
    renderChat()
    await search('carousel')

    await act(async () => {
      fireEvent.click(await screen.findByText('Q3 campaign'))
    })

    // The conversation DID open…
    expect(await screen.findByText('recent turn')).toBeInTheDocument()
    // …and the failure is stated rather than silently swallowed.
    expect(
      await screen.findByText('That match is older than the messages loaded in this chat.'),
    ).toBeInTheDocument()
  })

  it('KTD8 — a TITLE-only hit (null messageId) opens the chat with NO note', async () => {
    searchResults = [result({ messageId: null, senderName: null, snippet: 'Q3 campaign' })]
    messages = [
      { id: 'msg-9', role: 'user', message_type: 'text', content: 'recent turn', metadata: null },
    ]
    renderChat()
    await search('Q3')

    await act(async () => {
      fireEvent.click((await screen.findAllByText('Q3 campaign'))[0])
    })

    expect(await screen.findByText('recent turn')).toBeInTheDocument()
    // Nothing is missing — the match WAS the title. A note here would be a lie.
    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
  })

  it('an ARCHIVED result opens its chat — archived chats stay readable', async () => {
    searchResults = [result({ archived: true, messageId: null })]
    messages = [
      { id: 'msg-9', role: 'user', message_type: 'text', content: 'retired thread turn', metadata: null },
    ]
    renderChat()
    await search('carousel')

    await act(async () => {
      fireEvent.click((await screen.findAllByText('Q3 campaign'))[0])
    })

    expect(await screen.findByText('retired thread turn')).toBeInTheDocument()
  })

  it('the note clears when you move to another chat', async () => {
    searchResults = [result({ messageId: 'msg-ancient' })]
    messages = [{ id: 'msg-9', role: 'user', message_type: 'text', content: 'recent turn', metadata: null }]
    renderChat()
    await search('carousel')
    await act(async () => {
      fireEvent.click(await screen.findByText('Q3 campaign'))
    })
    await screen.findByText('That match is older than the messages loaded in this chat.')

    // New Chat resets the panel — a note about the previous chat's history must not follow along.
    await act(async () => {
      fireEvent.click(screen.getByTitle('New Chat'))
    })
    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
  })
})
