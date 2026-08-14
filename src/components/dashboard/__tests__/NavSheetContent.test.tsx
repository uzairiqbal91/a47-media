/**
 * U1 — the two-tier sidebar (dashboard-consolidation). The load-bearing regression: the staff Mission
 * Control entry is keyed on `isStaff` ALONE, independent of the now-dormant `full_platform_access`
 * flag — a staff account with a false flag must still see Mission Control. And the retired ops entries
 * (Dashboard / Create / Templates / Automations / Clients) are gone for everyone.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NavSheetContent } from '../NavSheetContent'

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard/ai-videos' }))

const CREATOR_TOOLS = [
  'AI Videos',
  'AI Images',
  'AI Avatars',
  'Story Studio',
  'Reels',
  'Settings',
  // Help joined the nav list with ENG-303 — it was a hardcoded card below the list
  // before that, which the mobile More sheet could not partition out of `navItems`.
  'Help',
]
const RETIRED_OPS = ['Dashboard', 'Create', 'Templates', 'Automations', 'Clients']

describe('NavSheetContent — two-tier persona nav', () => {
  it('shows only the five creator tools + Settings for a non-staff user (no ops, no Mission Control)', () => {
    render(<NavSheetContent isStaff={false} />)
    for (const label of CREATOR_TOOLS) {
      expect(screen.getByRole('link', { name: label })).toBeInTheDocument()
    }
    expect(screen.queryByRole('link', { name: 'Mission Control' })).not.toBeInTheDocument()
    for (const label of RETIRED_OPS) {
      expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
    }
  })

  it('adds Mission Control for a staff user — keyed on isStaff alone', () => {
    render(<NavSheetContent isStaff />)
    for (const label of CREATOR_TOOLS) {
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

  it('no longer renders the hardcoded "Need Help?" card (ENG-303)', () => {
    render(<NavSheetContent isStaff={false} />)

    expect(screen.queryByText('Need Help?')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View Docs' })).not.toBeInTheDocument()
    // Help survives as a real nav entry, reachable by exactly one link.
    expect(screen.getByRole('link', { name: 'Help' })).toHaveAttribute(
      'href',
      '/dashboard/help'
    )
  })
})
