/**
 * The load-bearing regression: both roles see Mission Control at their role-correct destination,
 * while the retired ops entries (Dashboard / Create / Templates / Automations / Clients) remain gone.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { NavSheetContent } from '../NavSheetContent'

let pathname = '/dashboard'

vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const PRIMARY_NAV = ['Home', 'Create', 'Library']
const REMOVED_FROM_SIDEBAR = ['Settings', 'AI Avatars', 'Story Studio', 'Reels', 'Image', 'Video', 'Audio']
const RETIRED_OPS = ['Dashboard', 'Templates', 'Automations', 'Clients']

describe('NavSheetContent — simplified navigation', () => {
  beforeEach(() => {
    pathname = '/dashboard'
  })

  it('shows the public tools in the exact order without deprecated sidebar entries', () => {
    render(<NavSheetContent />)

    const links = screen.getAllByRole('link')
      .map((link) => link.textContent?.trim())
      .filter(Boolean)

    expect(links.filter((label) => PRIMARY_NAV.includes(label as string))).toEqual(PRIMARY_NAV)
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/dashboard')
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: 'Help Center' })).not.toBeInTheDocument()
    const missionControl = screen.getByRole('link', { name: /Mission Control/ })
    expect(missionControl).toHaveAttribute('href', '/mission-control/preview')
    expect(within(missionControl).getByText('Coming Soon')).toBeInTheDocument()

    for (const label of REMOVED_FROM_SIDEBAR) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }

    for (const label of RETIRED_OPS) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('keeps every destination accessible when the sidebar labels are collapsed', () => {
    render(<NavSheetContent showLabels={false} headerAction={<button>Expand sidebar</button>} />)

    expect(screen.queryByRole('link', { name: 'A47' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand sidebar' }).parentElement).toHaveClass(
      'justify-center'
    )
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Library' })).toBeInTheDocument()
    expect(screen.queryByText('Coming Soon')).not.toBeInTheDocument()
  })

  it('shows the coming-soon destination to non-staff', () => {
    render(<NavSheetContent isStaff={false} />)

    const link = screen.getByRole('link', { name: /Mission Control/ })
    expect(link).toHaveAttribute('href', '/mission-control/preview')
    expect(within(link).getByText('Coming Soon')).toBeInTheDocument()
  })

  it('keeps the live destination for staff', () => {
    render(<NavSheetContent isStaff />)

    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      '/mission-control'
    )
    expect(screen.queryByText('Coming Soon')).not.toBeInTheDocument()
  })

  it('stacks the badge below a shrinkable label within the 192px sidebar', () => {
    render(<NavSheetContent isStaff={false} />)
    const link = screen.getByRole('link', { name: /Mission Control/ })
    const label = within(link).getByText('Mission Control')
    const badge = within(link).getByText('Coming Soon')
    expect(label.parentElement).toBe(badge.parentElement)
    expect(label.parentElement).toHaveClass('min-w-0', 'flex', 'flex-col', 'items-start')
    expect(label).toHaveClass('truncate', 'max-w-full')
    expect(badge).not.toHaveClass('ml-auto')
  })

  it('adds role-correct Mission Control as the fourth primary row', () => {
    render(<NavSheetContent isStaff />)

    const navLinks = screen
      .getAllByRole('link')
      .map((link) => link.textContent?.trim())
      .filter(
        (label): label is string =>
          Boolean(label) && [...PRIMARY_NAV, 'Mission Control'].includes(label as string)
      )

    expect(navLinks).toEqual(['Home', 'Create', 'Library', 'Mission Control'])
    expect(screen.getByRole('link', { name: 'Mission Control' })).toHaveAttribute(
      'href',
      '/mission-control'
    )
  })

  it('does not draw horizontal separators between sidebar sections', () => {
    const { container } = render(<NavSheetContent isStaff footer={<div>Footer</div>} />)

    expect(container.querySelector('[class*="border-t"]')).not.toBeInTheDocument()
    expect(container.querySelector('[class*="border-b"]')).not.toBeInTheDocument()
  })

  it('marks Create active instead of Home on every creator route', () => {
    pathname = '/dashboard/ai-images'
    render(<NavSheetContent />)

    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('marks nested preview routes active without matching the mission-controlx prefix trap', () => {
    pathname = '/mission-control/preview/clients/acme'
    const { rerender } = render(<NavSheetContent isStaff={false} />)

    expect(screen.getByRole('link', { name: /Mission Control/ })).toHaveAttribute(
      'aria-current',
      'page'
    )

    pathname = '/mission-controlx'
    rerender(<NavSheetContent isStaff={false} />)

    expect(screen.getByRole('link', { name: /Mission Control/ })).not.toHaveAttribute(
      'aria-current'
    )
  })
})
