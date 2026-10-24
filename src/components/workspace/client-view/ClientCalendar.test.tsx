import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import type { ClientCalendarResponse } from '@/lib/workspace/client-calendar'
import { routerMockState, routerReplace } from '../__tests__/fixtures/router-mock'

vi.mock('next/navigation', async () => (await import('../__tests__/fixtures/router-mock')).makeRouterMock())
vi.mock('./ClientViewProvider', () => ({
  useClientView: () => ({ workspaceId: 'ws-1', workspaceName: 'Pandan Lane', canReview: true, refreshCounts: vi.fn() }),
}))

import { ClientCalendar } from './ClientCalendar'

// Wednesday 7 October 2026, local time: the week on screen is Mon 5 to Sun 11 October.
const NOW = new Date(2026, 9, 7, 10, 0)
const local = (day: number, hour: number) => new Date(2026, 9, day, hour, 0).toISOString()

function calendar(overrides: Partial<ClientCalendarResponse> = {}): ClientCalendarResponse {
  return {
    range: { from: local(5, 0), to: local(12, 0) },
    postingTimes: { timezone: 'Asia/Dubai', slotTimes: ['09:00', '13:00'], paused: false },
    entries: [
      {
        key: 'item:a', contentOutputId: 'out-a', at: local(6, 9), status: 'awaiting',
        title: 'Oat cold brew launch', thumbnailUrl: 'https://cdn.example/a.png', platform: 'instagram', postUrl: null,
      },
      {
        key: 'item:b', contentOutputId: null, at: local(8, 13), status: 'planned',
        title: 'Black can restock', thumbnailUrl: null, platform: 'instagram', postUrl: null,
      },
    ],
    truncated: false,
    ...overrides,
  }
}

const fetchMock = vi.fn()

