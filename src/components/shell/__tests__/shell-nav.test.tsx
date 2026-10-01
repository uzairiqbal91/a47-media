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
import { SHELL_TOOLS, isToolActive } from '../shell-nav'
import { ALLOWED_ROUTES_FOR_GATED_USERS } from '@/lib/constants/feature-gating'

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

  it('keeps Mission Control off the public sidebar', () => {
    render(<Sidebar credits={12} />)
    expect(screen.queryByRole('link', { name: 'Mission Control' })).not.toBeInTheDocument()
  })

  it('adds Mission Control after Library and keeps the name on one line', () => {
    render(<Sidebar credits={12} missionControl />)

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Library'), names.indexOf('Library') + 2)).toEqual([
      'Library',
      'Mission Control',
    ])
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveAttribute('href', '/mission-control')
    expect(link.querySelector('span.type-nav-md')).toHaveClass('whitespace-nowrap')
  })

  it('marks Mission Control on its route without the mission-controlx prefix trap', () => {
    mockPathname = '/mission-control/archived'
    const { rerender } = render(<Sidebar credits={12} missionControl />)
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')

    mockPathname = '/mission-controlx'
    rerender(<Sidebar credits={12} missionControl />)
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

  it('wraps Mission Control inside the rail instead of one clipped line', () => {
    render(<Rail credits={12} missionControl />)

    const names = navLinkNames()
    expect(names.slice(names.indexOf('Library'), names.indexOf('Library') + 2)).toEqual([
      'Library',
      'Mission Control',
    ])
    const link = screen.getByRole('link', { name: 'Mission Control' })
    expect(link).toHaveClass('w-[4.5rem]', 'text-center')
    const label = link.querySelector('span.type-label-sm')
    expect(label).toHaveClass('text-balance', 'w-full', 'whitespace-normal')
    expect(label).not.toHaveClass('whitespace-nowrap')
    expect(label).toHaveTextContent('Mission Control')
  })
})
