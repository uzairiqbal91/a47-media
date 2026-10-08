import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_CALENDAR_MAX_RANGE_DAYS } from '@/lib/workspace/client-calendar'
import { fetchCalendarEntries, formatDay, formatSlot, slotFor } from './post-slot'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('post slot', () => {
  it('asks the calendar for a window the route accepts', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchCalendarEntries('ws-1', new Date(2026, 9, 7, 10))
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]), 'http://localhost')
    expect(url.pathname).toBe('/api/w/ws-1/calendar')
    const span = Date.parse(url.searchParams.get('to')!) - Date.parse(url.searchParams.get('from')!)
    expect(span).toBeGreaterThan(0)
    expect(span).toBeLessThanOrEqual(CLIENT_CALENDAR_MAX_RANGE_DAYS * 24 * 60 * 60 * 1000)
  })

  it('answers null on any failure, and keeps only well-formed entries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 400 })))
    expect(await fetchCalendarEntries('ws-1')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await fetchCalendarEntries('ws-1')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ entries: [{ contentOutputId: 'a', at: '2026-10-13T05:00:00Z', status: 'awaiting', title: 'x' }, { at: 5 }] }), { status: 200 })))
    expect(await fetchCalendarEntries('ws-1')).toEqual([{ contentOutputId: 'a', at: '2026-10-13T05:00:00Z', status: 'awaiting' }])
  })

  it('formats a slot as "Tue 13 Oct, 9:00" in local time', () => {
    const at = new Date(2026, 8, 29, 9, 5).toISOString()
    expect(formatSlot(at)).toBe('Tue 29 Sep, 9:05')
    expect(formatDay(at)).toBe('Tue 29 Sep')
    expect(formatSlot('nope')).toBe('')
    expect(slotFor([{ contentOutputId: 'a', at }], 'a')).toBe(at)
    expect(slotFor(null, 'a')).toBeNull()
  })
})
