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

vi.mock('@/components/notifications/NotificationBell', () => ({
  NotificationBell: () => <button type="button" aria-label="Open Activity" />,
}))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 1234, refresh: vi.fn() }),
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
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
  })

  it('restores a collapsed preference after mounting', async () => {
    window.localStorage.setItem('a47-dashboard-sidebar-collapsed', 'true')

    render(<DashboardNav user={user} />)

    await waitFor(() => {
      expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true')
    })
  })

  it('keeps credits, Activity, and the account menu available in the sidebar footer', async () => {
    render(<DashboardNav user={user} isStaff />)

    await userEvent.click(screen.getByRole('button', { name: '1,234 credits' }))
    expect(push).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
    expect(screen.getByRole('button', { name: 'Open Activity' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Open account menu' }))
    expect(screen.getByRole('menu')).toHaveAttribute('data-side', 'right')
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Mission Control' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Help & docs' })).not.toBeInTheDocument()
  })
})
