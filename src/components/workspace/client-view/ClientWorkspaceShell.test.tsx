import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ pathname: '/w/ws-1/approvals', search: '', replace: vi.fn(), refresh: vi.fn() }))

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ replace: nav.replace, refresh: nav.refresh, push: vi.fn() }),
}))

vi.mock('@/app/fonts', () => ({ fraunces: { variable: 'font-fraunces-var' } }))

import { ClientWorkspaceShell } from './ClientWorkspaceShell'

const baseProps = {
  workspaceId: 'ws-1',
  workspaceName: 'Pandan Lane',
  viewerName: 'James',
  pendingCount: 3,
  waitingForLive: false,
  canReview: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  nav.pathname = '/w/ws-1/approvals'
  nav.search = ''
})

describe('ClientWorkspaceShell', () => {
  it('shows the four client pages, the waiting badge and no staff tabs', () => {
    render(<ClientWorkspaceShell {...baseProps}>page body</ClientWorkspaceShell>)
    for (const label of ['Approvals', 'Calendar', 'Brand', 'Channels']) {
      expect(screen.getAllByRole('link', { name: new RegExp(`^${label}`) }).length).toBeGreaterThan(0)
    }
    expect(screen.queryByText(/Chat \+ Feed|Automations|Agent Config|Today/)).toBeNull()
    expect(screen.getAllByLabelText('3 waiting').length).toBeGreaterThan(0)
    expect(screen.getByText('page body')).toBeTruthy()
  })

  it('marks the current page and shows the company, not a role', () => {
    nav.pathname = '/w/ws-1/channels'
    render(<ClientWorkspaceShell {...baseProps}>x</ClientWorkspaceShell>)
    const current = screen.getAllByRole('link', { current: 'page' })
    expect(current.every((a) => a.textContent?.includes('Channels'))).toBe(true)
    expect(screen.queryByText(/Approver/)).toBeNull()
    expect(screen.getAllByText('Pandan Lane').length).toBeGreaterThan(0)
  })

  it('keeps Calendar lit for a post opened from the calendar', () => {
    nav.pathname = '/w/ws-1/approvals/piece-1'
    nav.search = 'from=calendar'
    render(<ClientWorkspaceShell {...baseProps}>x</ClientWorkspaceShell>)
    const current = screen.getAllByRole('link', { current: 'page' })
    expect(current.every((a) => a.textContent?.includes('Calendar'))).toBe(true)
  })

  it('bounces a staff-only page to Approvals without rendering it', () => {
    nav.pathname = '/w/ws-1/automations'
    render(<ClientWorkspaceShell {...baseProps}>secret staff page</ClientWorkspaceShell>)
    expect(screen.queryByText('secret staff page')).toBeNull()
    expect(nav.replace).toHaveBeenCalledWith('/w/ws-1/approvals')
  })

  it('shows the not-live-yet note instead of the page', () => {
    render(
      <ClientWorkspaceShell {...baseProps} waitingForLive>
        page body
      </ClientWorkspaceShell>,
    )
    expect(screen.getByText('A47 is still setting this up')).toBeTruthy()
    expect(screen.queryByText('page body')).toBeNull()
  })

  it('wears the A47 theme and keeps the tab bar outside the scrolling column', () => {
    const { container } = render(
      <ClientWorkspaceShell {...baseProps}>x</ClientWorkspaceShell>,
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('theme-creator')
    expect(root.className).toContain('theme-a47')
    expect(root.className).toContain('font-fraunces-var')
    const tabBar = [...root.children].find((el) => el.tagName === 'NAV')
    expect(tabBar?.className).toContain('fixed')
    expect(root.querySelector('main')?.className).toContain('mobile-nav-clearance')
  })
})
