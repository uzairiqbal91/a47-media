/**
 * ENG-123 — the header carries no lens count. Lens count is an internal detail of the House Lens
 * system, not a publisher-facing metric, so no "Lenses" text and no `/lenses/i` aria-label may
 * survive anywhere in the header. The Credits pill is the only remaining metric and must keep its
 * balance and its link into billing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardHeader, getPageTitle } from '../DashboardHeader'
import type { User as SupabaseUser } from '@supabase/supabase-js'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => '/dashboard/ai-videos',
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: vi.fn() } }),
}))

// The bell polls /api/notifications on mount; it is not under test here.
vi.mock('@/components/notifications/NotificationBell', () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}))

let mockBalance: number | null = 1234
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: mockBalance, refresh: vi.fn() }),
}))

const user = {
  id: 'user-1',
  email: 'publisher@example.com',
  user_metadata: { display_name: 'Publisher One' },
} as unknown as SupabaseUser

beforeEach(() => {
  push.mockClear()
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

  it('renders for a staff user with no lens count either', () => {
    const { container } = render(<DashboardHeader user={user} isStaff />)
    expect(container.textContent).not.toMatch(/lens/i)
  })
})

describe('DashboardHeader — Credits pill is unaffected', () => {
  it('renders the formatted balance and labels it for assistive tech', () => {
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('1,234')).toBeInTheDocument()
    expect(screen.getByText('Credits')).toBeInTheDocument()
    expect(screen.getByLabelText('1234 credits')).toBeInTheDocument()
  })

  it('still navigates to the billing tab when clicked', async () => {
    render(<DashboardHeader user={user} />)
    await userEvent.click(screen.getByText('Credits'))
    expect(push).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })

  it('shows an em dash and a loading label while the balance is null', () => {
    mockBalance = null
    render(<DashboardHeader user={user} />)
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.getByLabelText('Credits loading')).toBeInTheDocument()
  })
})

describe('DashboardHeader — account menu', () => {
  it('navigates to Settings from the avatar menu', async () => {
    render(<DashboardHeader user={user} />)

    await userEvent.click(screen.getAllByRole('button', { name: 'Open account menu' })[0])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))

    expect(push).toHaveBeenCalledWith('/dashboard/settings')
  })

  it('navigates to Help & docs from the avatar menu without a Profile item', async () => {
    render(<DashboardHeader user={user} />)

    await userEvent.click(screen.getAllByRole('button', { name: 'Open account menu' })[0])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Help & docs' }))

    expect(push).toHaveBeenCalledWith('/dashboard/help')
    expect(screen.queryByRole('menuitem', { name: 'Profile' })).not.toBeInTheDocument()
  })
})

describe('getPageTitle', () => {
  it.each([
    ['/dashboard', 'Home'],
    ['/dashboard/ai-voice', 'AI Voice'],
    ['/dashboard/library', 'Library'],
  ])('returns %s title for %s', (pathname, expectedTitle) => {
    expect(getPageTitle(pathname)).toBe(expectedTitle)
  })
})
