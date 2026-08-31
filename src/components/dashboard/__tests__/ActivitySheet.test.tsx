import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ActivitySheet } from '../ActivitySheet'

const item = { key: 'image:image-1', kind: 'generation', mediaType: 'image', createdAt: '2026-08-30T08:00:00.000Z', title: 'Your image is ready', message: 'Open it in Library', actionLabel: 'Open creation', href: '/dashboard/library', tone: 'default' }
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }) })

describe('ActivitySheet', () => {
  it('fetches only when opened, omits retired notification preferences, and marks notifications read', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ items: [item, { ...item, key: 'notification:notice-1', kind: 'notification', title: 'Welcome to A47', notificationId: 'notice-1', unread: true }], unreadCount: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ActivitySheet open={false} onOpenChange={vi.fn()} />)
    expect(fetchMock).not.toHaveBeenCalled()
    rerender(<ActivitySheet open onOpenChange={vi.fn()} />)
    expect(await screen.findByText('Your image is ready')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Notification preferences' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/notifications/mark-all-read', expect.objectContaining({ method: 'POST' })))
  })

  it('uses a modal sheet so the mobile bottom navigation is inert while activity is open', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ items: [], unreadCount: 0 })))
    render(<><button>Bottom navigation</button><ActivitySheet open onOpenChange={vi.fn()} /></>)
    const dialog = await screen.findByRole('dialog', { name: 'Activity' })
    const bottomNavigation = screen.getByText('Bottom navigation').closest('button')!
    expect(bottomNavigation.closest('[aria-hidden="true"]')).not.toBeNull()
    bottomNavigation.focus()
    await userEvent.tab()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('refreshes once after sixty visible seconds and does not refresh while hidden', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-30T10:00:00.000Z'))
    const fetchMock = vi.fn().mockResolvedValue(response({ items: [item], unreadCount: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ActivitySheet open onOpenChange={vi.fn()} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('Your image is ready')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries an initial failure with a tracked request and aborts it when the sheet closes', async () => {
    let retrySignal: AbortSignal | undefined
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'Activity unavailable' }, 500))
      .mockImplementationOnce((_url: string, init: RequestInit) => { retrySignal = init.signal as AbortSignal; return new Promise(() => {}) })
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ActivitySheet open onOpenChange={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Activity unavailable')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(retrySignal).toBeDefined())
    await act(async () => { rerender(<ActivitySheet open={false} onOpenChange={vi.fn()} />) })
    expect(retrySignal!.aborted).toBe(true)
  })

  it('preserves loaded activity after a refresh failure and offers an inline retry', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ items: [item], unreadCount: 0 })).mockResolvedValueOnce(response({ error: 'Refresh failed' }, 500)).mockResolvedValueOnce(response({ items: [item], unreadCount: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ActivitySheet open onOpenChange={vi.fn()} />)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('Your image is ready')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('Your image is ready')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Refresh failed')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await act(async () => { await Promise.resolve() })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not render a duplicate relative time when activity supplies a message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ items: [item], unreadCount: 0 })))
    render(<ActivitySheet open onOpenChange={vi.fn()} />)
    await screen.findByText('Open it in Library')
    expect(screen.getAllByText(/ago$/)).toHaveLength(1)
  })
})
