/**
 * The way OUT of Mission Control.
 *
 * This sidebar is the entire chrome of `/mission-control` and every `/w/[workspaceId]`
 * page, and it used to point its logo at `/mission-control` — meaning that on Mission
 * Control itself the logo was a no-op and there was no link of any kind to the creator
 * tools (Image / Video / Voice / Library). The only escape was retyping the URL.
 *
 * The assertion that matters is the DESTINATION, on BOTH surfaces: a test that only
 * checks "a Home link renders" would pass against a Home link pointing back here.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceSidebar } from '../WorkspaceSidebar'

let pathname = '/mission-control'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const WORKSPACES = [
  { id: 'ws-1', name: 'Daman Markets_Amna', slug: 'daman' },
  { id: 'ws-2', name: 'A47 News (prod)', slug: 'a47-news' },
]

function hrefsHome(name: string | RegExp) {
  expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/dashboard')
}

describe('WorkspaceSidebar — exit to the creator tools', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it.each([
    ['Mission Control', '/mission-control'],
    ['a client workspace', '/w/ws-1'],
    ['a client workspace sub-page', '/w/ws-1/config'],
  ])('offers a logo and a Home row that both leave for /dashboard from %s', (_label, path) => {
    pathname = path
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    hrefsHome('Home')
    hrefsHome(/Media Workbench/)
  })

  it('never points its own exits back at the surface they render on', () => {
    pathname = '/mission-control'
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    for (const name of ['Home', /Media Workbench/] as const) {
      expect(screen.getByRole('link', { name })).not.toHaveAttribute(
        'href',
        '/mission-control'
      )
    }
  })

  it('keeps those exits when the rail is collapsed', async () => {
    pathname = '/w/ws-1'
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    hrefsHome('Home')
    hrefsHome(/Media Workbench/)
  })

  it('keeps Mission Control and the client list reachable', () => {
    pathname = '/mission-control'
    const { container } = render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      '/mission-control'
    )
    expect(screen.getByRole('link', { name: 'Daman Markets_Amna' })).toHaveAttribute(
      'href',
      '/w/ws-1'
    )
    // Home sits above Mission Control — the exit should be the first thing in the nav,
    // not buried under the client roster.
    const navLinks = within(container).getAllByRole('link').map((el) => el.textContent?.trim())
    expect(navLinks.indexOf('Home')).toBeLessThan(navLinks.indexOf('Mission Control'))
  })
})
