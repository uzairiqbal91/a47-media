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
    // ENG-1316: the layout starts the capability lookup with `createServiceClient().then(...)`, so the
    // stand-in must resolve. Its is_staff RPC agrees with the staff publisher row above.
    createServiceClient: vi.fn(async () => ({ rpc: vi.fn(async () => ({ data: true, error: null })) })),
  }
})

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: vi.fn() }))
// ENG-1716: the layout always renders the A47 frame; the frame itself (AppShell, tab bar, banner) is
// stubbed so this test reads what the layout hands it.
vi.mock('@/components/dashboard/CreatorNewDirectionFrame', () => ({
  CreatorNewDirectionFrame: ({ isStaff, children, modal }: { isStaff: boolean; children: React.ReactNode; modal: React.ReactNode }) => (
    <div data-testid="a47-frame" data-staff={String(isStaff)}>{children}{modal}</div>
  ),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  CreditBalanceProvider: ({ children }: { children: React.ReactNode }) => <div data-testid="credit-provider">{children}</div>,
}))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({
  CreditBalanceErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('sonner', () => ({ Toaster: () => null }))
vi.mock('@/components/analytics/AnalyticsIdentity', () => ({ AnalyticsIdentity: () => null }))

describe('DashboardLayout', () => {
  it('hands the signed-in user staff access to the A47 frame', async () => {
    render(await DashboardLayout({ children: <p>Dashboard content</p>, modal: null }))

    expect(screen.getByTestId('a47-frame')).toHaveAttribute('data-staff', 'true')
    expect(screen.getByText('Dashboard content')).toBeInTheDocument()
  })

  it('mounts the frame (and with it the one usage banner slot) inside the usage provider', async () => {
    render(await DashboardLayout({ children: <p>Dashboard content</p>, modal: <div data-testid="modal-slot" /> }))

    const provider = screen.getByTestId('credit-provider')
    expect(provider).toContainElement(screen.getByTestId('a47-frame'))
    expect(screen.getByTestId('a47-frame')).toContainElement(screen.getByTestId('modal-slot'))
  })
})
