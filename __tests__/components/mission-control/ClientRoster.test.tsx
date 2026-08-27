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
    writerConstraints: null,
    // ENG-288 default: most clients are not regulated, so the compliance badge is absent unless a
    // test opts in. `unknown` would also render nothing but says something different — see below.
    compliance: { status: 'not_regulated' },
    ...overrides,
  }
}

beforeEach(() => vi.clearAllMocks())

describe('the brand-setup affordance (U17 · v1 R33 roster half)', () => {
  it('a LIVE client row links to the BRAND BOOK, not the page they were onboarded on', () => {
    // ENG-421 R26/KD9 — onboarding is done once. A live client's route to their voice, rules and
    // look is the Book.
    render(<ClientRoster roster={[makeClient()]} />)

    const link = screen.getByRole('link', { name: /brand book for acme newsroom/i })
    expect(link).toHaveAttribute('href', '/w/ws-live-1/brand')
  })

  it('an ONBOARDING client row does not carry it — the whole card already routes there', () => {
    render(
      <ClientRoster
        roster={[makeClient({ id: 'ws-onb-1', name: 'New Client', onboardingStatus: 'onboarding' })]}
      />,
    )

    expect(screen.queryByRole('link', { name: /brand book/i })).not.toBeInTheDocument()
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

    const links = screen.getAllByRole('link', { name: /brand book for/i })
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/w/ws-a/brand',
      '/w/ws-c/brand',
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

describe('the writer-constraints state line (U15 · R45, KD18)', () => {
  it('ENG-421 R26: an ONBOARDING client\'s nudge still points at the board', () => {
    // There is no Brand Book to send them to — `/w/[id]` bounces a locked workspace straight back
    // to onboarding, so a Book link would be a round trip that ends where it started.
    render(
      <ClientRoster
        roster={[
          makeClient({
            id: 'ws-onb-2',
            onboardingStatus: 'onboarding',
            writerConstraints: { status: 'house_defaults' },
          }),
        ]}
      />,
    )

    expect(screen.getByRole('link', { name: /confirm/i })).toHaveAttribute(
      'href',
      '/mission-control/onboard/ws-onb-2#writer-constraints',
    )
  })

  // Both display strings, spelled once so the negative assertions cannot drift from the positives.
  const CONFIRMED_RE = /constraints confirmed/i
  const HOUSE_RE = /constraints: house defaults/i

  it('a confirmed live row shows the confirmation and its date — and NOT house defaults', () => {
    render(
      <ClientRoster
        roster={[
          makeClient({
            // 20:00Z on purpose: in any zone at or east of UTC+4 this instant is already Aug 2,
            // so a zone-sensitive formatter renders a different DAY — the fixture straddles the
            // boundary precisely so the timeZone: 'UTC' pin is load-bearing, not decorative.
            writerConstraints: { status: 'confirmed', confirmedAt: '2026-08-01T20:00:00Z' },
          }),
        ]}
      />,
    )
    // EXACT date, deliberately: the formatter is pinned to en-US + UTC so the SSR'd string cannot
    // differ between the server and a viewer's browser (a hydration mismatch, not a preference).
    expect(screen.getByText(CONFIRMED_RE)).toHaveTextContent('Constraints confirmed Aug 1, 2026')
    // The other half of the predicate — flip the status branch in the source and this goes red.
    expect(screen.queryByText(HOUSE_RE)).not.toBeInTheDocument()
  })

  it('a legacy confirmation asks staff to review the newly added requirements', () => {
    render(
      <ClientRoster
        roster={[
          makeClient({
            writerConstraints: {
              status: 'legacy',
              confirmedAt: '2026-08-01T20:00:00Z',
            },
          }),
        ]}
      />,
    )

    expect(screen.getByText(/earlier constraints confirmed/i)).toHaveTextContent('Aug 1, 2026')
    expect(screen.getByRole('link', { name: /review new requirements/i })).toHaveAttribute(
      'href',
      '/w/ws-live-1/brand#writer-constraints',
    )
    expect(screen.queryByText(/^Constraints confirmed/)).not.toBeInTheDocument()
    expect(screen.queryByText(HOUSE_RE)).not.toBeInTheDocument()
  })

  it('an unconfirmed live row shows house defaults with a nudge into the confirmation card — and NOT confirmed', () => {
    render(
      <ClientRoster
        roster={[makeClient({ writerConstraints: { status: 'house_defaults' } })]}
      />,
    )
    expect(screen.getByText(HOUSE_RE)).toBeInTheDocument()
    expect(screen.queryByText(CONFIRMED_RE)).not.toBeInTheDocument()
    // The nudge lands on the card itself (anchored), not merely the page.
    expect(screen.getByRole('link', { name: 'confirm' })).toHaveAttribute(
      'href',
      '/w/ws-live-1/brand#writer-constraints',
    )
  })

  it('a NO_PROMOTED_LENS row gets the honest dash and NO confirm nudge', () => {
    // Nothing generates from an unpromoted lens, so "house defaults" would be false — and the fix
    // is lens onboarding, not the confirmation card, so a confirm link would point at the wrong
    // remedy (and, for a lens-less workspace, at a card that renders nothing).
    render(
      <ClientRoster roster={[makeClient({ writerConstraints: { status: 'no_promoted_lens' } })]} />,
    )
    expect(screen.getByText(/constraints: — \(no promoted lens\)/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'confirm' })).not.toBeInTheDocument()
    expect(screen.queryByText(HOUSE_RE)).not.toBeInTheDocument()
    expect(screen.queryByText(CONFIRMED_RE)).not.toBeInTheDocument()
  })

  it('an UNKNOWN state renders neither claim — a failed read licenses no state line', () => {
    render(<ClientRoster roster={[makeClient({ writerConstraints: { status: 'unknown' } })]} />)
    expect(screen.queryByText(CONFIRMED_RE)).not.toBeInTheDocument()
    expect(screen.queryByText(HOUSE_RE)).not.toBeInTheDocument()
    expect(screen.queryByText(/no promoted lens/i)).not.toBeInTheDocument()
  })

  it('an onboarding row (writerConstraints null) renders no state line', () => {
    render(
      <ClientRoster
        roster={[
          makeClient({ id: 'ws-onb-1', name: 'New Client', onboardingStatus: 'onboarding' }),
        ]}
      />,
    )
    expect(screen.queryByText(CONFIRMED_RE)).not.toBeInTheDocument()
    expect(screen.queryByText(HOUSE_RE)).not.toBeInTheDocument()
  })

  // ── ENG-288: the compliance badge ──
  //
  // The state being surfaced is the one Daman Markets sat in for 5 days and 19 articles: regulated,
  // zero approvers, every piece permanently unpublishable, and no signal anywhere.
  describe('compliance badge', () => {
    it('warns "Cannot publish" for a regulated client with NO approvers', () => {
      render(
        <ClientRoster
          roster={[makeClient({ compliance: { status: 'regulated', approvers: 0, jurisdiction: 'UAE' } })]}
        />,
      )
      expect(screen.getByText('Cannot publish')).toBeInTheDocument()
    })

    it('warns for ONE approver too — they cannot clear their own work', () => {
      // The compliance route only requires >= 1, so this is the configuration that passes validation
      // and still cannot publish anything its single approver wrote.
      render(
        <ClientRoster
          roster={[makeClient({ compliance: { status: 'regulated', approvers: 1, jurisdiction: 'UAE' } })]}
        />,
      )
      expect(screen.getByText('1 approver')).toBeInTheDocument()
      expect(screen.queryByText('Cannot publish')).not.toBeInTheDocument()
    })

    it('shows a healthy badge at two approvers, and no warning', () => {
      render(
        <ClientRoster
          roster={[makeClient({ compliance: { status: 'regulated', approvers: 2, jurisdiction: 'UAE' } })]}
        />,
      )
      expect(screen.getByText('Regulated')).toBeInTheDocument()
      expect(screen.queryByText('Cannot publish')).not.toBeInTheDocument()
      expect(screen.queryByText('1 approver')).not.toBeInTheDocument()
    })

    it('renders NOTHING when the read failed — a degraded read is not a claim either way', () => {
      // The alternative — rendering "Cannot publish" on `unknown` — would raise a false alarm on a
      // correctly configured client every time the query hiccupped.
      render(<ClientRoster roster={[makeClient({ compliance: { status: 'unknown' } })]} />)
      expect(screen.queryByText('Cannot publish')).not.toBeInTheDocument()
      expect(screen.queryByText('Regulated')).not.toBeInTheDocument()
    })

    it('renders nothing for a non-regulated client', () => {
      render(<ClientRoster roster={[makeClient()]} />)
      expect(screen.queryByText('Regulated')).not.toBeInTheDocument()
    })
  })
})
