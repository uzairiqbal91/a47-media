import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardNav } from '../DashboardNav'
import type { User as SupabaseUser } from '@supabase/supabase-js'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ push, refresh: vi.fn() }),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: vi.fn() } }),
}))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({
    balance: 1459,
    usage: {
      plan: 'creator',
      weeklyLimitCents: 375,
      usedCents: 150,
      resetsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      extraCents: 1234,
      isStaff: false,
    },
    refresh: vi.fn(),
  }),
}))

const user = {
  id: 'user-1',
  email: 'publisher@example.com',
  user_metadata: { display_name: 'Publisher One' },
} as unknown as SupabaseUser

describe('DashboardNav — collapsible desktop creator rail', () => {
  beforeEach(() => {
    window.localStorage.clear()
    push.mockClear()
  })

  it('collapses to an icon rail and remembers the preference', async () => {
    render(<DashboardNav user={user} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true')
    expect(screen.getByRole('complementary')).toHaveClass('w-20')
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'A47' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
  })

  it('restores a collapsed preference after mounting', async () => {
    window.localStorage.setItem('a47-dashboard-sidebar-collapsed', 'true')

    render(<DashboardNav user={user} />)

    await waitFor(() => {
      expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true')
    })
  })

  it('keeps the expanded rail compact enough for its labels', () => {
    render(<DashboardNav user={user} isStaff />)

    expect(screen.getByRole('complementary')).toHaveClass('w-48')
  })

  it('centers the collapsed account control with the other rail icons', async () => {
    render(<DashboardNav user={user} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    expect(screen.getByRole('button', { name: 'Open account menu' }).parentElement).toHaveClass(
      'justify-center'
    )
  })

  it('shows only the weekly usage bar and the named account row in the sidebar footer', async () => {
    render(<DashboardNav user={user} isStaff />)

    expect(screen.getByRole('separator', { name: 'Usage and account divider' })).toBeInTheDocument()

    const usage = screen.getByRole('link', { name: '40% of this week used · Resets in 3 days · $12.34 extra usage left' })
    expect(usage).toHaveAttribute('href', '/dashboard/settings?tab=billing')
    expect(usage).toHaveTextContent('40% of this week used')
    expect(screen.queryByRole('button', { name: 'Open Activity' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open account menu for Publisher One' })).toHaveTextContent(
      'Publisher One'
    )

    await userEvent.click(screen.getByRole('button', { name: 'Open account menu for Publisher One' }))
    expect(screen.getByRole('menu')).toHaveAttribute('data-side', 'top')
    // ENG-1444: the menu is portalled to <body>, so it carries the theme itself and follows --radius.
    expect(screen.getByRole('menu')).toHaveClass('theme-creator', 'rounded-lg')
    expect(screen.getByRole('menu')).not.toHaveClass('rounded-xl')
    expect(screen.getByRole('menu')).toHaveClass('w-48')
    expect(screen.getByRole('menu')).not.toHaveClass('w-56')
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Help Center' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Log out' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Profile' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Mission Control' })).not.toBeInTheDocument()
    expect(screen.getByRole('separator')).toBeInTheDocument()
  })

  it('uses the publisher profile photo in the sidebar account control', () => {
    render(<DashboardNav user={user} avatarUrl="https://cdn.example/publisher.png" />)

    expect(screen.getByTestId('account-avatar')).toHaveAttribute(
      'data-avatar-url',
      'https://cdn.example/publisher.png',
    )
  })

  it('renders two-letter initials from display_name/name (Preview Smoke Operator → PS)', () => {
    render(<DashboardNav user={user} publisherName="Preview Smoke Operator" />)

    const avatar = screen.getByTestId('account-avatar')
    expect(avatar).toHaveAttribute('data-initials', 'PS')
    expect(avatar).toHaveTextContent('PS')
  })
})
