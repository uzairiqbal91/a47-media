import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { CreditBalanceSnapshotProvider } from '@/components/credits/CreditBalanceProvider'
import type { UsageSnapshot } from '@/lib/usage/usage-snapshot'
import { UsageMeter } from '../UsageMeter'
import { UsageBanner, UsageBannerView, usageBannerDismissKey } from '../UsageBanner'
import { UsageCostHint } from '../UsageCostHint'

const NOW = Date.parse('2026-10-08T12:00:00.000Z')
const creator: UsageSnapshot = {
  plan: 'creator',
  weeklyLimitCents: 375,
  usedCents: 150,
  resetsAt: '2026-10-11T12:00:00.000Z',
  extraCents: 1240,
  isStaff: false,
}

function withUsage(usage: UsageSnapshot | null, ui: React.ReactNode) {
  return render(<CreditBalanceSnapshotProvider balance={null} usage={usage}>{ui}</CreditBalanceSnapshotProvider>)
}

beforeEach(() => {
  window.localStorage.clear()
})

describe('UsageMeter', () => {
  it('panel: % of the week, the bar, when it resets and extra usage, linking to billing', () => {
    render(<UsageMeter usage={creator} variant="panel" now={NOW} />)
    expect(screen.getByText('40% of this week used')).toBeInTheDocument()
    expect(screen.getByText('Resets in 3 days')).toBeInTheDocument()
    expect(screen.getByText('$12.40 extra usage left')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Weekly usage' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByTestId('usage-meter')).toHaveAttribute('href', '/dashboard/settings?tab=billing')
  })

  it('compact: just the bar and the %, with the whole sentence as its name', () => {
    render(<UsageMeter usage={creator} variant="compact" now={NOW} />)
    expect(screen.getByText('40%')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '40% of this week used · Resets in 3 days · $12.40 extra usage left' })).toBeInTheDocument()
  })

  it('staff read "Staff — unlimited" with no bar', () => {
    render(<UsageMeter usage={{ ...creator, isStaff: true }} variant="panel" now={NOW} />)
    expect(screen.getByText('Staff — unlimited')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('an unverified free user is asked to verify their email', () => {
    render(<UsageMeter usage={{ ...creator, plan: 'none', weeklyLimitCents: 0, usedCents: 0, extraCents: 0, emailVerified: false }} variant="panel" now={NOW} />)
    expect(screen.getByText('Verify your email to get free usage every week')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('a confirmed account on plan none reads "No active plan", not "verify"', () => {
    render(<UsageMeter usage={{ ...creator, plan: 'none', weeklyLimitCents: 0, usedCents: 0, extraCents: 0, emailVerified: true }} variant="panel" now={NOW} />)
    expect(screen.getByText('No active plan — your plan is paused or ended')).toBeInTheDocument()
    expect(screen.queryByText(/verify/i)).toBeNull()
  })

  it('server HTML has no time-dependent text (no hydration mismatch across time zones)', () => {
    const html = renderToString(<UsageMeter usage={creator} variant="panel" />)
    expect(html).toContain('40% of this week used')
    expect(html).not.toContain('Resets in')
  })

  it('adds "Resets in" after mount', () => {
    render(<UsageMeter usage={creator} variant="panel" />)
    expect(screen.getByText(/^Resets in /)).toBeInTheDocument()
  })

  it('shows a dash while loading', () => {
    render(<UsageMeter usage={null} variant="compact" now={NOW} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('never shows the old credit wording', () => {
    const { container } = render(<UsageMeter usage={creator} variant="panel" now={NOW} />)
    expect(container.textContent).not.toMatch(/credit/i)
  })
})

describe('UsageBanner', () => {
  it('renders nothing on the server, so a dismissed banner never flashes or shifts the page', () => {
    expect(renderToString(<UsageBannerView usage={{ ...creator, usedCents: 375, extraCents: 0 }} />)).toBe('')
  })

  it('is quiet under 75%, and for staff', () => {
    const { rerender } = render(<UsageBannerView usage={{ ...creator, usedCents: 200 }} now={NOW} />)
    expect(screen.queryByTestId('usage-banner')).toBeNull()
    rerender(<UsageBannerView usage={{ ...creator, usedCents: 375, isStaff: true }} now={NOW} />)
    expect(screen.queryByTestId('usage-banner')).toBeNull()
  })

  it('warns at 75% and can be dismissed for the rest of the week', () => {
    const usage = { ...creator, usedCents: 300 }
    const { unmount } = render(<UsageBannerView usage={usage} now={NOW} />)
    expect(screen.getByTestId('usage-banner')).toHaveAttribute('data-level', 'warning')
    expect(screen.getByText("You've used 80% of this week's usage")).toBeInTheDocument()
    expect(screen.getByText(/Your weekly usage resets in 3 days/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss usage warning' }))
    expect(screen.queryByTestId('usage-banner')).toBeNull()
    expect(window.localStorage.getItem(usageBannerDismissKey('warning', usage.resetsAt))).toBe('1')
    unmount()
    // Same week: stays dismissed. Next week (new resetsAt): shows again.
    const { unmount: unmount2 } = render(<UsageBannerView usage={usage} now={NOW} />)
    expect(screen.queryByTestId('usage-banner')).toBeNull()
    unmount2()
    render(<UsageBannerView usage={{ ...usage, resetsAt: '2026-10-18T12:00:00.000Z' }} now={NOW} />)
    expect(screen.getByTestId('usage-banner')).toBeInTheDocument()
  })

  it('at 100% with extra usage: says the week is used, when it resets, and that extra usage is now used', () => {
    render(<UsageBannerView usage={{ ...creator, usedCents: 375 }} now={NOW} />)
    expect(screen.getByRole('alert')).toHaveAttribute('data-level', 'used-up')
    expect(screen.getByText("You've used all of this week's usage")).toBeInTheDocument()
    expect(screen.getByText(/It resets .*\(in 3 days\)\. Until then, your extra usage is being used — \$12\.40 left\./)).toBeInTheDocument()
  })

  it('at 100% with no extra usage: cannot be dismissed and says new work waits', () => {
    render(<UsageBannerView usage={{ ...creator, usedCents: 375, extraCents: 0 }} now={NOW} />)
    expect(screen.getByText(/New work can't start until then\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dismiss usage warning' })).toBeNull()
  })

  it('at 100% on Free: the action is See plans, with Editor picked (ENG-2251)', () => {
    render(<UsageBannerView usage={{ ...creator, plan: 'free', weeklyLimitCents: 100, usedCents: 100, extraCents: 0 }} now={NOW} />)
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/dashboard/settings?tab=billing&plan=editor')
  })

  it('at 100% on a plan: the action stays See usage', () => {
    render(<UsageBannerView usage={{ ...creator, usedCents: 375, extraCents: 0 }} now={NOW} />)
    expect(screen.getByRole('link', { name: 'See usage' })).toBeInTheDocument()
  })

  it('a dismissed 75% banner does not hide the 100% one', () => {
    window.localStorage.setItem(usageBannerDismissKey('warning', creator.resetsAt), '1')
    render(<UsageBannerView usage={{ ...creator, usedCents: 375 }} now={NOW} />)
    expect(screen.getByTestId('usage-banner')).toHaveAttribute('data-level', 'used-up')
  })

  it('the slot reads the layout provider and renders nothing outside one', () => {
    const { unmount } = render(<UsageBanner />)
    expect(screen.queryByTestId('usage-banner')).toBeNull()
    unmount()
    withUsage({ ...creator, usedCents: 375, extraCents: 0 }, <UsageBanner />)
    expect(screen.getByTestId('usage-banner')).toBeInTheDocument()
  })
})

describe('UsageCostHint', () => {
  it('shows "About X% of your week" above 2%, nothing at or under it', () => {
    const { unmount } = withUsage(creator, <UsageCostHint cents={45} />)
    expect(screen.getByTestId('usage-cost-hint')).toHaveTextContent('About 12% of your week')
    unmount()
    withUsage(creator, <UsageCostHint cents={7} />)
    expect(screen.queryByTestId('usage-cost-hint')).toBeNull()
  })

  it('says "up to" for a ceiling', () => {
    withUsage(creator, <UsageCostHint cents={45} upTo />)
    expect(screen.getByTestId('usage-cost-hint')).toHaveTextContent('Up to about 12% of your week')
  })

  it('shows nothing for staff, a 0 limit, or outside a provider', () => {
    const { unmount } = withUsage({ ...creator, isStaff: true }, <UsageCostHint cents={300} />)
    expect(screen.queryByTestId('usage-cost-hint')).toBeNull()
    unmount()
    const { unmount: u2 } = withUsage({ ...creator, weeklyLimitCents: 0 }, <UsageCostHint cents={300} />)
    expect(screen.queryByTestId('usage-cost-hint')).toBeNull()
    u2()
    render(<UsageCostHint cents={300} />)
    expect(screen.queryByTestId('usage-cost-hint')).toBeNull()
  })
})
