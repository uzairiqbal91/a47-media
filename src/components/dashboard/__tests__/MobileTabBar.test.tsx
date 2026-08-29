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
  isMissionControlTabActive,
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
  it('pins Home and Library for a non-staff user — ENG-436 added no third tab for them', () => {
    // `partitionNavItems` drops staff entries before PINNED_NAV_HREFS is applied, so pinning
    // Mission Control cannot leak a tab to someone who may not open it.
    const { pinned } = partitionNavItems(false)
    expect(pinned.map((item) => item.label)).toEqual(['Home', 'Library'])
  })

  it('pins Home, Library and Mission Control for staff (ENG-436)', () => {
    const { pinned } = partitionNavItems(true)
    expect(pinned.map((item) => item.label)).toEqual(['Home', 'Library', 'Mission Control'])
  })

  it('puts creation destinations in More for a non-staff user', () => {
    const { overflow } = partitionNavItems(false)
    expect(overflow.map((item) => item.label)).toEqual([
      'Image',
      'Video',
      'Voice',
    ])
  })

  it('ENG-436 — Mission Control is PINNED for staff, no longer in overflow', () => {
    // It used to live in the More sheet: two taps from anywhere, three from inside a client's
    // workspace, while a staff phone user's whole loop is launchpad → client → launchpad.
    expect(partitionNavItems(true).overflow.map((i) => i.label)).not.toContain('Mission Control')
    expect(partitionNavItems(true).pinned.map((i) => i.label)).toContain('Mission Control')
    // Still withheld from non-staff entirely — neither pinned nor in the sheet.
    const nonStaff = partitionNavItems(false)
    expect([...nonStaff.pinned, ...nonStaff.overflow].map((i) => i.label)).not.toContain(
      'Mission Control',
    )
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

    for (const label of ['Image', 'Video', 'Voice']) {
      expect(within(bar).queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('ENG-436 — shows Mission Control as a tab in the bar for staff, and not for anyone else', () => {
    const { unmount } = render(<MobileTabBar isStaff />)
    expect(
      within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', {
        name: 'Mission Control',
      }),
    ).toBeInTheDocument()
    unmount()

    render(<MobileTabBar isStaff={false} />)
    expect(
      within(screen.getByRole('navigation', { name: 'Primary' })).queryByRole('link', {
        name: 'Mission Control',
      }),
    ).not.toBeInTheDocument()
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

  it('ENG-436 — marks the Mission Control TAB active on /mission-control, and leaves More alone', () => {
    mockPathname = '/mission-control'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current')
  })

  it('ENG-436 — the Mission Control tab stays active inside a client workspace', () => {
    // From a phone the launchpad and the workspace you launched into are one place. A tab that goes
    // dark the moment you arrive reads as "you have left the app".
    mockPathname = '/w/abc/brand'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('does not mark Mission Control active on a dashboard route', () => {
    mockPathname = '/dashboard/library'
    render(<MobileTabBar isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).not.toHaveAttribute('aria-current')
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
    for (const label of ['Image', 'Video', 'Voice']) {
      expect(within(sheet).getByRole('link', { name: new RegExp(label) })).toBeInTheDocument()
    }
  })

  it('ENG-436 — Mission Control is NOT in the More sheet any more, for anyone', async () => {
    // It is a pinned tab now. Leaving a copy in the sheet would put the same destination in two
    // places on one bar, and the sheet copy would be the one nobody uses.
    const { unmount } = render(<MobileTabBar isStaff />)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(
      within(await screen.findByRole('dialog')).queryByRole('link', { name: /Mission Control/ })
    ).not.toBeInTheDocument()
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
