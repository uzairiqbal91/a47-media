/**
 * ENG-1142 (b): at the weekly reset the bar and every `balance >= cost` gate must not keep last
 * week's numbers. The provider rolls locally at resetsAt and re-reads /api/credits.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'

const channel = { on: vi.fn(() => channel), subscribe: vi.fn(() => channel) }
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: () => channel,
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }) },
  }),
}))

import { CreditBalanceProvider, useCreditBalance } from '../CreditBalanceProvider'

const RESETS_AT = '2026-10-08T12:00:00.000Z'

function Probe() {
  const { balance, usage } = useCreditBalance()
  return <output aria-label="probe">{`${usage?.usedCents}|${balance}|${usage?.resetsAt}`}</output>
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-08T11:59:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CreditBalanceProvider — weekly reset', () => {
  it('rolls the week at resetsAt (used 0, gates reopen) and re-reads the server', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      plan: 'free', weeklyLimitCents: 100, usedCents: 0, resetsAt: '2026-10-15T12:00:00.000Z', extraCents: 0, isStaff: false,
    })))
    vi.stubGlobal('fetch', fetchSpy)

    render(
      <CreditBalanceProvider
        userId="user-1"
        initialUsage={{ plan: 'free', weeklyLimitCents: 100, usedCents: 100, resetsAt: RESETS_AT, extraCents: 0, isStaff: false }}
      >
        <Probe />
      </CreditBalanceProvider>,
    )
    expect(screen.getByLabelText('probe')).toHaveTextContent(`100|0|${RESETS_AT}`)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000) // past resetsAt + 1 s
    })
    // Rolled locally at once…
    expect(screen.getByLabelText('probe')).toHaveTextContent('0|100|2026-10-15T12:00:00.000Z')
    // …and the server is asked (debounced refresh).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(fetchSpy).toHaveBeenCalledWith('/api/credits', { cache: 'no-store' })
  })
})
