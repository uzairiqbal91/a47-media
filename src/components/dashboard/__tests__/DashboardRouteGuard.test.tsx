import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { DashboardRouteGuard } from '../DashboardRouteGuard'
import { DEFAULT_DASHBOARD_ROUTE } from '@/lib/dashboard/routes'

const replace = vi.fn()
let pathname = '/dashboard/unknown'

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace }),
}))

describe('DashboardRouteGuard', () => {
  beforeEach(() => {
    replace.mockClear()
    pathname = '/dashboard/unknown'
  })

  it('falls back to the shared default route for an unknown locked route', async () => {
    render(<DashboardRouteGuard isUnlocked={false} />)

    await waitFor(() => expect(replace).toHaveBeenCalledWith(DEFAULT_DASHBOARD_ROUTE))
  })

  it('does not redirect a locked user from the Library route', async () => {
    pathname = '/dashboard/library'
    render(<DashboardRouteGuard isUnlocked={false} />)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(replace).not.toHaveBeenCalled()
  })

  it('does not redirect a locked user from the dashboard home', async () => {
    pathname = '/dashboard'
    render(<DashboardRouteGuard isUnlocked={false} />)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(replace).not.toHaveBeenCalled()
  })

  it('redirects a locked user from a dashboard descendant not in the allowlist', async () => {
    pathname = '/dashboard/automations'
    render(<DashboardRouteGuard isUnlocked={false} />)

    await waitFor(() => expect(replace).toHaveBeenCalledWith(DEFAULT_DASHBOARD_ROUTE))
  })
})
