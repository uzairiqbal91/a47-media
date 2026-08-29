/**
 * ENG-439 U5 (R1, R6, R12) — what each route renders on a phone.
 *
 * The routing decision this proves (KTD11): Chat and Feed are two ROUTES, not two views of one.
 * `/w/[id]` is the chat and shows only the chat below `lg`; `/w/[id]/library` is the feed, and it
 * already passes no `conversationId`, so it reads the workspace's whole feed rather than one
 * conversation's.
 *
 * That ordering is load-bearing. Unmounting the chat on a phone is only safe BECAUSE the phone's
 * feed no longer depends on `activeConversationId` — which nothing but ChatPanel ever sets. Doing
 * the unmount first would have emptied the feed for anyone who opened it without chatting.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { ChatPanelWrapper } from '../ChatPanelWrapper'
import { setPhone } from './fixtures/viewport'

let pathname = '/w/ws-1'
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

/** ChatPanel is the thing that must not mount — a marker is enough, and it keeps the test off
 *  ChatPanel's own large dependency graph. */
const chatMounted = vi.fn()
vi.mock('../ChatPanel', () => ({
  ChatPanel: () => {
    chatMounted()
    return <div data-testid="chat-panel">chat</div>
  },
}))


beforeEach(() => {
  vi.clearAllMocks()
  pathname = '/w/ws-1'
})
afterEach(() => {
  setPhone(false)
})

describe('the chat route on a phone (R1)', () => {
  it('mounts the chat and gives it the whole row', async () => {
    setPhone(true)
    const { container } = render(<ChatPanelWrapper workspaceId="ws-1" />)

    await waitFor(() => expect(screen.getByTestId('chat-panel')).toBeInTheDocument())
    // `flex-1`, not the desktop column's percentage width — the chat IS the screen here.
    expect(container.querySelector('.flex-1')).toBeTruthy()
    expect(container.innerHTML).not.toContain('lg:block')
  })
})

describe('every other route on a phone (R12)', () => {
  it('does not mount the chat at all — not hidden, absent', async () => {
    // Two distinctions in one assertion. First, a `lg:`-hidden chat still fetches its conversation
    // list and polls for active tasks on every phone visit — asserting the component's ABSENCE is
    // what separates "not painted" from "not loaded". Second, `chatMounted` records every mount
    // that ever happened, including a transient one: `isPhone` reads false until the effect runs,
    // so a gate on it alone would mount the chat for one frame before correcting itself. Waiting
    // and then asserting the call COUNT is zero catches that frame, which querying the DOM after
    // the fact would not.
    setPhone(true)
    pathname = '/w/ws-1/library'
    render(<ChatPanelWrapper workspaceId="ws-1" />)

    await new Promise((r) => setTimeout(r, 10))
    expect(screen.queryByTestId('chat-panel')).toBeNull()
    expect(chatMounted).not.toHaveBeenCalled()
  })
})

describe('the first render, before the viewport is known', () => {
  it('still reserves the desktop column so the page does not jump when it resolves', () => {
    setPhone(false)
    const { container } = render(<ChatPanelWrapper workspaceId="ws-1" />)
    const reserved = container.querySelector('.lg\\:block')
    expect(reserved).toBeTruthy()
    expect((reserved as HTMLElement).style.width).toMatch(/%$/)
  })
})

describe('desktop is untouched (R5)', () => {
  it('mounts the chat in a resizable column', async () => {
    setPhone(false)
    const { container } = render(<ChatPanelWrapper workspaceId="ws-1" />)

    await waitFor(() => expect(screen.getByTestId('chat-panel')).toBeInTheDocument())
    expect(container.querySelector('[role="separator"]')).toBeTruthy()
  })

  it('keeps the chat mounted on a non-chat tab, hidden by CSS', async () => {
    // Unmounting here would lose conversation state and abort an in-flight SSE stream — the reason
    // the wrapper exists. Only the phone branch unmounts.
    setPhone(false)
    pathname = '/w/ws-1/library'
    render(<ChatPanelWrapper workspaceId="ws-1" />)

    await waitFor(() => expect(chatMounted).toHaveBeenCalled())
  })
})
