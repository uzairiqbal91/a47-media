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
import { shellNavItems, showsBrandsRow } from '@/components/shell/shell-nav'
import {
  isMissionControlTabActive,
  navItemsForRole,
  partitionNavItems,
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
  it('pins Home, Create, and Library while reserving the fourth tab for More', () => {
    const { pinned } = partitionNavItems(false)
    expect(pinned.map((item) => item.label)).toEqual([
      'Home',
      'Create',
      'Library',
    ])
  })

  it('does not expose account destinations in the mobile More drawer', () => {
    const labels = partitionNavItems(false).overflow.map((item) => item.label)
    expect(labels).not.toContain('Settings')
    expect(labels).not.toContain('Help Center')
  })

  it('moves role-correct Mission Control into More for both roles', () => {
    expect(partitionNavItems(true).pinned.map((i) => i.label)).not.toContain('Mission Control')
    expect(partitionNavItems(true).overflow).toContainEqual(
      expect.objectContaining({ label: 'Mission Control', href: '/mission-control' })
    )
    expect(partitionNavItems(false).pinned.map((i) => i.label)).not.toContain('Mission Control')
    expect(partitionNavItems(false).overflow).toContainEqual(
      expect.objectContaining({ label: 'Mission Control', href: '/mission-control/demo' })
    )
  })

  it('loses no destination in the split', () => {
    const { pinned, overflow } = partitionNavItems(true)
    const split = [...pinned, ...overflow].map((item) => item.href)
    const source = navItemsForRole(true).map((item) => item.href)

    expect(pinned).toHaveLength(PINNED_NAV_HREFS.length)
    expect(split.slice().sort()).toEqual(source.slice().sort())
    // …and nothing appears in both halves.
    expect(new Set(split).size).toBe(split.length)
  })
})

describe('AE8 — the gated-route allowlist covers every non-staff destination', () => {
  it('allows every dashboard href the bar exposes to a default user', () => {
    const { pinned, overflow } = partitionNavItems(false)

    for (const item of [...pinned, ...overflow]) {
      if (!item.href.startsWith('/dashboard')) continue

      const allowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
        (route) => item.href === route || item.href.startsWith(route + '/')
      )
      expect(allowed, `${item.label} (${item.href}) is not in ALLOWED_ROUTES_FOR_GATED_USERS`).toBe(
        true
      )
    }
  })

  it('leaves the staff Mission Control route out — the client route guard only covers /dashboard', () => {
    expect(ALLOWED_ROUTES_FOR_GATED_USERS).not.toContain('/mission-control')
  })
})

