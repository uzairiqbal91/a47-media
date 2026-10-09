/**
 * ENG-1213 — the first message typed right after a workspace opens is never lost.
 *
 * Seen on staging and production (9–10 Oct): open Chat + Feed, type within the first seconds, press
 * Enter — the panel comes back as an empty new chat, and the message has no row and no run. Waiting
 * 5–8 s first and the same message is kept.
 *
 * The panel's own load cannot do this: entry lands on a fresh chat (ENG-118) and nothing loaded
 * later selects a conversation, which the first test below pins. What does lose the message is the
 * panel being RESET under the operator — remounted with the shell, or the tab reloaded — because
 * the typed text and the just-sent message lived only in the component's memory, and unmounting
 * aborts the send. These tests drive that reset (unmount + a fresh mount, which is all a reset is
 * from the panel's side) and assert the words survive it, and that re-sending them cannot open a
 * second turn.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
import { ChatPanel } from '../ChatPanel'
import { chatComposerStorageKey } from '../chat-composer-storage'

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
const NEW_CONV = '11111111-2222-4333-8444-555555555555'

/** How the next `/chat` POST answers: hang (in flight, not accepted yet) or accept with a task. */
let chatMode: 'hang' | 'accept' = 'hang'
/** Resolves the switcher's first conversation-list fetch — the "late load" of the race. */
let releaseList: (() => void) | null = null
let fetchMock: ReturnType<typeof vi.fn>

const chatBodies = () => fetchMock.mock.calls
  .filter(([u]) => String(u).endsWith(`/api/agent/${WS}/chat`))
  .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>)

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  chatMode = 'hang'
  releaseList = null
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }))
    if (url.endsWith(`/api/agent/${WS}/chat`)) {
      if (chatMode === 'hang') {
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      }
      return new Response(new ReadableStream({ start() {} }), {
        status: 200,
        headers: {
          'content-type': 'text/event-stream',
          'x-a47-agent-task-id': 'task-1',
          'x-a47-conversation-id': NEW_CONV,
        },
      })
    }
    if (url.includes('/active-task')) return new Response(JSON.stringify({ task: null }))
    if (url.includes('/pieces')) return new Response(JSON.stringify({ links: {} }))
    if (url.includes('/messages')) return new Response(JSON.stringify({ messages: [] }))
    if (url.includes('/conversations')) {
      if (!releaseList) {
        await new Promise<void>((resolve) => { releaseList = resolve })
      }
      return new Response(JSON.stringify({
        conversations: [{ id: 'old-conv', title: 'An old test chat', created_at: '2026-10-08T12:06:48Z', canReply: true }],
      }))
    }
    return new Response('{}')
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

function mountPanel() {
  return render(
    <WorkspaceProvider workspace={{ id: WS, name: 'Acme' } as never} stats={null} isStaffViewer={false} isExternalUser={false}>
      <ChatPanel />
    </WorkspaceProvider>,
  )
}

const composer = () => screen.getByPlaceholderText('Message Acme agent...') as HTMLTextAreaElement

async function flush(ms = 20) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
}

describe('ENG-1213 — the first chat message after opening a workspace', () => {
  it('a send while the panel is still loading stays in the chat on screen, and the late load changes nothing', async () => {
    mountPanel()
    fireEvent.change(composer(), { target: { value: 'Make a roundup reel' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()

    // The late list load lands AFTER the send.
    await act(async () => { releaseList?.() })
    await flush()

    expect(screen.getByText('Make a roundup reel')).toBeInTheDocument()
    // Sent into the fresh chat the panel shows — not into the old conversation the list returned.
    expect(chatBodies()).toHaveLength(1)
    expect(chatBodies()[0].conversation_id).toBeUndefined()
    expect(screen.queryByText('An old test chat')).toBeNull()
  })

  it('text typed before the panel is reset is back in the box after it', async () => {
    const first = mountPanel()
    fireEvent.change(composer(), { target: { value: 'half-typed first request' } })
    first.unmount()

    mountPanel()
    expect(composer().value).toBe('half-typed first request')
  })

  it('a message sent just before the reset comes back, and re-sending it reuses the same request id', async () => {
    const first = mountPanel()
    fireEvent.change(composer(), { target: { value: 'Make a roundup reel of these two stories' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    expect(chatBodies()).toHaveLength(1)
    const firstId = chatBodies()[0].clientRequestId

    // The panel is reset while that send is still in flight — unmounting aborts it.
    first.unmount()

    mountPanel()
    expect(composer().value).toBe('Make a roundup reel of these two stories')

    chatMode = 'accept'
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    expect(chatBodies()).toHaveLength(2)
    // Same id: if the first attempt did reach the server, this resolves to that turn, not a second.
    expect(chatBodies()[1].clientRequestId).toBe(firstId)
    expect(chatBodies()[1].message).toBe('Make a roundup reel of these two stories')
  })

  it('once the server has accepted a message, a reset does not put it back (no double send)', async () => {
    chatMode = 'accept'
    const first = mountPanel()
    fireEvent.change(composer(), { target: { value: 'Make one carousel' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await waitFor(() => expect(window.sessionStorage.getItem(chatComposerStorageKey(WS))).toBeNull())
    first.unmount()

    mountPanel()
    expect(composer().value).toBe('')
  })

  it('a message sent in an opened chat, then reset, keeps its id when re-sent from the fresh chat the reset lands on', async () => {
    const first = mountPanel()
    await act(async () => { releaseList?.() })
    await flush()
    fireEvent.click(screen.getAllByText('Acme Agent')[0])
    fireEvent.click(await screen.findByText('An old test chat'))
    await flush()
    fireEvent.change(composer(), { target: { value: 'Follow-up in the old chat' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    const firstId = chatBodies()[0].clientRequestId
    expect(chatBodies()[0].conversation_id).toBe('old-conv')
    first.unmount()

    mountPanel()
    expect(composer().value).toBe('Follow-up in the old chat')
    chatMode = 'accept'
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    // No conversation named: the server resolves a known id back to its own turn and conversation.
    expect(chatBodies()[1].conversation_id).toBeUndefined()
    expect(chatBodies()[1].clientRequestId).toBe(firstId)
  })

  it('New chat pressed while a send is still in flight puts the words back in the box', async () => {
    mountPanel()
    fireEvent.change(composer(), { target: { value: 'Do not drop me' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    expect(composer().value).toBe('')

    fireEvent.click(screen.getByTitle('New Chat'))
    await flush()
    expect(composer().value).toBe('Do not drop me')
  })

  it('a restored message re-sent into a different conversation gets a fresh request id', async () => {
    const first = mountPanel()
    fireEvent.change(composer(), { target: { value: 'Same words' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()
    const firstId = chatBodies()[0].clientRequestId
    first.unmount()

    mountPanel()
    await act(async () => { releaseList?.() })
    await flush()
    // Open the old conversation from the switcher, then send the restored words there.
    fireEvent.click(screen.getAllByText('Acme Agent')[0])
    fireEvent.click(await screen.findByText('An old test chat'))
    await flush()
    chatMode = 'accept'
    fireEvent.keyDown(composer(), { key: 'Enter' })
    await flush()

    const last = chatBodies().at(-1)!
    expect(last.conversation_id).toBe('old-conv')
    expect(last.clientRequestId).not.toBe(firstId)
  })
})
