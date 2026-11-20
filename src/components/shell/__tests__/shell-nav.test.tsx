/**
 * The four studios in the new-direction shell (Fish, 23 Oct): Video, Image, Audio and Power are full nav rows
 * right after Home, in that order, with no Create row above them (open and closed).
 * Power is the only desktop link to Power Studio, so it must stay in the gated-user allowlist
 * (docs/solutions/conventions/new-dashboard-section-must-touch-nav-and-gating-allowlist.md).
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { Sidebar } from '../sidebar'
import { SHELL_TOOLS, isNavActive, isToolActive, shellNavItems, showsBrandsRow } from '../shell-nav'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'
import { MISSION_CONTROL_DEMO_HREF, MISSION_CONTROL_HREF } from '@/lib/dashboard/nav-items'

let mockPathname = '/dashboard/ai-videos'
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

beforeEach(() => {
  mockPathname = '/dashboard/ai-videos'
})

const TOOL_LABELS = ['Video', 'Image', 'Audio', 'Power']

function navLinkNames() {
  const nav = screen.getByRole('navigation', { name: 'Main navigation' })
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.getAttribute('aria-label') ?? link.textContent?.trim())
}


const WEEK = {
  plan: 'creator' as const,
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  extraCents: 0,
  isStaff: false,
}

describe('shellNavItems', () => {
  it('appends Mission Control after Library, live for staff and allowlisted, preview for everyone else', () => {
    expect(shellNavItems(false, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Mission Control',
    ])
    expect(shellNavItems(false, true).at(-1)).toMatchObject({
      label: 'Mission Control',
      href: MISSION_CONTROL_HREF,
    })
    expect(shellNavItems(false, { isExternal: true }).at(-1)).toMatchObject({
      label: 'Mission Control',
      href: MISSION_CONTROL_HREF,
    })
    // ENG-2142: no role read passed, so no Brands row (see the Brands tests below).
    expect(shellNavItems().map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Mission Control',
    ])
    expect(shellNavItems(false, { capabilityKind: 'none' }).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Brands',
      'Mission Control',
    ])
    expect(shellNavItems().at(-1)?.href).toBe(MISSION_CONTROL_DEMO_HREF)
    expect(shellNavItems(false, false).some((item) => item.href === MISSION_CONTROL_HREF)).toBe(false)
  })

  it('keeps Explore between the studios and Library, with Mission Control last for staff', () => {
    expect(shellNavItems(true, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Explore',
      'Library',
      'Mission Control',
    ])
  })

  it('inserts Showcase after Library only for named reviewers, and Website showcase after it for staff', () => {
    expect(shellNavItems(false, true, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Showcase',
      'Website showcase',
      'Mission Control',
    ])
    expect(shellNavItems(false, true, true).find((item) => item.label === 'Showcase')).toMatchObject({
      href: '/dashboard/showcase-review',
    })
    expect(shellNavItems(false, true, true).find((item) => item.label === 'Website showcase')).toMatchObject({
      href: '/internal/portfolio',
    })
    // A named reviewer who is not staff reviews the Suite showcase but cannot open the staff page.
    expect(shellNavItems(false, false, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Showcase',
      'Mission Control',
    ])
    // ENG-2142: Brands stays directly under Library for a reviewer who is not staff.
    expect(shellNavItems(false, { capabilityKind: 'none' }, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Library',
      'Brands',
      'Showcase',
      'Mission Control',
    ])
    expect(shellNavItems(true, true, true).map((item) => item.label)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Explore',
      'Library',
      'Showcase',
      'Website showcase',
      'Mission Control',
    ])
    expect(shellNavItems(false, true).some((item) => item.label === 'Showcase')).toBe(false)
    expect(shellNavItems(false, true).some((item) => item.label === 'Website showcase')).toBe(false)
  })
})

describe('isNavActive for Mission Control', () => {
  it('matches /mission-control and its children, and not /w routes', () => {
    expect(isNavActive('/mission-control', '/mission-control')).toBe(true)
    expect(isNavActive('/mission-control/archived', '/mission-control')).toBe(true)
    expect(isNavActive('/w', '/mission-control')).toBe(false)
    expect(isNavActive('/w/abc/brand', '/mission-control')).toBe(false)
    expect(isNavActive('/mission-controlx', '/mission-control')).toBe(false)
  })
})

describe('SHELL_TOOLS', () => {
  it('ENG-2142: Brands sits right after Library for every customer, brands or not, and invited clients', () => {
    const hrefs = (role: Parameters<typeof shellNavItems>[1]) => shellNavItems(false, role).map((item) => item.href)
    for (const role of [{ capabilityKind: 'none' as const }, { isExternal: true, capabilityKind: 'external' as const }]) {
      const items = hrefs(role)
      expect(items[items.indexOf('/dashboard/library') + 1]).toBe('/dashboard/brands')
      expect(items.filter((href) => href === '/dashboard/brands')).toHaveLength(1)
    }
  })

  it('ENG-2142: staff never get the Brands row, and an unknown role (a lookup blip) hides it', () => {
    const hrefs = (role: Parameters<typeof shellNavItems>[1]) => shellNavItems(false, role).map((item) => item.href)
    expect(hrefs({ isStaff: true, capabilityKind: 'staff' })).not.toContain('/dashboard/brands')
    expect(hrefs(true)).not.toContain('/dashboard/brands')
    expect(hrefs({ isStaff: true, capabilityKind: 'none' })).not.toContain('/dashboard/brands')
    expect(hrefs({ capabilityKind: 'unknown' })).not.toContain('/dashboard/brands')
    expect(hrefs({})).not.toContain('/dashboard/brands')
  })

  it('ENG-2142: showsBrandsRow is the one rule', () => {
    const cases: Array<[Parameters<typeof showsBrandsRow>[0], boolean]> = [
      [{ capabilityKind: 'none' }, true],
      [{ capabilityKind: 'external', isExternal: true }, true],
      [{ capabilityKind: 'unknown' }, false],
      [{ capabilityKind: 'staff', isStaff: true }, false],
      [{ capabilityKind: 'none', isStaff: true }, false],
      [{}, false],
    ]
    for (const [role, shows] of cases) {
      expect(showsBrandsRow(role)).toBe(shows)
      expect(shellNavItems(false, role).some((item) => item.href === '/dashboard/brands')).toBe(shows)
    }
  })

  it('lists Video, Image, Audio, Power in the media-tab order', () => {
    expect(SHELL_TOOLS.map((tool) => tool.label)).toEqual(TOOL_LABELS)
    expect(SHELL_TOOLS.find((tool) => tool.label === 'Power')?.href).toBe('/dashboard/power-studio')
  })

  it('only links to routes a gated user may open', () => {
    for (const tool of SHELL_TOOLS) {
      const allowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
        (route) => tool.href === route || tool.href.startsWith(route + '/')
      )
      expect(allowed, `${tool.label} (${tool.href}) is not in ALLOWED_ROUTES_FOR_GATED_USERS`).toBe(true)
    }
  })

  it('keeps Power current on its sub-pages', () => {
    expect(isToolActive('/dashboard/power-studio/abc123', '/dashboard/power-studio')).toBe(true)
    expect(isToolActive('/dashboard/ai-videos', '/dashboard/power-studio')).toBe(false)
  })
})

describe('Sidebar', () => {
  it('has no Create row: the four studios are full rows between Home and Library', () => {
    render(<Sidebar usage={WEEK} />)

    expect(screen.queryByRole('link', { name: 'Create' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Create tools' })).not.toBeInTheDocument()
    for (const label of TOOL_LABELS) {
      const link = screen.getByRole('link', { name: label })
      expect(link).toHaveClass('shell-nav-row')
      expect(link.querySelector('.shell-nav-tile')).not.toBeNull()
      expect(link.querySelector('span.type-nav-md')).toHaveTextContent(label)
    }

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Home'), names.indexOf('Library') + 1)).toEqual(['Home', ...TOOL_LABELS, 'Library'])
  })

  it('links Library to the Library page', () => {
    render(<Sidebar usage={WEEK} />)
    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '/dashboard/library')
  })

  it('no longer shows a separate Tools heading', () => {
    render(<Sidebar usage={WEEK} />)
    expect(screen.queryByText('Tools')).not.toBeInTheDocument()
  })

  it('marks only the current studio on a Power Studio project page', () => {
    mockPathname = '/dashboard/power-studio/abc123'
    render(<Sidebar usage={WEEK} />)

    expect(screen.getByRole('link', { name: 'Power' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Video' })).not.toHaveAttribute('aria-current')
  })

  it('puts Explore after the tools when it is on', () => {
    render(<Sidebar usage={WEEK} explore />)
    const names = navLinkNames()
    expect(names.slice(names.indexOf('Home'), names.indexOf('Library') + 1)).toEqual([
      'Home',
      ...TOOL_LABELS,
      'Explore',
      'Library',
    ])
  })

  it('shows Mission Control after Library for staff and keeps the name on one line', () => {
    render(<Sidebar usage={WEEK} isStaff />)
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('href', MISSION_CONTROL_HREF)
    expect(link.querySelector('span.type-nav-md')).toHaveClass('shell-nav-label')

    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Mission Control')
  })

  it('gives every row label one line that ends inside the right inset (17 Nov, "Website showcase")', () => {
    render(<Sidebar usage={WEEK} isStaff showcaseReview />)
    const rows = screen.getByRole('navigation', { name: 'Main navigation' }).querySelectorAll('a.shell-nav-row')
    expect(rows.length).toBeGreaterThan(0)
    rows.forEach((row) => expect(row.querySelector('span.type-nav-md')).toHaveClass('shell-nav-label'))

    // The rule itself: one line, an ellipsis, capped at the open label column (216 - 1 - 24 - 44 - 16 = 131).
    const css = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8')
    const rule = css.match(/\.shell-nav-label \{([^}]*)\}/)?.[1] ?? ''
    expect(rule).toContain('white-space: nowrap')
    expect(rule).toContain('text-overflow: ellipsis')
    expect(rule).toContain('max-width: calc(var(--shell-nav-open) - 1px - 2 * 12px - 44px - 16px)')
  })

  it('sends non-staff to the preview and allowlisted clients to the workbench', () => {
    const { rerender } = render(<Sidebar usage={WEEK} />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      MISSION_CONTROL_DEMO_HREF,
    )

    rerender(<Sidebar usage={WEEK} isExternal />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      MISSION_CONTROL_HREF,
    )
  })

  it('shows Showcase after Library only when showcase review is on', () => {
    const { rerender } = render(<Sidebar usage={WEEK} isStaff showcaseReview />)
    expect(screen.getByRole('link', { name: 'Showcase' })).toHaveAttribute('href', '/dashboard/showcase-review')
    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Showcase')
    expect(names[names.indexOf('Showcase') + 1]).toBe('Website showcase')
    expect(screen.getByRole('link', { name: 'Website showcase' })).toHaveAttribute('href', '/internal/portfolio')
    expect(names[names.indexOf('Website showcase') + 1]).toBe('Mission Control')

    rerender(<Sidebar usage={WEEK} isStaff />)
    expect(screen.queryByRole('link', { name: 'Showcase' })).not.toBeInTheDocument()
  })

  it('highlights Mission Control on /mission-control routes, not on /w', () => {
    mockPathname = '/mission-control/archived'
    const { rerender } = render(<Sidebar usage={WEEK} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('aria-current', 'page')

    mockPathname = '/w/abc/brand'
    rerender(<Sidebar usage={WEEK} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).not.toHaveAttribute('aria-current')
  })
})

describe('Sidebar, closed (the old Rail)', () => {
  it('keeps the four studios as named tile links between Home and Library', () => {
    render(<Sidebar open={false} usage={WEEK} />)

    for (const label of TOOL_LABELS) {
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-label', label)
    }

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Home'), names.indexOf('Library') + 1)).toEqual(['Home', ...TOOL_LABELS, 'Library'])
  })

  it('marks the current tool', () => {
    render(<Sidebar open={false} usage={WEEK} />)
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Image' })).not.toHaveAttribute('aria-current')
  })

  it('shows Showcase after Library only when showcase review is on', () => {
    const { rerender } = render(<Sidebar open={false} usage={WEEK} showcaseReview />)
    expect(screen.getByRole('link', { name: 'Showcase' })).toHaveAttribute('href', '/dashboard/showcase-review')
    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Showcase')

    rerender(<Sidebar open={false} usage={WEEK} />)
    expect(screen.queryByRole('link', { name: 'Showcase' })).not.toBeInTheDocument()
  })

  it('ENG-2142: a customer sees Brands after Library with no brand count; staff and an unknown role do not', () => {
    const { rerender } = render(<Sidebar open={false} usage={WEEK} capabilityKind="none" />)
    expect(screen.getByRole('link', { name: 'Brands' })).toHaveAttribute('href', '/dashboard/brands')
    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Brands')
    rerender(<Sidebar open={false} usage={WEEK} isExternal capabilityKind="external" />)
    expect(screen.getByRole('link', { name: 'Brands' })).toBeInTheDocument()
    rerender(<Sidebar open={false} usage={WEEK} capabilityKind="unknown" />)
    expect(screen.queryByRole('link', { name: 'Brands' })).not.toBeInTheDocument()
    rerender(<Sidebar open={false} usage={WEEK} isStaff capabilityKind="staff" />)
    expect(screen.queryByRole('link', { name: 'Brands' })).not.toBeInTheDocument()
  })

  it('shows the live workbench for staff and allowlisted clients, and the preview for everyone else', () => {
    const { rerender } = render(<Sidebar open={false} usage={WEEK} isStaff />)
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('href', MISSION_CONTROL_HREF)
    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Mission Control')

    rerender(<Sidebar open={false} usage={WEEK} isExternal />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('href', MISSION_CONTROL_HREF)

    rerender(<Sidebar open={false} usage={WEEK} />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      MISSION_CONTROL_DEMO_HREF,
    )
  })

  it('keeps every name while the labels are hidden: aria-label on the link, label span fades out', () => {
    render(<Sidebar open={false} usage={WEEK} isStaff />)

    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('aria-label', 'Mission Control')
    const label = link.querySelector('span.shell-nav-reveal')
    expect(label).toHaveTextContent('Mission Control')
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toHaveAttribute('data-open', 'false')
  })

  it('highlights Mission Control on its own routes, not on /w', () => {
    mockPathname = '/mission-control'
    const { rerender } = render(<Sidebar open={false} usage={WEEK} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('aria-current', 'page')

    mockPathname = '/w/abc'
    rerender(<Sidebar open={false} usage={WEEK} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).not.toHaveAttribute('aria-current')
  })
})

describe('ENG-1142 (b): the weekly usage bar in the shell', () => {
  it('Sidebar shows the share of the week used and when it resets, linking to billing', () => {
    render(<Sidebar usage={WEEK} />)
    // Both meters are in the DOM (they cross-fade); the panel one is first.
    const usage = screen.getAllByTestId('usage-meter')[0]
    expect(usage).toHaveTextContent('40% of this week used')
    expect(usage).toHaveTextContent('Resets in 3 days')
    expect(usage).toHaveAttribute('href', '/dashboard/settings?tab=billing')
  })

  it('closed, the compact bar shows the %', () => {
    render(<Sidebar open={false} usage={WEEK} />)
    expect(screen.getAllByTestId('usage-meter')[1]).toHaveTextContent('40%')
    expect(screen.getAllByRole('progressbar', { name: 'Weekly usage' })[1]).toHaveAttribute('aria-valuenow', '40')
  })

  it('staff read unlimited', () => {
    render(<Sidebar usage={{ ...WEEK, isStaff: true }} />)
    expect(screen.getAllByTestId('usage-meter')[0]).toHaveTextContent('Staff — unlimited')
  })
})
