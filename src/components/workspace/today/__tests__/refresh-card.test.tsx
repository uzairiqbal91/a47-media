/**
 * ENG-1072 — the Refresh button, the "Refreshing…" note, Approve / Skip on a refreshed story, and the
 * stories a refresh replaced (Andre, 6 Oct 2026).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { TodayCard } from '../TodayCard'
import { WORKSPACE_ID, item, plan, view } from './today-fixtures'
import type { TodayView } from '@/lib/editorial/today-view'

vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => ({ isPhone: false, isResolved: true }),
  useIsPhoneViewport: () => false,
}))

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function serve(payload: TodayView, writes: string[] = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => payload }
    writes.push(url)
    return { ok: true, status: 202, json: async () => ({ started: true, approved: true, slotAt: '2026-09-05T13:00:00.000Z', waitingFor: 'nothing' }) }
  })
  return writes
}

const waiting = item({
  id: 'fresh-1',
  position: 4,
  headline: 'Salman Khan arrives in Dubai for Beautyworld',
  execution_status: 'held',
  held_reason: 'refresh_awaiting_approval',
  created_at: '2026-09-05T11:10:00.000Z',
})
const replaced = item({
  id: 'old-1',
  position: 1,
  headline: 'Fuel prices change on Monday',
  execution_status: 'cancelled',
  decision: 'drop',
  material: { replaced_by_refresh_at: '2026-09-05T11:10:00.000Z' } as never,
})

describe('refreshing today’s card', () => {
  it('an owner sees the button with what is left, and pressing it starts a refresh', async () => {
    const writes = serve(view({ today: { plan: plan({ status: 'confirmed' }), items: [] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const button = await screen.findByTestId('refresh-card')
    expect(screen.getByText('2 refreshes left today')).toBeTruthy()
    fireEvent.click(button)
    await waitFor(() => expect(writes).toContain(`/api/w/${WORKSPACE_ID}/today/refresh`))
  })

  it('while it runs, the card says so and the button waits', async () => {
    serve(view({ today: { plan: plan({ status: 'confirmed', refreshing_since: new Date().toISOString() }), items: [] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect((await screen.findByTestId('refresh-note')).textContent).toMatch(/^Refreshing/)
    expect((screen.getByTestId('refresh-card') as HTMLButtonElement).disabled).toBe(true)
  })

  it('a refreshed story offers Approve and Skip, not Keep / Swap / Drop; replaced ones are listed apart', async () => {
    const writes = serve(view({ today: { plan: plan({ status: 'proposed' }), items: [waiting, replaced] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const box = await screen.findByTestId('refresh-approval')
    expect(within(box).getByText(/^New since /)).toBeTruthy()
    expect(screen.queryByRole('group', { name: /What to do with “Salman Khan/ })).toBeNull()

    const replacedList = screen.getByRole('region', { name: 'Replaced by a refresh' })
    expect(within(replacedList).getByText('Fuel prices change on Monday')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Today’s picks' })?.textContent ?? '').not.toContain('Fuel prices change')

    fireEvent.click(within(box).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(writes).toContain(`/api/w/${WORKSPACE_ID}/today/items/fresh-1/approve`))
    fireEvent.click(within(box).getByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(writes).toContain(`/api/w/${WORKSPACE_ID}/today/items/fresh-1/drop`))
  })

  it('staff see no count; a past card has no button', async () => {
    serve({ ...view({ today: { plan: plan({ status: 'confirmed', context: { owner_refreshes: 2 } }), items: [] } as never }), viewerIsStaff: true })
    const { unmount } = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    expect(((await screen.findByTestId('refresh-card')) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/refreshes left today/)).toBeNull()
    unmount()
    serve(view({ historical: true, today: { plan: plan({ status: 'completed' }), items: [] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date="2026-09-04" />)
    await screen.findByText(/That day/i)
    expect(screen.queryByTestId('refresh-card')).toBeNull()
  })
})

describe('staging click-through (6 Oct)', () => {
  it('an approved refreshed story on an open card shows how it was approved, not Keep / Swap / Drop', async () => {
    const approved = item({
      id: 'fresh-2',
      position: 5,
      headline: 'UAE targets 25-fold jump in global digital connectivity',
      execution_status: 'queued',
      decision: 'keep',
      decided_by: 'u1',
      slot_time: '21:00:00',
      material: { approved_after_refresh_at: '2026-09-05T11:12:00.000Z' } as never,
    })
    serve(view({ today: { plan: plan({ status: 'proposed' }), items: [approved] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    within(await screen.findByRole('region', { name: 'Today’s picks' })).getByText('UAE targets 25-fold jump in global digital connectivity')
    expect(screen.queryByRole('group', { name: /What to do with/ })).toBeNull()
    expect(screen.getByText('Approved after the refresh.')).toBeTruthy()
  })

  it('the waiting story says it once, in the Approve box', async () => {
    serve(view({ today: { plan: plan({ status: 'proposed' }), items: [waiting] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    await screen.findByTestId('refresh-approval')
    expect(screen.queryByText(/New since your last card/)).toBeNull()
  })
})

describe('ENG-1131 — a backup standing in for a story whose article could not be opened', () => {
  const standIn = item({
    id: 'standin-1',
    position: 6,
    headline: 'SPR tetap tarikh penting PRN Melaka',
    execution_status: 'held',
    held_reason: 'refresh_awaiting_approval',
    created_at: '2026-09-05T11:10:00.000Z',
    material: { replaces_unreadable: { item_id: 'old-9', headline: 'Belanjawan 2027 tumpu daya tahan', url: 'https://www.bharian.com.my/x', at: '2026-09-05T11:10:00.000Z' } } as never,
  })

  it('says which story it replaces and why, with the same Approve / Skip', async () => {
    serve(view({ today: { plan: plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T07:00:00.000Z' }), items: [standIn] } as never }))
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const box = await screen.findByTestId('refresh-approval')
    expect(box.textContent).toContain('Replaces “Belanjawan 2027 tumpu daya tahan”, whose article couldn’t be opened.')
    expect(within(box).getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(within(box).getByRole('button', { name: 'Skip' })).toBeTruthy()
  })
})
