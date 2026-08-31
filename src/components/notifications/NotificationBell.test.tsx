import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationBell } from './NotificationBell'

const callbacks: Record<string, (payload: { new: NotificationRecord }) => void> = {}
const removeChannel = vi.fn()
const unsubscribe = vi.fn()
const setAuth = vi.fn()
const onAuthStateChange = vi.fn()
let authStateCallback: ((event: string, session?: { access_token?: string }) => void) | null = null

type NotificationRecord = {
  id: string
  publisher_id: string
  type: string
  title: string
  message: string
  related_run_id: string | null
  related_automation_id: string | null
  preview_data: Record<string, never>
  is_read: boolean
  created_at: string
}

const channel = {
  on: vi.fn((_: string, config: { event: string }, callback: (payload: { new: NotificationRecord }) => void) => {
    callbacks[config.event] = callback
    return channel
  }),
  subscribe: vi.fn((_callback?: (status: string) => void) => channel),
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: vi.fn(() => channel),
    removeChannel,
    realtime: { setAuth },
    auth: { onAuthStateChange },
  }),
}))

function response(notifications: NotificationRecord[], unreadCount: number) {
  return {
    ok: true,
    json: async () => ({ notifications, unread_count: unreadCount }),
  } as Response
}

const initialNotification: NotificationRecord = {
  id: 'existing',
  publisher_id: 'publisher-1',
  type: 'system',
  title: 'Existing notification',
  message: 'Already there',
  related_run_id: null,
  related_automation_id: null,
  preview_data: {},
  is_read: false,
  created_at: '2026-08-25T00:00:00.000Z',
}

beforeEach(() => {
  Object.keys(callbacks).forEach((key) => delete callbacks[key])
  channel.on.mockClear()
  channel.subscribe.mockClear()
  removeChannel.mockClear()
  unsubscribe.mockClear()
  setAuth.mockClear()
  onAuthStateChange.mockImplementation((callback) => {
    authStateCallback = callback
    return { data: { subscription: { unsubscribe } } }
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([initialNotification], 1)))
})

describe('NotificationBell', () => {
  it('subscribes once for its user and removes the listener when that user changes', async () => {
    const { rerender, unmount } = render(<NotificationBell userId="publisher-1" />)

    await waitFor(() => expect(channel.subscribe).toHaveBeenCalledTimes(1))
    expect(channel.on).toHaveBeenCalledWith(
      'postgres_changes',
      expect.objectContaining({
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: 'publisher_id=eq.publisher-1',
      }),
      expect.any(Function),
    )

    rerender(<NotificationBell userId="publisher-2" />)

    await waitFor(() => expect(removeChannel).toHaveBeenCalledTimes(1))
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(channel.subscribe).toHaveBeenCalledTimes(2)

    unmount()
    expect(removeChannel).toHaveBeenCalledTimes(2)
    expect(unsubscribe).toHaveBeenCalledTimes(2)
  })

  it('reconciles the bell after notification inserts and updates', async () => {
    render(<NotificationBell userId="publisher-1" />)
    await waitFor(() => expect(callbacks.INSERT).toBeTypeOf('function'))

    const newNotification = {
      ...initialNotification,
      id: 'new-notification',
      title: 'A new notification',
      created_at: '2026-08-25T00:01:00.000Z',
    }
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      response([newNotification, initialNotification], 2),
    )

    await act(async () => callbacks.INSERT({ new: newNotification }))

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
    await screen.findByText('2')

    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      response([{ ...newNotification, is_read: true }, initialNotification], 1),
    )
    await act(async () => callbacks.UPDATE({ new: { ...newNotification, is_read: true } }))

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(3))
    await screen.findByText('1')
  })

  it('reconciles after the realtime connection drops and rejoins', async () => {
    // The 60s poll was the safety net for a dropped socket, and it is gone. Realtime does not
    // replay `postgres_changes` missed while it was down, and visibility/focus only fire if the
    // operator leaves and returns — so without this a notification raised during a blip is lost
    // for the rest of the session on a dashboard someone is actively watching.
    render(<NotificationBell userId="publisher-1" />)
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))
    const onStatus = channel.subscribe.mock.calls[0][0] as (status: string) => void
    expect(onStatus, 'subscribe() was given no status callback').toBeTypeOf('function')

    // The initial join is already covered by the mount fetch — it must not double it.
    await act(async () => onStatus('SUBSCRIBED'))
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)

    // The socket drops and comes back. Anything raised in between exists only in the database.
    await act(async () => onStatus('CHANNEL_ERROR'))
    await act(async () => onStatus('SUBSCRIBED'))

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
  })

  it('reconciles once when a hidden tab becomes visible or receives focus', async () => {
    render(<NotificationBell userId="publisher-1" />)
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1))

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2))
  })

  it('clears the bell and invalidates its active listener on sign-out', async () => {
    render(<NotificationBell userId="publisher-1" />)
    await screen.findByText('1')

    act(() => authStateCallback?.('SIGNED_OUT'))

    expect(removeChannel).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('1')).not.toBeInTheDocument())
  })

  it('does not report a console error when a background refresh loses the connection', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    render(<NotificationBell userId="publisher-1" />)

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/notifications?limit=10',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ))
    await Promise.resolve()

    expect(consoleError).not.toHaveBeenCalled()
  })
})
