import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import DashboardLayout from '@/app/dashboard/layout'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
    from: vi.fn((table: string) => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: vi.fn(async () => ({
            data: table === 'credits'
              ? { balance: 42 }
              : { full_platform_access: true, is_staff: true, creator_onboarding_completed_at: '2026-08-01T00:00:00Z' },
            error: null,
          })),
        })),
      })),
    })),
  })),
  createServiceClient: vi.fn(),
}))

vi.mock('@/components/dashboard/DashboardNav', () => ({
  DashboardNav: () => <div data-testid="desktop-nav" />,
}))
vi.mock('@/components/dashboard/MobileTabBar', () => ({
  MobileTabBar: ({ isStaff }: { isStaff?: boolean }) => (
    <div data-testid="mobile-tab-bar" data-staff={String(isStaff)} />
  ),
}))
vi.mock('@/components/dashboard/DashboardHeader', () => ({ DashboardHeader: () => <header /> }))
vi.mock('@/components/dashboard/DashboardRouteGuard', () => ({ DashboardRouteGuard: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  CreditBalanceProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({
  CreditBalanceErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('sonner', () => ({ Toaster: () => null }))

describe('DashboardLayout', () => {
  it('mounts the mobile tab bar with the signed-in user staff access', async () => {
    render(await DashboardLayout({ children: <p>Dashboard content</p>, modal: null }))

    expect(screen.getByTestId('mobile-tab-bar')).toHaveAttribute('data-staff', 'true')
  })
})
