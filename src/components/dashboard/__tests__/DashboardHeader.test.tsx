/**
 * ENG-123 — the header carries no lens count. Lens count is an internal detail of the House Lens
 * system, not a publisher-facing metric, so no "Lenses" text and no `/lenses/i` aria-label may
 * survive anywhere in the header. The usage bar (ENG-1142 (b), formerly the Credits pill) is the
 * only remaining metric and must keep its link into billing.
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

const WEEK = {
  plan: 'creator' as const,
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  extraCents: 1234,
  isStaff: false,
}
let mockUsage: typeof WEEK | null = WEEK
const useCreditBalance = vi.fn(() => ({ balance: mockUsage ? 1459 : null, usage: mockUsage, refresh: vi.fn() }))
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
  mockUsage = WEEK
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

describe('DashboardHeader — weekly usage bar (ENG-1142 (b), was the Credits pill)', () => {
  it('shows the share of the week used and labels the whole sentence for assistive tech', () => {
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('40%')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Weekly usage' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByRole('link', { name: '40% of this week used · Resets in 3 days · $12.34 extra usage left' })).toBeInTheDocument()
  })

  it('links into the billing tab', () => {
    render(<DashboardHeader user={user} />)
    expect(screen.getByTestId('usage-meter')).toHaveAttribute('href', '/dashboard/settings?tab=billing')
  })

  it('shows an em dash and a loading label while usage is loading', () => {
    mockUsage = null
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.getByLabelText('Usage loading')).toBeInTheDocument()
  })

  it('reads "Unlimited" for staff', () => {
    mockUsage = { ...WEEK, isStaff: true }
    render(<DashboardHeader user={user} />)
    expect(screen.getByLabelText('Staff — unlimited')).toHaveTextContent('Unlimited')
  })
})

describe('DashboardHeader — mobile usage bar (ENG-303 U4 / R21)', () => {
  it('renders the usage inside the mobile header, not only the desktop one', () => {
    const { container } = render(<DashboardHeader user={user} />)

    const mobileHeader = container.querySelector('header')
    expect(mobileHeader).not.toBeNull()
    expect(mobileHeader!.textContent).toContain('40%')
  })

  it('reads the shared provider rather than fetching a second balance', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    render(<DashboardHeader user={user} />)

    // One hook, one subscription — both bars render from the same read. A second
    // read path is how the two end up disagreeing after a charge.
    expect(useCreditBalance).toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()

    fetchSpy.mockRestore()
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
