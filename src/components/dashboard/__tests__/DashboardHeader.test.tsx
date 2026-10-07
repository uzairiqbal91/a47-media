/**
 * ENG-123 — the header carries no lens count. Lens count is an internal detail of the House Lens
 * system, not a publisher-facing metric, so no "Lenses" text and no `/lenses/i` aria-label may
 * survive anywhere in the header. The Credits pill is the only remaining metric and must keep its
 * balance and its link into billing.
 *
 * ENG-303 (U2, U4) — the hamburger and its drawer retired; the bottom tab bar is the mobile
 * navigation now. The credit balance gained a second, compact rendering in the mobile header so a
 * phone user sees what they have left BEFORE they spend it, reading the same provider as the
 * desktop pill.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardHeader } from '../DashboardHeader'
import type { User as SupabaseUser } from '@supabase/supabase-js'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => '/dashboard/ai-videos',
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: vi.fn() } }),
}))

vi.mock('@/components/notifications/NotificationBell', () => ({
  NotificationBell: ({ userId }: { userId: string }) => <div data-testid="notification-bell" data-user-id={userId} />,
}))

let mockBalance: number | null = 1234
const useCreditBalance = vi.fn(() => ({ balance: mockBalance, refresh: vi.fn() }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => useCreditBalance(),
}))

const user = {
  id: 'user-1',
  email: 'publisher@example.com',
  user_metadata: { display_name: 'Publisher One' },
} as unknown as SupabaseUser

beforeEach(() => {
  push.mockClear()
  useCreditBalance.mockClear()
  mockBalance = 1234
})

describe('DashboardHeader — no lens count (ENG-123)', () => {
  it('renders no "Lenses" text and no element labelled with a lens count', () => {
    const { container } = render(<DashboardHeader user={user} />)

    expect(screen.queryByText(/lenses/i)).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/lens/i)

    const labelled = Array.from(container.querySelectorAll('[aria-label]'))
    expect(labelled.some((el) => /lenses/i.test(el.getAttribute('aria-label') ?? ''))).toBe(false)
  })
})

describe('DashboardHeader — Credits pill is unaffected', () => {
  it('renders the formatted balance and labels it for assistive tech', () => {
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('$12.34')).toBeInTheDocument()
    expect(screen.getByLabelText('$12.34 of usage left')).toBeInTheDocument()
  })

  it('still navigates to the billing tab when clicked', async () => {
    render(<DashboardHeader user={user} />)
    await userEvent.click(screen.getByLabelText('$12.34 of usage left'))
    expect(push).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })

  it('shows an em dash and a loading label while the balance is null', () => {
    mockBalance = null
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.getByLabelText('Usage loading')).toBeInTheDocument()
  })
})

describe('DashboardHeader — mobile credit balance (ENG-303 U4 / R21)', () => {
  it('renders the balance inside the mobile header, not only the desktop one', () => {
    const { container } = render(<DashboardHeader user={user} />)

    const mobileHeader = container.querySelector('header')
    expect(mobileHeader).not.toBeNull()
    expect(mobileHeader!.textContent).toContain('$12.34')
  })

  it('reads the shared provider rather than fetching a second balance', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    render(<DashboardHeader user={user} />)

    // One hook, one subscription — both pills render from the same read. A second
    // read path is how the two pills end up disagreeing after a deduction.
    expect(useCreditBalance).toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()

    fetchSpy.mockRestore()
  })

  it('routes the mobile balance into billing too', async () => {
    const { container } = render(<DashboardHeader user={user} />)

    const mobileHeader = container.querySelector('header')!
    const balanceButton = mobileHeader.querySelector('button')!
    await userEvent.click(balanceButton)

    expect(push).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })
})

describe('DashboardHeader — hamburger retired (ENG-303 U2 / R5)', () => {
  it('renders no menu trigger, so the drawer cannot run alongside the tab bar', () => {
    render(<DashboardHeader user={user} />)

    expect(screen.queryByRole('button', { name: /open menu/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: /main navigation/i })).not.toBeInTheDocument()
  })

  it('renders only the mobile header because desktop controls live in the sidebar', () => {
    const { container } = render(<DashboardHeader user={user} />)

    expect(container.querySelectorAll('header')).toHaveLength(1)
    expect(container.querySelector('header.lg\\:hidden')).not.toBeNull()
  })
})

describe('DashboardHeader — account menu', () => {
  it('navigates to Settings from the avatar menu', async () => {
    render(<DashboardHeader user={user} />)

    await userEvent.click(screen.getAllByRole('button', { name: 'Open account menu' })[0])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))

    expect(push).toHaveBeenCalledWith('/dashboard/settings')
  })

  it('offers Settings and Help Center without a duplicate Profile row', async () => {
    render(<DashboardHeader user={user} />)

    await userEvent.click(screen.getByRole('button', { name: 'Open account menu' }))

    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Help Center' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Profile' })).not.toBeInTheDocument()
  })

  it('does not duplicate staff Mission Control in the account menu', async () => {
    render(<DashboardHeader user={user} isStaff />)

    await userEvent.click(screen.getByRole('button', { name: 'Open account menu' }))
    expect(screen.queryByRole('menuitem', { name: 'Mission Control' })).not.toBeInTheDocument()
  })
})

describe('DashboardHeader — notifications removed', () => {
  it('does not render the notification control in the mobile creator header', () => {
    render(<DashboardHeader user={user} />)

    expect(screen.queryByTestId('notification-bell')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /activity/i })).not.toBeInTheDocument()
  })
})