describe('MobileTabBar', () => {
  it('keeps Create active when Audio Studio is open', () => {
    mockPathname = '/dashboard/ai-audio'
    render(<MobileTabBar />)
    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
  })
  it('renders inside a navigation landmark carrying an accessible label', () => {
    render(<MobileTabBar />)
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  })

  it('renders Home, Create, Library, and More', () => {
    render(<MobileTabBar isStaff />)
    const bar = screen.getByRole('navigation', { name: 'Primary' })

    for (const label of ['Home', 'Create', 'Library']) {
      expect(within(bar).getByRole('link', { name: label })).toBeInTheDocument()
    }
    expect(within(bar).getByRole('button', { name: 'More' })).toBeInTheDocument()
  })

  it('does not put an overflow destination in the bar itself', () => {
    render(<MobileTabBar isStaff />)
    const bar = screen.getByRole('navigation', { name: 'Primary' })

    for (const label of ['Image', 'Video', 'Audio']) {
      expect(within(bar).queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('marks Create active for every studio route with aria-current, not colour alone', () => {
    mockPathname = '/dashboard/ai-images'
    render(<MobileTabBar />)

    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('uses an icon backplate for the selected tab instead of a tab-top rule', () => {
    mockPathname = '/dashboard/ai-images'
    render(<MobileTabBar />)

    const activeIcon = screen.getByRole('link', { name: 'Create' }).querySelector('[data-active-tab-icon]')
    const inactiveIcon = screen.getByRole('link', { name: 'Home' }).querySelector('[data-active-tab-icon]')

    expect(activeIcon).toHaveClass('bg-primary/10')
    expect(inactiveIcon).toBeNull()
  })

  it('treats a nested Video route as Create being active', () => {
    mockPathname = '/dashboard/ai-videos/some-run'
    render(<MobileTabBar />)
    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
  })

  it('does not mark Home active on another dashboard route', () => {
    mockPathname = '/dashboard/ai-images'
    render(<MobileTabBar />)
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
  })

  it('marks More active on Mission Control', () => {
    mockPathname = '/mission-control'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('keeps More active inside a client workspace', () => {
    // From a phone the launchpad and the workspace you launched into are one place. A tab that goes
    // dark the moment you arrive reads as "you have left the app".
    mockPathname = '/w/abc/brand'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('ENG-2142: every customer has Brands under More, brands or not, and More is active on it', () => {
    mockPathname = '/dashboard/brands'
    render(<MobileTabBar capabilityKind="none" />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('ENG-2142: an invited (review-only) client has Brands under More too', () => {
    mockPathname = '/dashboard/brands'
    render(<MobileTabBar isExternal capabilityKind="external" />)
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page')
  })

  it('ENG-2108 / ENG-2142: staff, and an unknown role, never get the Brands row', () => {
    mockPathname = '/dashboard/brands'
    const { rerender } = render(<MobileTabBar isStaff capabilityKind="staff" />)
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
    rerender(<MobileTabBar capabilityKind="unknown" />)
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it('ENG-2142: the phone and the desktop sidebar agree, by the one rule', () => {
    mockPathname = '/dashboard/brands'
    const roles = [
      { capabilityKind: 'none' as const },
      { isExternal: true, capabilityKind: 'external' as const },
      { capabilityKind: 'unknown' as const },
      { isStaff: true, capabilityKind: 'staff' as const },
    ]
    for (const role of roles) {
      const { unmount } = render(<MobileTabBar {...role} />)
      const phone = screen.getByRole('button', { name: 'More' }).getAttribute('aria-current') === 'page'
      const desktop = shellNavItems(false, role).some((item) => item.href === '/dashboard/brands')
      expect(phone).toBe(desktop)
      expect(phone).toBe(showsBrandsRow(role))
      unmount()
    }
  })

  it('does not mark More active on a dashboard route', () => {
    mockPathname = '/dashboard/library'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it('reports More as inactive when the route is a pinned destination for staff', () => {
    mockPathname = '/dashboard/library'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it('opens a sheet holding Mission Control for staff', async () => {
    render(<MobileTabBar isStaff />)

    await userEvent.click(screen.getByRole('button', { name: 'More' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('link', { name: /Mission Control/ })).toBeInTheDocument()
    expect(within(sheet).queryByRole('link', { name: /Settings/ })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('link', { name: /Help Center/ })).not.toBeInTheDocument()
  })

  it('keeps role-correct Mission Control in More', async () => {
    const { unmount } = render(<MobileTabBar isStaff />)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    const staffSheet = await screen.findByRole('dialog')
    expect(within(staffSheet).getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      '/mission-control'
    )
    unmount()

    render(<MobileTabBar isStaff={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    const previewSheet = await screen.findByRole('dialog')
    expect(within(previewSheet).getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      '/mission-control/demo'
    )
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

describe('isMissionControlTabActive (ENG-436 KTD7)', () => {
  it.each(['/mission-control', '/mission-control/archived', '/mission-control/onboard/abc', '/w', '/w/abc', '/w/abc/brand'])(
    'is active on %s',
    (path) => {
      expect(isMissionControlTabActive(path)).toBe(true)
    },
  )

  it.each(['/dashboard', '/dashboard/library', '/auth/login', '/mission-controlx', '/workspace/abc', null])(
    'is not active on %s',
    (path) => {
      // `/mission-controlx` and `/workspace/abc` are the prefix traps: a bare `startsWith` on
      // '/mission-control' or '/w' would light the tab on both.
      expect(isMissionControlTabActive(path)).toBe(false)
    },
  )
})
