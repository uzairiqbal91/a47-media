import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import DashboardLayout from '@/app/dashboard/layout'

vi.mock('@/lib/supabase/server', () => {
  const createClient = vi.fn(async () => ({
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
  }))
  return {
    createClient,
    getRequestUser: vi.fn(async () => (await createClient()).auth.getUser()),
    createServiceClient: vi.fn(),
  }
})

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: vi.fn() }))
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
vi.mock('@/components/usage/UsageBanner', () => ({ UsageBanner: () => <aside data-testid="usage-banner-slot" /> }))

describe('DashboardLayout', () => {
  it('mounts the mobile tab bar with the signed-in user staff access', async () => {
    render(await DashboardLayout({ children: <p>Dashboard content</p>, modal: null }))

    expect(screen.getByTestId('mobile-tab-bar')).toHaveAttribute('data-staff', 'true')
  })

  it('ENG-1142 (b): mounts ONE usage banner slot, under the header and inside the usage provider', async () => {
    render(await DashboardLayout({ children: <p>Dashboard content</p>, modal: null }))

    const slots = screen.getAllByTestId('usage-banner-slot')
    expect(slots).toHaveLength(1)
    // Header first, then the banner, then the page — and not inside <main> (studio pages no longer
    // render their own banner).
    const header = document.querySelector('header')!
    expect(header.compareDocumentPosition(slots[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(slots[0].closest('main')).toBeNull()
  })
})
