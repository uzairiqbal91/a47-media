/**
 * ENG-1070 — "can this website be trusted?" on the Today card (Andre, 6 Oct 2026): asked under a
 * story no news outlet carried, one click per site, and the story says it is held until answered.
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

function serve(payload: TodayView, writes: { url: string; body: unknown }[] = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => payload }
    writes.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
    return { ok: true, status: 200, json: async () => ({ released: 1, dropped: 0, updated: 1 }) }
  })
  return writes
}

const webPick = item({
  id: 'pick-web',
  position: 1,
  headline: 'Snoopy Beats returns to Fujairah this Halloween',
  reason: 'Two of the accounts you watch posted it.',
  sources: [
    { title: 'Snoopy Beats is back', url: 'https://www.dubaiweek.ae/x', publisher: 'Dubai Week' },
    { title: 'Snoopy Beats this Halloween', url: 'https://www.sheerluxe.me/y', publisher: 'SheerLuxe' },
  ],
  risk_flag: true,
  risk_note: 'Waiting for you to say whether Dubai Week can be trusted before this is made.',
  material: {
    story_from: 'watch_list',
    via_web: true,
    pending_outlets: [{ host: 'dubaiweek.ae', publisher: 'Dubai Week', url: 'https://www.dubaiweek.ae/x' }],
  } as never,
})

describe('the trust prompt', () => {
  it('asks about each pending site, and the flag says the story is held until answered', async () => {
    const payload = view({ today: { plan: plan(), items: [webPick] } as never })
    serve(payload)
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const prompt = await screen.findByTestId('outlet-trust-prompt')
    expect(within(prompt).getByText('Dubai Week')).toBeTruthy()
    expect(within(prompt).getByRole('button', { name: 'Yes, trust it' })).toBeTruthy()
    expect(screen.getByText(/held until you answer below/)).toBeTruthy()
  })

  it('one click sends this site and the answer to the trust route', async () => {
    const payload = view({ today: { plan: plan(), items: [webPick] } as never })
    const writes = serve(payload)
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    const prompt = await screen.findByTestId('outlet-trust-prompt')
    fireEvent.click(within(prompt).getByRole('button', { name: 'Yes, trust it' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0]).toEqual({ url: `/api/w/${WORKSPACE_ID}/today/outlet-trust`, body: { host: 'dubaiweek.ae', trusted: true } })
  })

  it('a story with nothing pending shows no prompt', async () => {
    serve(view())
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    within(await screen.findByRole('region', { name: 'Today’s picks' })).getByText('UAE banks told to publish fee tables in full')
    expect(screen.queryByTestId('outlet-trust-prompt')).toBeNull()
  })
})