function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  routerMockState.reset('/w/ws-1/calendar')
  fetchMock.mockReset()
  // Anything not answered by a test stays loading, so a navigation never hits an undefined response.
  fetchMock.mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ClientCalendar', () => {
  it('fetches this week and renders its posts', async () => {
    respond(calendar())
    render(<ClientCalendar />)

    const week = await screen.findByTestId('calendar-week')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Your week in review')

    const url = new URL(fetchMock.mock.calls[0][0] as string, 'http://localhost')
    expect(url.pathname).toBe('/api/w/ws-1/calendar')
    expect(url.searchParams.get('from')).toBe(local(5, 0))
    expect(url.searchParams.get('to')).toBe(local(12, 0))

    const link = within(week).getByRole('link', { name: /Oat cold brew launch, Awaiting approval/ })
    expect(link).toHaveAttribute('href', '/w/ws-1/approvals/out-a?from=calendar')
    expect(within(week).getByText('9:00 · Instagram')).toBeInTheDocument()
    // A planned post has no piece yet, so it is not a link.
    expect(within(week).getByText('Black can restock').closest('a')).toBeNull()

    expect(screen.getByText('Posts go out at 9:00, 13:00 (Asia/Dubai).')).toBeInTheDocument()
  })

  it('switches to the month view through the URL', async () => {
    respond(calendar())
    const { rerender } = render(<ClientCalendar />)
    await screen.findByTestId('calendar-week')

    respond(calendar({ range: { from: new Date(2026, 9, 1).toISOString(), to: new Date(2026, 10, 1).toISOString() } }))
    fireEvent.click(screen.getByRole('button', { name: 'Month' }))
    expect(routerReplace).toHaveBeenLastCalledWith('/w/ws-1/calendar?view=month&date=2026-10-07', { scroll: false })
    rerender(<ClientCalendar />)

    const month = await screen.findByTestId('calendar-month')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Your \S+ in review$/)
    expect(screen.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(month).getByRole('link', { name: /Oat cold brew launch/ })).toBeInTheDocument()

    const url = new URL(fetchMock.mock.calls[1][0] as string, 'http://localhost')
    expect(url.searchParams.get('from')).toBe(new Date(2026, 9, 1).toISOString())
    expect(url.searchParams.get('to')).toBe(new Date(2026, 10, 1).toISOString())
  })

  it('sends "+N more" to that week', async () => {
    act(() => routerReplace('/w/ws-1/calendar?view=month&date=2026-10-01'))
    const busy = [1, 2, 3].map((n) => ({
      key: `item:${n}`, contentOutputId: `out-${n}`, at: local(14, 8 + n), status: 'scheduled' as const,
      title: `Post ${n}`, thumbnailUrl: null, platform: 'instagram', postUrl: null,
    }))
    respond(calendar({ entries: busy }))
    render(<ClientCalendar />)

    const month = await screen.findByTestId('calendar-month')
    fireEvent.click(within(month).getByRole('button', { name: '+1 more' }))
    expect(routerReplace).toHaveBeenLastCalledWith('/w/ws-1/calendar?view=week&date=2026-10-14', { scroll: false })
  })

  it('moves a week with the arrows', async () => {
    respond(calendar())
    render(<ClientCalendar />)
    await screen.findByTestId('calendar-week')
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(routerReplace).toHaveBeenLastCalledWith('/w/ws-1/calendar?view=week&date=2026-10-12', { scroll: false })
  })

  it('shows the empty state', async () => {
    respond(calendar({ entries: [] }))
    render(<ClientCalendar />)
    expect(await screen.findByText('Nothing planned this week')).toBeInTheDocument()
    expect(screen.getByText('Your editor-in-chief plans posts a week ahead.')).toBeInTheDocument()
  })

  it('says when posting is paused', async () => {
    respond(calendar({ postingTimes: { timezone: 'Asia/Dubai', slotTimes: ['09:00'], paused: true } }))
    render(<ClientCalendar />)
    expect(await screen.findByText('Posting is paused.')).toBeInTheDocument()
  })

  it('shows an error and retries', async () => {
    respond({ error: 'nope' }, 500)
    render(<ClientCalendar />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t load the calendar')

    respond(calendar())
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await screen.findByTestId('calendar-week')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows a skeleton while loading', async () => {
    render(<ClientCalendar />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByLabelText('Loading the calendar')).toHaveAttribute('aria-busy', 'true')
  })

  it('ENG-588: renews the thumbnail links quietly — no skeleton, and a failed read keeps the calendar', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    const thumb = (exp: number, salt: string) => {
      const payload = btoa(JSON.stringify({ exp })).replace(/=+$/, '')
      return `https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=eyJhbGciOiJIUzI1NiJ9.${payload}.${salt}`
    }
    const now = Math.floor(NOW.getTime() / 1000)
    const dying = thumb(now + 240, 'old')
    const renewed = thumb(now + 3600, 'new')
    const withThumb = (url: string) => calendar({ entries: [{ ...calendar().entries[0], thumbnailUrl: url }] })
    const thumbSrcs = (week: HTMLElement) => Array.from(week.querySelectorAll('img')).map((img) => img.getAttribute('src'))

    respond(withThumb(dying))
    render(<ClientCalendar />)
    const week = await screen.findByTestId('calendar-week')
    expect(thumbSrcs(week)).toContain(dying)

    // The link is in its last five minutes: returning to the tab reads the window again. It fails.
    respond({ error: 'down' }, 500)
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(screen.getByTestId('calendar-week')).toBeInTheDocument()
    expect(screen.queryByLabelText('Loading the calendar')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    // Half a minute later it tries again, and the new link replaces the old one in place.
    respond(withThumb(renewed))
    vi.setSystemTime(new Date(NOW.getTime() + 31_000))
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(thumbSrcs(screen.getByTestId('calendar-week'))).toContain(renewed))
    expect(screen.queryByLabelText('Loading the calendar')).toBeNull()
    vi.unstubAllEnvs()
  })
})
