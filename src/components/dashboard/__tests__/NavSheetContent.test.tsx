/**
 * U1 — the two-tier sidebar (dashboard-consolidation). The load-bearing regression: the staff Mission
 * Control entry is keyed on `isStaff` ALONE, independent of the now-dormant `full_platform_access`
 * flag — a staff account with a false flag must still see Mission Control. And the retired ops entries
 * (Dashboard / Create / Templates / Automations / Clients) are gone for everyone.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NavSheetContent } from '../NavSheetContent'

let pathname = '/dashboard'

vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const PRIMARY_NAV = ['Home', 'Create', 'Library']
const REMOVED_FROM_SIDEBAR = ['Settings', 'Help', 'AI Avatars', 'Story Studio', 'Reels', 'Image', 'Video', 'Voice']
const RETIRED_OPS = ['Dashboard', 'Templates', 'Automations', 'Clients']

describe('NavSheetContent — simplified navigation', () => {
  beforeEach(() => {
    pathname = '/dashboard'
  })

  it('shows the public tools in the exact order without deprecated sidebar entries', () => {
    render(<NavSheetContent isStaff={false} />)

    const links = screen.getAllByRole('link')
      .map((link) => link.textContent?.trim())
      .filter(Boolean)

    expect(links.filter((label) => PRIMARY_NAV.includes(label as string))).toEqual(PRIMARY_NAV)
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/dashboard')
    expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('link', { name: 'Mission Control' })).not.toBeInTheDocument()

    for (const label of REMOVED_FROM_SIDEBAR) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }

    for (const label of RETIRED_OPS) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('marks Create active instead of Home on every creator route', () => {
    pathname = '/dashboard/ai-images'
    render(<NavSheetContent isStaff={false} />)

    expect(screen.getByRole('link', { name: 'Create' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  it('adds Mission Control for a staff user — keyed on isStaff alone', () => {
    render(<NavSheetContent isStaff />)
    for (const label of PRIMARY_NAV) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
    }
    const missionControl = screen.getByRole('link', { name: 'Mission Control' })
    expect(missionControl).toBeInTheDocument()
    expect(missionControl).toHaveAttribute('href', '/mission-control')
    // Still no legacy ops entries — Clients was dropped, not moved.
    for (const label of RETIRED_OPS) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })
})
