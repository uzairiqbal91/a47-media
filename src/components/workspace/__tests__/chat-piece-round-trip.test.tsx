/**
 * ENG-1002 — the round trip, driven end to end through the real provider and chat panel:
 * piece screen "Made in chat" → the chat opens that conversation at the request → the reply under it
 * carries "Open piece", which addresses the same piece.
 *
 * Each half has its own unit tests; this file exists for the handoff BETWEEN them (the request held
 * in the provider, consumed by a chat panel that was already mounted), which no unit test can see.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ChatPanel } from '../ChatPanel'
import { PieceChatLinks } from '../PieceChatLinks'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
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
const CONV = 'conv-made'
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  Element.prototype.scrollIntoView = vi.fn()
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    if (url.includes(`/conversations/${CONV}/messages`)) {
      return new Response(JSON.stringify({
        messages: [
          { id: 'msg-req', role: 'user', message_type: 'text', content: 'Make a 3-slide carousel about rain', metadata: null, isOwn: true },
          { id: 'msg-reply', role: 'agent', message_type: 'text', content: 'The carousel is in the feed.', metadata: null },
        ],
      }), { status: 200 })
    }
    if (url.includes(`/conversations/${CONV}/pieces`)) {
      return new Response(JSON.stringify({
        links: { 'msg-reply': [{ contentOutputId: 'co-1', kind: 'made', formatName: 'Instagram Carousel' }] },
      }), { status: 200 })
    }
    if (url.includes('/active-task')) return new Response(JSON.stringify({ task: null }), { status: 200 })
    if (url.includes('/conversations')) return new Response(JSON.stringify({ conversations: [] }), { status: 200 })
    throw new Error(`unexpected fetch: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const MADE_IN = {
  conversationId: CONV,
  title: 'Rain carousel chat',
  archived: false,
  canReply: true,
  messageId: 'msg-req',
}

describe('ENG-1002 — piece ↔ chat round trip', () => {
  it('"Made in chat" opens that conversation at the request, and its reply opens the same piece', async () => {
    render(
      <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <ChatPanel />
        <PieceChatLinks chatLinks={{ madeIn: MADE_IN, latestIn: null }} workspaceId={WS} pieceId="co-1" />
      </WorkspaceProvider>,
    )

    expect(screen.getByText('Made in chat:')).toBeTruthy()
    fireEvent.click(screen.getByText('Rain carousel chat'))

    // The chat loaded THAT conversation and scrolled to the request that made the piece.
    await screen.findByText('Make a 3-slide carousel about rain')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes(`/conversations/${CONV}/messages`))).toBe(true)
    // (The chat also scrolls its own end marker; the jump is the call on the request's row.)
    await waitFor(() => {
      const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[]
      expect(scrolled.map((el) => el.getAttribute?.('data-message-id'))).toContain('msg-req')
    })

    // The reply carries the way back to the piece — the desktop chat route's own piece param.
    const chip = await screen.findByText('Open piece · Instagram Carousel')
    expect(chip.closest('a')?.getAttribute('href')).toBe('/w/ws-1?piece=co-1')
  })

  it('a piece made outside chat shows no chat link at all', () => {
    render(
      <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <PieceChatLinks chatLinks={{ madeIn: null, latestIn: null }} workspaceId={WS} pieceId="co-1" />
      </WorkspaceProvider>,
    )
    expect(screen.queryByTestId('piece-chat-links')).toBeNull()
  })

  it('names a later chat that made the version on screen', () => {
    render(
      <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false}>
        <PieceChatLinks
          chatLinks={{ madeIn: MADE_IN, latestIn: { ...MADE_IN, conversationId: 'conv-later', title: 'Redo chat', messageId: null } }}
          workspaceId={WS}
          pieceId="co-1"
        />
      </WorkspaceProvider>,
    )
    expect(screen.getByText('Latest version from chat:')).toBeTruthy()
    expect(screen.getByText('Redo chat')).toBeTruthy()
  })
})
