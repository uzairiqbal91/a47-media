/**
 * ENG-439 U16 (R25, R12) — the chat surface at phone width.
 *
 * This screen had never rendered below `lg`: release 1 shipped it `hidden lg:block`, so it has only
 * ever been laid out for a 38%-wide desktop column. It is also the screen the release's own success
 * test runs through — "I commissioned new work from my phone" happens here or nowhere.
 *
 * The behaviour that matters most is the Enter key. On a soft keyboard Enter IS the newline key:
 * it is where a thumb goes to start the next sentence and it carries no modifier to tell it apart.
 * Sending on it meant a two-sentence instruction fired after the first.
 */
import { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { WorkspaceProvider, useWorkspace } from '../WorkspaceProvider'
import { ChatPanel } from '../ChatPanel'
import { setPhone } from './fixtures/viewport'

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


let sendCalls: string[] = []

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
  sendCalls = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (init?.method === 'POST' && url.includes('/chat')) {
      sendCalls.push(String(init.body ?? ''))
      return new Response('', { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    if (url.includes('/conversations')) return new Response(JSON.stringify({ conversations: [] }), { status: 200 })
    if (url.includes('/messages')) return new Response(JSON.stringify({ messages: [] }), { status: 200 })
    if (url.includes('/active-runs')) return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    return new Response(JSON.stringify({}), { status: 200 })
  }))
})
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
})

function renderChat() {
  return render(
    <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
      <ChatPanel />
    </WorkspaceProvider>,
  )
}

const composer = () => screen.getByPlaceholderText(/message acme agent/i)

describe('the Enter key (R25)', () => {
  it('starts a new line on a phone rather than sending half a thought', async () => {
    renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    fireEvent.change(composer(), { target: { value: 'Write something on the DFSA rules.' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })

    // Nothing sent, and the composer keeps what was typed so the next sentence can follow it.
    expect(sendCalls).toHaveLength(0)
    expect(composer()).toHaveValue('Write something on the DFSA rules.')
  })

  it('still sends on Enter at a desk', async () => {
    setPhone(false)
    renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    fireEvent.change(composer(), { target: { value: 'Ship it' } })
    fireEvent.keyDown(composer(), { key: 'Enter' })

    await waitFor(() => expect(sendCalls.length).toBeGreaterThan(0))
  })

  it('leaves Shift+Enter alone on a desktop', async () => {
    setPhone(false)
    renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    fireEvent.change(composer(), { target: { value: 'line one' } })
    fireEvent.keyDown(composer(), { key: 'Enter', shiftKey: true })
    expect(sendCalls).toHaveLength(0)
  })

  it('sends from the arrow, which is the deliberate action on a phone', async () => {
    renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    fireEvent.change(composer(), { target: { value: 'Two sentences. Both of them.' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(sendCalls.length).toBeGreaterThan(0))
    expect(sendCalls[0]).toContain('Both of them.')
  })
})

describe('the composer at 390px (R25)', () => {
  it('gives every round control the 44px floor, and keeps the desktop size above lg', async () => {
    renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    for (const title of ['Send', /Attach an image/]) {
      const control = typeof title === 'string' ? screen.getByTitle(title) : screen.getByTitle(title)
      expect(control.className, String(title)).toContain('size-11')
      expect(control.className, String(title)).toContain('lg:size-10')
    }
    // ENG-1722 — the field is the same height as the buttons beside it: 44 px on a phone, 40 at a desk.
    expect(composer().className).toContain('py-[11px] lg:py-[9px] type-body-sm')
  })
})

describe('the conversation scrolls on its own (R25)', () => {
  it('the message list is its own scroll region, not the page', async () => {
    // Without `min-h-0` a flex child refuses to shrink past its content, and the whole page scrolls
    // instead — which on a phone takes the composer off screen while you are typing into it.
    const { container } = renderChat()
    await waitFor(() => expect(composer()).toBeInTheDocument())

    const list = container.querySelector('.flex-1.min-h-0.overflow-y-auto')
    expect(list).toBeTruthy()
  })
})

describe('leaving the chat mid-generation (KTD4)', () => {
  it('clears the pending placeholder instead of stranding it', async () => {
    // Below lg this panel now UNMOUNTS on a route change. Aborting the stream without clearing
    // `pendingGeneration` left the Feed showing "Creating content…" for the rest of the session —
    // nothing else can clear it, because the in-flight watcher's clear arm is claim-checked against
    // its own sentinel and will not touch a chat's.
    //
    // The flag is set from OUTSIDE the panel and the PROVIDER outlives the unmount. A first version
    // of this test unmounted the whole tree with the flag never set, so it read `false` either way
    // and passed with the fix deleted.
    const seen: boolean[] = []

    function Arm() {
      const { setPendingGeneration } = useWorkspace()
      useEffect(() => setPendingGeneration(true), [setPendingGeneration])
      return null
    }
    function Probe() {
      const { pendingGeneration } = useWorkspace()
      seen.push(pendingGeneration)
      return null
    }
    function Harness({ showChat }: { showChat: boolean }) {
      return (
        <WorkspaceProvider workspace={{ id: 'ws-1', name: 'Acme' } as never} stats={null} isStaffViewer={false}>
          {showChat && <ChatPanel />}
          <Arm />
          <Probe />
        </WorkspaceProvider>
      )
    }

    const { rerender } = render(<Harness showChat />)
    await waitFor(() => expect(composer()).toBeInTheDocument())
    await waitFor(() => expect(seen).toContain(true))

    rerender(<Harness showChat={false} />)

    expect(seen.at(-1), 'the pending placeholder was stranded on unmount').toBe(false)
  })
})
