/**
 * Empty-state render test for `MissionControlDashboard` (O4).
 *
 * `/dashboard/clients` is retired into Mission Control, so the old "Go to Clients" empty state is
 * gone. When nothing is live, the dashboard still renders the canonical CLIENT ROSTER with its
 * "Add Client" entry point (the roster is always present, onboarding OR live), plus a muted
 * "no clients are live yet" scoreboard note. This asserts that new shape and that the retired
 * `/dashboard/clients` link is absent.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// ClientRoster → AddClientDialog reads useRouter at mount even while closed.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))

import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'

describe('<MissionControlDashboard /> empty state (O4)', () => {
  it('renders the client roster + Add Client entry point, with no retired /dashboard/clients link', () => {
    render(<MissionControlDashboard workspaces={[]} roster={[]} />)

    // The Add Client entry point is always available (a client's life begins here).
    expect(screen.getByRole('button', { name: /Add Client/i })).toBeTruthy()
    // Empty-roster hint.
    expect(screen.getByText(/No clients yet — add your first\./i)).toBeTruthy()
    // The scoreboard is replaced by a muted note when nothing is live.
    expect(screen.getByText(/No clients are live yet/i)).toBeTruthy()

    // The retired path must not appear anywhere.
    expect(screen.queryByRole('link', { name: /Go to Clients/i })).toBeNull()
    const links = screen.queryAllByRole('link') as HTMLAnchorElement[]
    expect(links.every((a) => a.getAttribute('href') !== '/dashboard/clients')).toBe(true)
  })
})
