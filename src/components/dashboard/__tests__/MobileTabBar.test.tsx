/**
 * ENG-303 U2 — the bottom tab bar replaces the hamburger drawer below `lg`.
 *
 * The load-bearing regression is AE8: every non-staff destination the bar or its More
 * sheet exposes must be in `ALLOWED_ROUTES_FOR_GATED_USERS`. When those two lists drift
 * the user gets a clean server 200 followed by a client-side redirect, which reads as a
 * router bug and is documented as such in
 * docs/solutions/conventions/new-dashboard-section-must-touch-nav-and-gating-allowlist.md.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MobileTabBar } from '../MobileTabBar'
import {
  navItems,
  partitionNavItems,
  staffOnlyNavItems,
  PINNED_NAV_HREFS,
} from '@/lib/dashboard/nav-items'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'

let mockPathname = '/dashboard/ai-videos'
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

beforeEach(() => {
  mockPathname = '/dashboard/ai-videos'
})

describe('nav partition', () => {
  it('pins Home and Library', () => {
    const { pinned } = partitionNavItems(false)
    expect(pinned.map((item) => item.label)).toEqual(['Home', 'Library'])
  })

  it('puts creation destinations in More for a non-staff user', () => {
    const { overflow } = partitionNavItems(false)
    expect(overflow.map((item) => item.label)).toEqual([
      'Image',
      'Video',
      'Voice',
    ])
  })

  it('adds Mission Control to overflow for staff and withholds it otherwise', () => {
    expect(partitionNavItems(true).overflow.map((i) => i.label)).toContain('Mission Control')
    expect(partitionNavItems(false).overflow.map((i) => i.label)).not.toContain('Mission Control')
  })

  it('loses no destination in the split', () => {
    const { pinned, overflow } = partitionNavItems(true)
    const split = [...pinned, ...overflow].map((item) => item.href)
    const source = [...navItems, ...staffOnlyNavItems].map((item) => item.href)

    expect(pinned).toHaveLength(PINNED_NAV_HREFS.length)
    expect(split.slice().sort()).toEqual(source.slice().sort())
    // …and nothing appears in both halves.
    expect(new Set(split).size).toBe(split.length)
  })
})

describe('AE8 — the gated-route allowlist covers every non-staff destination', () => {
  it('allows every href the bar and its More sheet expose to a default user', () => {
    const { pinned, overflow } = partitionNavItems(false)

    for (const item of [...pinned, ...overflow]) {
      const allowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
        (route) => item.href === route || item.href.startsWith(route + '/')
      )
      expect(allowed, `${item.label} (${item.href}) is not in ALLOWED_ROUTES_FOR_GATED_USERS`).toBe(
        true
      )
    }
  })

  it('leaves Mission Control out — it is gated server-side on is_staff, outside /dashboard', () => {
    // R20 excludes it deliberately: the client route guard only ever sees /dashboard
    // paths, so allowlisting /mission-control would be theatre.
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).not.toContain('/mission-control')
  })
})

describe('MobileTabBar', () => {
  it('renders inside a navigation landmark carrying an accessible label', () => {
    render(<MobileTabBar />)
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('renders Home and Library with More', () => {
    render(<MobileTabBar />)
    const bar = screen.getByRole('navigation', { name: 'Primary' })

    for (const label of ['Home', 'Library']) {
      expect(within(bar).getByRole('link', { name: label })).toBeInTheDocument()
    }
    expect(within(bar).getByRole('button', { name: 'More' })).toBeInTheDocument()
  })

  it('does not put an overflow destination in the bar itself', () => {
    render(<MobileTabBar isStaff />)
    const bar = screen.getByRole('navigation', { name: 'Primary' })

    for (const label of ['Image', 'Video', 'Voice', 'Mission Control']) {
      expect(within(bar).queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('marks the active tab with aria-current, not colour alone', () => {
    mockPathname = '/dashboard/library'
    render(<MobileTabBar />)

    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('treats a nested route as its tab being active', () => {
    mockPathname = '/dashboard/ai-videos/some-run'
    render(<MobileTabBar />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('does not mark Home active on another dashboard route', () => {
    mockPathname = '/dashboard/ai-images'
    render(<MobileTabBar />)
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('reports More as active for the staff-only overflow destination', () => {
    mockPathname = '/mission-control'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('reports More as inactive when the route is a pinned destination for staff', () => {
    mockPathname = '/dashboard/library'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it('opens a sheet holding the overflow destinations', async () => {
    render(<MobileTabBar isStaff />)

    await userEvent.click(screen.getByRole('button', { name: 'More' }))

    const sheet = await screen.findByRole('dialog')
    for (const label of ['Image', 'Video', 'Voice', 'Mission Control']) {
      expect(within(sheet).getByRole('link', { name: new RegExp(label) })).toBeInTheDocument()
    }
  })

  it('shows Mission Control in More for staff and hides it for everyone else', async () => {
    const { unmount } = render(<MobileTabBar isStaff />)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(
      within(await screen.findByRole('dialog')).getByRole('link', { name: /Mission Control/ })
    ).toBeInTheDocument()
    unmount()

    render(<MobileTabBar isStaff={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(within(await screen.findByRole('dialog')).queryByRole('link', { name: /Mission Control/ })).not.toBeInTheDocument()
  })

  it('closes the More sheet on a route change', async () => {
    const { rerender } = render(<MobileTabBar isStaff />)

    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    // A tap inside the sheet navigates; a sheet still open over the destination
    // reads as a stuck overlay.
    mockPathname = '/mission-control'
    rerender(<MobileTabBar isStaff />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not render on an OAuth callback route (KTD9)', () => {
    mockPathname = '/dashboard/settings/linkedin-callback'
    render(<MobileTabBar />)
    expect(screen.queryByRole('navigation', { name: 'Primary' })).not.toBeInTheDocument()
  })
})
