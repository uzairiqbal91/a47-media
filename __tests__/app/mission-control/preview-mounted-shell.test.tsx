import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createClient } from '@/lib/supabase/server'
import { createClient as createBrowserClient } from '@/lib/supabase/client'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import PreviewLayout from '@/app/mission-control/preview/layout'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn(() => { throw new Error('Browser database forbidden') }) }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/mission-control/preview',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: vi.fn(),
}))

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })
beforeEach(() => { vi.clearAllMocks() })

function CreditConsumer() {
  const { balance, refresh } = useCreditBalance()
  return <><output aria-label="Snapshot balance">{balance === null ? 'null' : balance}</output><button onClick={() => void refresh()}>Refresh snapshot</button></>
}

describe('mounted preview shell credit isolation', () => {
  it.each([null, 37])('keeps balance %s without browser database, subscription, or credit API calls', async (balance) => {
    vi.useFakeTimers()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'))
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: balance === null ? null : { balance }, error: null }) }
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'preview-user', email: 'preview@example.com', user_metadata: {} } } }) },
      from: vi.fn(() => query),
    } as never)

    render(await PreviewLayout({ children: <CreditConsumer /> }))
    expect(screen.getByRole('status', { name: 'Snapshot balance' })).toHaveTextContent(String(balance))
    await act(async () => {
      screen.getByRole('button', { name: 'Refresh snapshot' }).click()
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(screen.getByRole('status', { name: 'Snapshot balance' })).toHaveTextContent(String(balance))
    expect(createBrowserClient).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
