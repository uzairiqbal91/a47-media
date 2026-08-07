/**
 * ClientRoster — the Mission Control client directory (O4).
 *
 * Covers U17's brand-setup affordance (v1 R33's roster half): a LIVE client's row carries a small
 * direct link to `/mission-control/onboard/[id]` (guideline / deep research / writer constraints),
 * because the card itself links to the workspace. An ONBOARDING row must NOT carry it — its whole
 * card already routes to the onboarding flow, and a duplicate affordance would just be noise.
 *
 * Both directions are asserted so neither can rot silently: the link appearing on onboarding rows
 * (condition dropped) and the link vanishing from live rows (affordance deleted) each turn a test
 * red.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { RosterClient } from '@/components/mission-control/ClientRoster'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
// The dialog pulls form plumbing that plays no part in the roster rows.
vi.mock('@/components/clients/AddClientDialog', () => ({
  AddClientDialog: () => <div data-testid="add-client-dialog-stub" />,
}))

import { ClientRoster } from '@/components/mission-control/ClientRoster'

function makeClient(overrides: Partial<RosterClient> = {}): RosterClient {
  return {
    id: 'ws-live-1',
    name: 'Acme Newsroom',
    onboardingStatus: 'onboarded',
    amName: 'Jamie Lee',
    lastActivity: '2026-08-01T00:00:00Z',
    ...overrides,
  }
}

beforeEach(() => vi.clearAllMocks())

describe('the brand-setup affordance (U17 · v1 R33 roster half)', () => {
  it('a LIVE client row links to the brand-setup page', () => {
    render(<ClientRoster roster={[makeClient()]} />)

    const link = screen.getByRole('link', { name: /brand setup for acme newsroom/i })
    expect(link).toHaveAttribute('href', '/mission-control/onboard/ws-live-1')
  })

  it('an ONBOARDING client row does not carry it — the whole card already routes there', () => {
    render(
      <ClientRoster
        roster={[makeClient({ id: 'ws-onb-1', name: 'New Client', onboardingStatus: 'onboarding' })]}
      />,
    )

    expect(screen.queryByRole('link', { name: /brand setup/i })).not.toBeInTheDocument()
    // The card link itself still routes to the onboarding flow — the affordance is redundant
    // there, not missing.
    expect(screen.getByRole('link', { name: 'New Client' })).toHaveAttribute(
      'href',
      '/mission-control/onboard/ws-onb-1',
    )
  })

  it('a mixed roster shows the affordance on exactly the live rows', () => {
    render(
      <ClientRoster
        roster={[
          makeClient({ id: 'ws-a', name: 'Live A' }),
          makeClient({ id: 'ws-b', name: 'Onboarding B', onboardingStatus: 'onboarding' }),
          makeClient({ id: 'ws-c', name: 'Live C' }),
        ]}
      />,
    )

    const links = screen.getAllByRole('link', { name: /brand setup for/i })
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/mission-control/onboard/ws-a',
      '/mission-control/onboard/ws-c',
    ])
  })

  it('the live card link still opens the WORKSPACE — the affordance did not repoint it', () => {
    render(<ClientRoster roster={[makeClient()]} />)
    expect(screen.getByRole('link', { name: 'Acme Newsroom' })).toHaveAttribute(
      'href',
      '/w/ws-live-1',
    )
  })
})
