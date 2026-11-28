import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConnectedApps, type ConnectedAppView } from '../ConnectedApps'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const chatgpt: ConnectedAppView = {
  clientId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  label: 'ChatGPT',
  claimedName: 'A47 Support',
  connectedAt: '2026-11-01T08:00:00.000Z',
  lastSignInAt: '2026-11-10T08:00:00.000Z',
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('ConnectedApps (ENG-1986)', () => {
  it('shows each app by its real name, its claimed name as unchecked, and an empty state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ apps: [chatgpt] })))
    const { unmount } = render(<ConnectedApps />)
    expect(await screen.findByText('ChatGPT')).toBeInTheDocument()
    expect(screen.getByText('Calls itself “A47 Support”. Not checked by A47.')).toBeInTheDocument()
    expect(screen.getByText(/Connected Nov 1, 2026 · Last signed in Nov 10, 2026/)).toBeInTheDocument()
    unmount()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ apps: [] })))
    render(<ConnectedApps />)
    expect(await screen.findByText(/No apps are connected/)).toBeInTheDocument()
  })

  it('asks first, then disconnects and removes the app', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ apps: [chatgpt] }))
      .mockResolvedValueOnce(response({ disconnected: true, revoked: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedApps />)

    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect ChatGPT' }))
    expect(screen.getByText(/stops working with your account within an hour/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep connected' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByRole('button', { name: 'Disconnect ChatGPT' }))
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect app' }))
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/connected-apps/${chatgpt.clientId}`, { method: 'DELETE' })
    expect(await screen.findByText(/No apps are connected/)).toBeInTheDocument()
    expect(screen.getByText('ChatGPT disconnected. It stops working within an hour.')).toBeInTheDocument()
  })

  it('keeps the app and says so when the disconnect fails', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response({ apps: [chatgpt] }))
      .mockResolvedValueOnce(response({ error: 'x' }, 500)))
    render(<ConnectedApps />)
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect ChatGPT' }))
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect app' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t disconnect this app.')
    expect(screen.getByText('ChatGPT')).toBeInTheDocument()
  })

  it('offers a retry when the list fails to load', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'x' }, 500))
      .mockResolvedValueOnce(response({ apps: [chatgpt] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedApps />)
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('ChatGPT')).toBeInTheDocument()
  })

  it('staff mode (ENG-2103): shows the given person\'s apps without a fetch and disconnects through the staff route', async () => {
    const personId = '33333333-3333-4333-8333-333333333333'
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ disconnected: true, revoked: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectedApps staff={{ publisherId: personId, email: 'person@example.com', initialApps: [chatgpt] }} />)

    expect(screen.getByText('Connected apps for person@example.com')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect ChatGPT' }))
    expect(screen.getByText(/stops working with this person’s account within an hour/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect app' }))
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/mission-control/connected-apps/${personId}/${chatgpt.clientId}`, { method: 'DELETE' })
    expect(await screen.findByText('This person has no connected apps.')).toBeInTheDocument()
  })
})
