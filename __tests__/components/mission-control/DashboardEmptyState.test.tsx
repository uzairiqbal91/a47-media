/**
 * Empty-state render test for `MissionControlDashboard` (U2).
 *
 * Asserts DESIGN.md §17 canonical empty-state structure when no workspaces
 * have graduated past Definitive yet: icon + heading + body + Link CTA into
 * `/dashboard/clients`. Separated from `page-filter.test.ts` so the page-level
 * test can stay focused on data shape without standing up a React render
 * harness for what is purely a presentational concern.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MissionControlDashboard } from '@/components/mission-control/MissionControlDashboard'

describe('<MissionControlDashboard /> empty state (U2)', () => {
  it('renders the DESIGN.md §17 empty state when workspaces is empty', () => {
    render(<MissionControlDashboard workspaces={[]} />)

    expect(screen.getByRole('heading', { name: /No active clients yet/i })).toBeTruthy()
    expect(
      screen.getByText(/Onboard a new client via \/clients to graduate them here\./i)
    ).toBeTruthy()

    const cta = screen.getByRole('link', { name: /Go to Clients/i })
    expect(cta).toBeTruthy()
    expect(cta.getAttribute('href')).toBe('/dashboard/clients')
  })
})
