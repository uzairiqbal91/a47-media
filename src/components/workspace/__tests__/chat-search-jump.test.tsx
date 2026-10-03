  it('REGRESSION — a title-only hit in the SAME chat clears a live message arm (KTD8)', async () => {
    // Both hits are in the SAME conversation, so the conversation-scoping cannot save us — only
    // arming unconditionally (null clears) does. The title hit must land WHILE the first arm is still
    // live: if the first selection's messages commit first, its note appears and the second
    // selection's own `setJumpNote(null)` wipes it, hiding the defect.
    searchResults = [
      result({ messageId: 'msg-not-loaded', title: 'Message hit' }),
      result({ messageId: null, title: 'Title hit' }),
    ]
    messages = []
    renderChat()
    await search('carousel')

    let release: (() => void) | null = null
    messagesGate = new Promise<void>((r) => { release = r })

    fireEvent.click(await screen.findByText('Message hit'))
    // Same conversation, title-only — must disarm the message jump before the messages land.
    openSwitcher()
    fireEvent.click(await screen.findByText('Title hit'))
    release!()
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })

    // KTD8: the match WAS the title, so there is nothing missing to explain.
    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
  })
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

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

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
/** Status the /search GET answers with. */
let searchStatus = 200
let conversationList: Row[] = []
/** When set, /messages waits on this before resolving — lets a switch be interrupted mid-flight. */
let messagesGate: Promise<void> | null = null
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
  searchStatus = 200
  conversationList = []
  messagesGate = null
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/search?')) {
      if (searchStatus !== 200) {
        return new Response(JSON.stringify({ error: 'Search failed' }), { status: searchStatus })
      }
      return new Response(JSON.stringify({ results: searchResults, query: 'x' }), { status: 200 })
    }
    if (url.includes('/active-runs')) {
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    }
    if (url.includes('/messages')) {
      if (messagesGate) await messagesGate
      return new Response(JSON.stringify({ messages }), { status: 200 })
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

function renderChat() {
  return render(
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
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

  it('REGRESSION (ENG-1002) — the jump survives the list settling its height after the chat opens', async () => {
    // jsdom has no layout, so give the message list one: 2000 px of content in a 500 px window, and
    // msg-1 sitting 1200 px down it (40 px tall). Opening a chat arms stick-to-bottom, and the list's
    // ResizeObserver fires again as markdown and chips settle — on staging that snapped the list
    // back to the bottom and left the highlighted request out of view.
    const roCallbacks: Array<() => void> = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { roCallbacks.push(cb) }
      observe() {}
      unobserve() {}
      disconnect() {}
    })
    const isList = (el: Element) => (el.getAttribute('class') ?? '').includes('flex-1 min-h-0 overflow-y-auto')
    const offsets = new WeakMap<Element, number>()
    const listTop = (el: Element | null) => (el ? offsets.get(el) ?? 0 : 0)
    const restore = [
      ['scrollHeight', { get(this: Element) { return isList(this) ? 2000 : 0 } }],
      ['clientHeight', { get(this: Element) { return isList(this) ? 500 : 0 } }],
      ['scrollTop', {
        get(this: Element) { return offsets.get(this) ?? 0 },
        set(this: Element, v: number) { offsets.set(this, Math.min(Math.max(0, v), 1500)) },
      }],
    ].map(([name, descriptor]) => {
      const previous = Object.getOwnPropertyDescriptor(Element.prototype, name as string)
      Object.defineProperty(Element.prototype, name as string, { configurable: true, ...(descriptor as object) })
      return () => {
        if (previous) Object.defineProperty(Element.prototype, name as string, previous)
        else delete (Element.prototype as unknown as Record<string, unknown>)[name as string]
      }
    })
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const list = this.closest('.overflow-y-auto')
      if (this.getAttribute('data-message-id') === 'msg-1') {
        return { top: 1200 - listTop(list), height: 40 } as DOMRect
      }
      return { top: 0, height: isList(this) ? 500 : 0 } as DOMRect
    })

    try {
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
      await waitFor(() => {
        expect(container.querySelector('[data-message-id="msg-1"]')?.classList.contains('ring-2')).toBe(true)
      })
      const list = container.querySelector('[data-message-id="msg-1"]')!.closest('.overflow-y-auto')!

      // The list settles after the jump.
      act(() => { roCallbacks.forEach((cb) => cb()) })

      // msg-1 is centred (1200 - (500 - 40) / 2), not left above a list pinned to the bottom.
      expect(list.scrollTop).toBe(970)
    } finally {
      rectSpy.mockRestore()
      restore.forEach((undo) => undo())
    }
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

describe('chat search — failure paths must not masquerade as "no matches"', () => {
  it('REGRESSION — a FAILED search says so, with a Retry, instead of "No matches"', async () => {
    // The third instance of this class in this file's component: the conversation list got
    // `listError` (#444) and the archived list got `archivedError` (#445). Without this, the deploy
    // cascade the migration itself warns about — every search 500s until the migration is applied —
    // renders as a friendly, entirely believable "nothing was said about this".
    searchStatus = 500
    renderChat()

    await search('carousel')

    expect(await screen.findByText(/Couldn’t search your chats/)).toBeInTheDocument()
    expect(screen.queryByText('No matches in this workspace.')).toBeNull()

    // Retry re-fires for the same query once the endpoint recovers.
    searchStatus = 200
    searchResults = [result()]
    const before = searchCalls().length
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(searchCalls().length).toBeGreaterThan(before), { timeout: 2000 })
    expect(await screen.findByText('Q3 campaign')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t search your chats/)).toBeNull()
  })

  it('a genuine no-match still reads as a no-match', async () => {
    searchResults = []
    renderChat()

    await search('nothingmatchesthis')

    expect(await screen.findByText('No matches in this workspace.')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t search your chats/)).toBeNull()
  })
})

