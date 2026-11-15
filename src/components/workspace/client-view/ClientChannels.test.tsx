import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { routerMockState, routerPush, routerReplace } from '../__tests__/fixtures/router-mock'

vi.mock('next/navigation', async () => (await import('../__tests__/fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const view = vi.hoisted(() => ({ ownBrand: false }))
vi.mock('./ClientViewProvider', () => ({
  useClientView: () => ({ workspaceId: 'ws-1', workspaceName: 'Pandan Lane', canReview: true, ownBrand: view.ownBrand, refreshCounts: vi.fn() }),
}))

import { toast } from 'sonner'
import { ClientChannels } from './ClientChannels'
import { NEEDS_RECONNECT_COPY } from './channel-state'

const fetchMock = vi.fn()
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const CONNECTIONS = [
  { platform: 'instagram', connected: true, connected_at: new Date(2026, 9, 1, 9).toISOString(), platform_username: 'pandanlane' },
  { platform: 'facebook', connected: false, connected_at: null, platform_username: 'Pandan Lane SG' },
  { platform: 'linkedin', connected: false, connected_at: null, platform_username: null },
]

function routes(list: unknown = { success: true, connections: CONNECTIONS }, status = 200) {
  fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
    if (input === '/api/w/ws-1/connectors/social' && !init?.method) return json(list, status)
    if (input === '/api/w/ws-1/connectors/social/connect') return json({ auth_url: 'https://pfm.example/auth', platform: 'tiktok' })
    return json({}, 404)
  })
}

beforeEach(() => {
  routerMockState.reset('/w/ws-1/channels')
  routerReplace.mockClear()
  fetchMock.mockReset()
  vi.mocked(toast.success).mockReset()
  vi.mocked(toast.error).mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ClientChannels', () => {
  it('lists connected channels first (signed out on top), then tiles to add the rest', async () => {
    routes()
    render(<ClientChannels />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Connected Channels')
    const connected = await screen.findByRole('list', { name: 'Connected channels' })
    const cards = within(connected).getAllByRole('listitem')
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual(['channel-facebook', 'channel-instagram'])

    expect(within(cards[0]).getByText(NEEDS_RECONNECT_COPY)).toBeInTheDocument()
    expect(within(cards[0]).getByText('Signed out')).toBeInTheDocument()
    expect(within(cards[1]).getByText('@pandanlane · connected Thu 1 Oct')).toBeInTheDocument()
    expect(within(cards[1]).getByText('Connected')).toBeInTheDocument()
    expect(within(cards[0]).getByRole('button', { name: 'Reconnect Facebook' })).toBeInTheDocument()

    const add = screen.getByRole('list', { name: 'Channels to add' })
    expect(within(add).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Connect YouTube',
      'Connect TikTok',
      'Connect X (Twitter)',
      'Connect LinkedIn',
    ])

    expect(screen.getByText(/To disconnect a channel, ask A47\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /disconnect/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/WordPress/)).not.toBeInTheDocument()
  })

  it('starts the workspace connect call from a tile and comes back to Channels', async () => {
    routes()
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, assign } })
    try {
      render(<ClientChannels />)
      fireEvent.click(await screen.findByRole('button', { name: 'Connect TikTok' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Continue to TikTok' }))

      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://pfm.example/auth'))
      const call = fetchMock.mock.calls.find(([url]) => url === '/api/w/ws-1/connectors/social/connect')
      expect(call?.[1]?.method).toBe('POST')
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({ platform: 'tiktok', returnTo: '/w/ws-1/channels' })
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('says which channel connected on the way back from sign-in, then cleans the URL', async () => {
    routerPush('/w/ws-1/channels?instagram=connected')
    routes()
    render(<ClientChannels />)

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Instagram is connected.'))
    expect(routerReplace).toHaveBeenCalledWith('/w/ws-1/channels', { scroll: false })
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('explains a failed sign-in in plain words', async () => {
    routerPush('/w/ws-1/channels?error=connection_cancelled')
    routes()
    render(<ClientChannels />)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The sign-in was cancelled. Nothing changed.'))
    expect(routerReplace).toHaveBeenCalledWith('/w/ws-1/channels', { scroll: false })
  })

  it('shows an error with Try again when the list cannot load', async () => {
    routes({ error: 'Failed to load social connections' }, 500)
    render(<ClientChannels />)
    expect(await screen.findByText("We couldn't load your channels")).toBeInTheDocument()

    routes()
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByRole('list', { name: 'Connected channels' })).toBeInTheDocument()
  })

  it('says nothing is connected yet when nothing is', async () => {
    routes({ success: true, connections: [] })
    render(<ClientChannels />)
    expect(await screen.findByText('Nothing connected yet.')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Channels to add' })).getAllByRole('button')).toHaveLength(6)
  })

  it('ENG-2116: a customer on their own brand is not told to ask A47', async () => {
    view.ownBrand = true
    routes({ success: true, connections: [] })
    render(<ClientChannels />)
    expect(await screen.findByText('You can connect or reconnect any time.')).toBeInTheDocument()
    expect(screen.queryByText(/ask A47/)).not.toBeInTheDocument()
    view.ownBrand = false
  })
})
