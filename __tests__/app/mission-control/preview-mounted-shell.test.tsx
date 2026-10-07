import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { createClient } from '@/lib/supabase/server'
import { createClient as createBrowserClient } from '@/lib/supabase/client'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import PreviewLayout from '@/app/mission-control/preview/layout'
import { STAFF_UNLIMITED_BALANCE } from '@/lib/usage/usage-snapshot'

let pathname = '/mission-control/preview'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn(() => { throw new Error('Browser database forbidden') }) }))
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: vi.fn(),
}))

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })
beforeEach(() => {
  vi.clearAllMocks()
  pathname = '/mission-control/preview'
})

function CreditConsumer() {
  const { balance, refresh } = useCreditBalance()
  return <><output aria-label="Snapshot balance">{balance === null ? 'null' : balance}</output><button onClick={() => void refresh()}>Refresh snapshot</button></>
}

describe('mounted preview shell credit isolation', () => {
  // ENG-1142: the preview is staff-only and staff usage is unlimited, whatever the credits row says.
  it.each([null, 37])('keeps the staff-unlimited balance (credits row %s) without browser database, subscription, or credit API calls', async (balance) => {
    vi.useFakeTimers()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'))
    const credits = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: balance === null ? null : { balance }, error: null }) }
    const publishers = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { is_staff: true, name: 'Staff', display_name: 'Staff' }, error: null }) }
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'preview-user', email: 'preview@example.com', user_metadata: {} } } }) },
      from: vi.fn((table: string) => table === 'credits' ? credits : publishers),
    } as never)

    render(await PreviewLayout({ children: <CreditConsumer /> }))
    expect(screen.getByRole('status', { name: 'Snapshot balance' })).toHaveTextContent(String(STAFF_UNLIMITED_BALANCE))
    await act(async () => {
      screen.getByRole('button', { name: 'Refresh snapshot' }).click()
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(screen.getByRole('status', { name: 'Snapshot balance' })).toHaveTextContent(String(STAFF_UNLIMITED_BALANCE))
    expect(createBrowserClient).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('frames the immersive product routes without calling the experience a preview', async () => {
    pathname = '/mission-control/preview/meranti-coffee'
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network unavailable'))
    const credits = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) }
    const publishers = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { is_staff: true, name: 'Staff', display_name: 'Staff' }, error: null }) }
    vi.mocked(createClient).mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'preview-user', email: 'preview@example.com', user_metadata: {} } } }) },
      from: vi.fn((table: string) => table === 'credits' ? credits : publishers),
    } as never)

    render(await PreviewLayout({ children: <p>Client workspace</p> }))

    const product = screen.getByRole('region', { name: 'Mission Control' })
    expect(product).toBeInTheDocument()
    expect(product).toHaveClass('overflow-clip')
    expect(within(product).getByText('Mission Control').parentElement).toHaveClass('sticky')
    expect(within(product).getByRole('link', { name: 'Exit' })).toHaveAttribute('href', '/mission-control/preview')
    expect(screen.getByText('Client workspace')).toBeInTheDocument()
    expect(within(product).queryByText(/preview|demo workspace/i)).not.toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith('/api/mission-control/preview/sessions', expect.any(Object))
  })
})
