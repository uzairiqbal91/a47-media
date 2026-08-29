/**
 * ENG-439 U15 (R10, R11) — reaching your previous chats from a phone.
 *
 * Nothing here is new capability: search, the active list, the archived tab, restore and New chat
 * all already existed. What a phone needed was a different CONTAINER. The desktop switcher is
 * `absolute … max-h-[300px]`, which at 390px clips the list to roughly four rows and leaves the
 * archived tab below the fold with no way to reach it.
 *
 * So the assertions below are mostly about the container and the targets, plus one that matters
 * more than it looks: the two treatments render the SAME extracted panel, so a chat reachable in
 * one is reachable in the other.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import { WorkspaceProvider } from '../WorkspaceProvider'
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


type Row = Record<string, unknown>
let activeList: Row[] = []
let archivedList: Row[] = []

function conv(over: Row = {}): Row {
  return {
    id: 'conv-a', title: 'DFSA marketing rules', created_at: '2026-08-20T00:00:00Z',
    canReply: true, owner: { id: 'u-1', name: 'Andre T' }, archived_at: null, archivedBy: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
  Element.prototype.scrollIntoView = vi.fn()
  activeList = [conv(), conv({ id: 'conv-b', title: 'January rule changes' })]
  archivedList = [conv({ id: 'conv-z', title: 'Old thread', archived_at: '2026-08-01T00:00:00Z' })]
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/conversations')) {
      return new Response(
        JSON.stringify({ conversations: url.includes('archived=1') ? archivedList : activeList }),
        { status: 200 },
      )
    }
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

/** The conversation title in the header — the control R10 says opens the switcher. */
const titleTrigger = () => screen.getAllByRole('button').find((b) => /Acme Agent|DFSA|January/.test(b.textContent ?? ''))!

describe('opening the switcher from the title (R10)', () => {
  it('opens a sheet on a phone, not the clipped dropdown', async () => {
    renderChat()
    fireEvent.click(titleTrigger())
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(screen.getByRole('dialog')).toHaveTextContent(/Chats with this client/i)
  })

  it('opens the dropdown on desktop, and no sheet', async () => {
    setPhone(false)
    renderChat()
    fireEvent.click(titleTrigger())
    await waitFor(() => expect(screen.getByPlaceholderText(/search chats/i)).toBeInTheDocument())
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('what the sheet carries (R11)', () => {
  it('offers search, both lists and New chat — the same capabilities as desktop', async () => {
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')

    expect(within(sheet).getByPlaceholderText(/search chats/i)).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /^active$/i })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /^archived$/i })).toBeInTheDocument()
    await waitFor(() => expect(within(sheet).getByText('January rule changes')).toBeInTheDocument())
  })

  it('reaches the archived list, which the clipped dropdown put below the fold', async () => {
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')

    fireEvent.click(within(sheet).getByRole('button', { name: /^archived$/i }))
    await waitFor(() => expect(within(sheet).getByText('Old thread')).toBeInTheDocument())
    expect(within(sheet).getByRole('button', { name: /restore chat/i })).toBeInTheDocument()
  })

  it('loads the conversation you pick', async () => {
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')
    await waitFor(() => expect(within(sheet).getByText('January rule changes')).toBeInTheDocument())

    fireEvent.click(within(sheet).getByText('January rule changes'))

    await waitFor(() =>
      expect(
        (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.some(([u]) =>
          String(u).includes('conv-b') && String(u).includes('/messages'),
        ),
      ).toBe(true),
    )
  })
})

describe('thumb targets and the keyboard (R11)', () => {
  it('gives every conversation row the 44px floor', async () => {
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')
    await waitFor(() => expect(within(sheet).getByText('January rule changes')).toBeInTheDocument())

    const row = within(sheet).getByText('January rule changes').closest('button')
    expect(row?.className).toContain('min-h-[44px]')
  })

  it('the archive control is a real target, not a 24px hover-reveal', async () => {
    // Two desktop assumptions in one control: 24px is under the 44px floor, and `opacity-0` until
    // hover means a touch screen — which has no hover — never reveals it at all. An earlier commit
    // claimed to have fixed this; its replacement matched nothing and the control stayed invisible.
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: /^archived$/i }))
    const restore = await within(sheet).findByRole('button', { name: /restore chat/i })

    expect(restore.className, 'below the 44px floor').toContain('h-11 w-11')
    expect(restore.className, 'nothing on a phone reveals it').toContain('opacity-100')
    // An UNPREFIXED `opacity-0` is the bug; `lg:opacity-0` is the kept desktop behaviour.
    expect(
      /(^|\s)opacity-0(\s|$)/.test(restore.className),
      'hidden on touch with no hover to reveal it',
    ).toBe(false)
    // And the desktop treatment is still there rather than traded away.
    expect(restore.className).toContain('lg:h-6')
    expect(restore.className).toContain('lg:opacity-0')
  })

  it('does not grab focus into the search field when the sheet opens', async () => {
    // The same trap the reject sheet had: an autofocused field raises the on-screen keyboard over
    // the list the operator opened the sheet to read.
    renderChat()
    fireEvent.click(titleTrigger())
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByPlaceholderText(/search chats/i)).not.toHaveFocus()
  })
})
