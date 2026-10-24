/**
 * AppShell's collapse (21 Oct 2026): one Sidebar carries both states and « / the logo cell flip its
 * `data-open`. The motion itself is CSS (globals.css › Block 4), which jsdom can't run; this checks the
 * state, the storage key and the DOM the CSS keys off.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { AppShell } from '../app-shell'

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
}))

const WEEK = {
  plan: 'creator' as const,
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: null,
  extraCents: 0,
  isStaff: false,
}

function nav() {
  return screen.getByRole('navigation', { name: 'Main navigation' })
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('AppShell collapse', () => {
  it('renders one nav, open by default for the app variant', () => {
    render(<AppShell variant="app" usage={WEEK}><p>page</p></AppShell>)
    expect(screen.getAllByRole('navigation', { name: 'Main navigation' })).toHaveLength(1)
    expect(nav()).toHaveAttribute('data-open', 'true')
    expect(nav()).toHaveAttribute('data-variant', 'app')
    expect(nav().className).toContain('shell-nav')
  })

  it('« closes it, the logo cell opens it again, and the choice is stored under the DashboardNav key', () => {
    render(<AppShell variant="app" usage={WEEK}><p>page</p></AppShell>)
    expect(nav()).not.toHaveAttribute('data-animate')
    const collapse = screen.getByRole('button', { name: 'Collapse sidebar' })
    collapse.focus()
    fireEvent.click(collapse)
    expect(nav()).toHaveAttribute('data-open', 'false')
    expect(nav()).toHaveAttribute('data-animate', 'true')
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBe('true')
    expect(document.activeElement).toHaveAccessibleName('Expand sidebar')
    const expand = screen.getByRole('button', { name: 'Expand sidebar' })
    expand.focus()
    fireEvent.click(expand)
    expect(nav()).toHaveAttribute('data-open', 'true')
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBe('false')
    expect(document.activeElement).toHaveAccessibleName('Collapse sidebar')
  })

  it('the logo is a link while open and the expand button while closed', () => {
    render(<AppShell variant="app" usage={WEEK}><p>page</p></AppShell>)
    expect(screen.getByRole('link', { name: 'A47 Media, Home' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Expand sidebar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(screen.queryByRole('link', { name: 'A47 Media, Home' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  })

  it('reads a stored collapse on mount without turning the motion on', async () => {
    window.localStorage.setItem('a47-dashboard-sidebar-collapsed', 'true')
    render(<AppShell variant="app" usage={WEEK}><p>page</p></AppShell>)
    await act(async () => {})
    expect(nav()).toHaveAttribute('data-open', 'false')
    expect(nav()).not.toHaveAttribute('data-animate')
  })

  it('studio variant starts closed and opens for the session only', () => {
    render(<AppShell variant="studio" usage={WEEK}><p>page</p></AppShell>)
    expect(nav()).toHaveAttribute('data-open', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(nav()).toHaveAttribute('data-open', 'true')
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBeNull()
  })
})

describe('AppShell main (ENG-1486)', () => {
  it('reserves the phone tab bar by default, and not when the page clears it itself', () => {
    const { container, rerender } = render(<AppShell variant="app" usage={WEEK} padding="none"><p>page</p></AppShell>)
    expect(container.querySelector('main')?.className).toContain('mobile-nav-clearance')
    rerender(<AppShell variant="app" usage={WEEK} padding="none" mobileNavClearance={false}><p>page</p></AppShell>)
    expect(container.querySelector('main')?.className).not.toContain('mobile-nav-clearance')
  })
})
