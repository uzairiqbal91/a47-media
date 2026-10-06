/**
 * Create's tools in the new-direction shell (Fish, 30 Sep): Video, Image, Audio and Power sit under
 * Create in the Sidebar (rows) and the Rail (icons), in that order, between Create and Library.
 * Power is the only desktop link to Power Studio, so it must stay in the gated-user allowlist
 * (docs/solutions/conventions/new-dashboard-section-must-touch-nav-and-gating-allowlist.md).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { Sidebar } from '../sidebar'
import { Rail } from '../rail'
import { SHELL_TOOLS, isNavActive, isToolActive, shellNavItems } from '../shell-nav'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'
import { FOR_BUSINESS_MISSION_CONTROL_HREF, MISSION_CONTROL_HREF } from '@/lib/dashboard/nav-items'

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

describe('shellNavItems', () => {
  it('appends Mission Control after Library, live for staff and allowlisted, preview for everyone else', () => {
    expect(shellNavItems(false, true).map((item) => item.label)).toEqual([
      'Home',
      'Create',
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
    expect(shellNavItems().map((item) => item.label)).toEqual([
      'Home',
      'Create',
      'Library',
      'Mission Control',
    ])
    expect(shellNavItems().at(-1)?.href).toBe(FOR_BUSINESS_MISSION_CONTROL_HREF)
    expect(shellNavItems(false, false).some((item) => item.href === MISSION_CONTROL_HREF)).toBe(false)
  })

  it('keeps Explore between Create and Library, with Mission Control last for staff', () => {
    expect(shellNavItems(true, true).map((item) => item.label)).toEqual([
      'Home',
      'Create',
      'Explore',
      'Library',
      'Mission Control',
    ])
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
  it('nests the tools under Create, between Create and Library', () => {
    render(<Sidebar credits={12} />)

    const tools = screen.getByRole('list', { name: 'Create tools' })
    expect(within(tools).getAllByRole('link').map((link) => link.textContent)).toEqual(TOOL_LABELS)
    expect(tools.closest('li')).toContainElement(screen.getByRole('link', { name: 'Create' }))

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Home'), names.indexOf('Library') + 1)).toEqual([
      'Home',
      'Create',
      ...TOOL_LABELS,
      'Library',
    ])
  })

  it('no longer shows a separate Tools heading', () => {
    render(<Sidebar credits={12} />)
    expect(screen.queryByText('Tools')).not.toBeInTheDocument()
  })

  it('marks Create and the current tool on a Power Studio project page', () => {
    mockPathname = '/dashboard/power-studio/abc123'
    render(<Sidebar credits={12} />)

    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Power' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Video' })).not.toHaveAttribute('aria-current')
  })

  it('puts Explore after the tools when it is on', () => {
    render(<Sidebar credits={12} explore />)
    const names = navLinkNames()
    expect(names.slice(names.indexOf('Create'), names.indexOf('Library') + 1)).toEqual([
      'Create',
      ...TOOL_LABELS,
      'Explore',
      'Library',
    ])
  })

  it('shows Mission Control after Library for staff and keeps the name on one line', () => {
    render(<Sidebar credits={12} isStaff />)
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('href', MISSION_CONTROL_HREF)
    expect(link.querySelector('span.type-nav-md')).toHaveClass('whitespace-nowrap')

    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Mission Control')
  })

  it('sends non-staff to the preview and allowlisted clients to the workbench', () => {
    const { rerender } = render(<Sidebar credits={12} />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      FOR_BUSINESS_MISSION_CONTROL_HREF,
    )

    rerender(<Sidebar credits={12} isExternal />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      MISSION_CONTROL_HREF,
    )
  })

  it('highlights Mission Control on /mission-control routes, not on /w', () => {
    mockPathname = '/mission-control/archived'
    const { rerender } = render(<Sidebar credits={12} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('aria-current', 'page')

    mockPathname = '/w/abc/brand'
    rerender(<Sidebar credits={12} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).not.toHaveAttribute('aria-current')
  })
})

describe('Rail', () => {
  it('shows the tools as named icon links between Create and Library', () => {
    render(<Rail credits={12} />)

    const tools = screen.getByRole('list', { name: 'Create tools' })
    expect(within(tools).getAllByRole('link').map((link) => link.getAttribute('aria-label'))).toEqual(TOOL_LABELS)

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Home'), names.indexOf('Library') + 1)).toEqual([
      'Home',
      'Create',
      ...TOOL_LABELS,
      'Library',
    ])
  })

  it('marks the current tool', () => {
    render(<Rail credits={12} />)
    expect(screen.getByRole('link', { name: 'Video' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Image' })).not.toHaveAttribute('aria-current')
  })

  it('shows the live workbench for staff and allowlisted clients, and the preview for everyone else', () => {
    const { rerender } = render(<Rail credits={12} isStaff />)
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('href', MISSION_CONTROL_HREF)
    const names = navLinkNames()
    expect(names[names.indexOf('Library') + 1]).toBe('Mission Control')

    rerender(<Rail credits={12} isExternal />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('href', MISSION_CONTROL_HREF)

    rerender(<Rail credits={12} />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      FOR_BUSINESS_MISSION_CONTROL_HREF,
    )
  })

  it('wraps Mission Control inside the rail instead of one clipped line', () => {
    render(<Rail credits={12} isStaff />)

    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveClass('w-[4.5rem]', 'text-center')
    const label = link.querySelector('span.type-label-sm')
    expect(label).toHaveClass('text-balance', 'w-full', 'whitespace-normal')
    expect(label).not.toHaveClass('whitespace-nowrap')
    expect(label).toHaveTextContent('Mission Control')
  })

  it('highlights Mission Control on its own routes, not on /w', () => {
    mockPathname = '/mission-control'
    const { rerender } = render(<Rail credits={12} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('aria-current', 'page')

    mockPathname = '/w/abc'
    rerender(<Rail credits={12} isStaff />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).not.toHaveAttribute('aria-current')
  })
})