describe('chat search — an armed jump belongs to ONE conversation', () => {
  it('REGRESSION — switching to a DIFFERENT chat mid-selection drops the arm instead of misfiring', async () => {
    // Isolates the conversation-scoping specifically. `handleNewChat` clears the arm outright, so New
    // Chat cannot distinguish the two fixes — a plain switcher-row switch does NOT clear it, so this
    // is the path where a message-id-only arm gets consumed against the wrong conversation's DOM and
    // claims the match is "older than the messages loaded" in a chat unrelated to the search.
    conversationList = [
      { id: 'conv-b', title: 'Other chat', created_at: '2026-07-25T00:00:00Z', canReply: true },
    ]
    searchResults = [result({ messageId: 'msg-not-loaded' })]
    messages = [] // the target is deliberately absent, so the note WOULD fire if consumed
    renderChat()
    await search('carousel')

    let release: (() => void) | null = null
    messagesGate = new Promise<void>((r) => { release = r })

    fireEvent.click(await screen.findByText('Q3 campaign'))
    // A plain switch to another chat while the search-triggered one is still loading.
    openSwitcher()
    fireEvent.click(await screen.findByText('Other chat'))
    release!()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
    expect(screen.getByRole('button', { name: /Online/ })).toHaveTextContent('Other chat')
  })

  it('New Chat mid-selection also drops it (covered by the same scoping check)', async () => {
    searchResults = [result({ messageId: 'msg-not-loaded' })]
    messages = []
    renderChat()
    await search('carousel')

    let release: (() => void) | null = null
    messagesGate = new Promise<void>((r) => { release = r })

    fireEvent.click(await screen.findByText('Q3 campaign'))
    fireEvent.click(screen.getByTitle('New Chat'))
    release!()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
    expect(await screen.findByText(/Find trending articles about/)).toBeInTheDocument()
  })

  it('REGRESSION — a title-only hit in the SAME chat clears a message arm (KTD8)', async () => {
    // Both hits are in the SAME conversation, so the conversation-scoping cannot save us — only
    // arming unconditionally (null clears) does. KTD8: the match WAS the title, so there is nothing
    // missing and the panel must stay silent rather than claim the match is out of window.
    searchResults = [
      result({ messageId: 'msg-not-loaded', title: 'Message hit' }),
      result({ messageId: null, title: 'Title hit' }),
    ]
    messages = []
    renderChat()
    await search('carousel')

    fireEvent.click(await screen.findByText('Message hit'))
    openSwitcher()
    fireEvent.click(await screen.findByText('Title hit'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })

    expect(screen.queryByText(/older than the messages loaded/)).toBeNull()
  })
})
