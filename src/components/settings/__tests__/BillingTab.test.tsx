import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BillingStatus } from '@/lib/billing/status-types'

const { search, refresh, replace, toast } = vi.hoisted(() => ({
  search: { value: '' }, refresh: vi.fn(), replace: vi.fn(), toast: { error: vi.fn(), message: vi.fn() },
}))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
  useRouter: () => ({ replace }),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({
    balance: 720,
    usage: { plan: 'free', weeklyLimitCents: 100, usedCents: 40, resetsAt: null, extraCents: 660, isStaff: false },
    refresh,
  }),
}))
vi.mock('sonner', () => ({ toast }))

import { BillingTab } from '../BillingTab'

function status(over: Partial<BillingStatus> = {}): BillingStatus {
  return {
    plan: 'free',
    subscribedPlan: null,
    planState: 'none',
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    hasCustomer: false,
    isStaff: false,
    canBuyExtraUsage: false,
    extraCents: 660,
    nextExpiry: null,
    autoReload: { enabled: false, monthlyCapCents: 10_000, spentThisMonthCents: 0, disabledReason: null },
    ...over,
  }
}

function json(body: unknown, statusCode = 200) {
  return new Response(JSON.stringify(body), { status: statusCode, headers: { 'Content-Type': 'application/json' } })
}

let billing: BillingStatus
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  billing = status()
  fetchMock = vi.fn(async (url: string) => (url === '/api/billing' ? json(billing) : json({ error: 'unexpected' }, 500)))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); search.value = '' })

describe('BillingTab — no plan yet', () => {
  it('shows the four monthly plans with their weekly usage', async () => {
    render(<BillingTab />)
    const plans = await screen.findByRole('list', { name: 'Plans' })
    for (const [label, price, weekly] of [['Creator', '$19', '$3.75'], ['Editor', '$49', '$10.25'], ['Producer', '$99', '$21.50'], ['Publisher', '$300', '$69.00']]) {
      const card = within(plans).getByText(label).closest('button')!
      expect(card).toHaveTextContent(price)
      expect(card).toHaveTextContent(`${weekly} of usage a week`)
    }
  })

  it('sends the chosen plan and an optional promo code to checkout', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ error: 'That promo code takes Editor below $44.42 a month' }, 400)))
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: /Editor/ }))
    await userEvent.type(screen.getByLabelText('Promo code (optional)'), 'SAVE10')
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $49/month' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ kind: 'plan', plan: 'editor', promoCode: 'SAVE10' }),
    })))
    expect(await screen.findByRole('alert')).toHaveTextContent('below $44.42')
  })

  it('offers no promo code box on Publisher', async () => {
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: /Publisher/ }))
    expect(screen.queryByLabelText('Promo code (optional)')).not.toBeInTheDocument()
    expect(screen.getByText("Promo codes don't apply to Publisher.")).toBeInTheDocument()
  })

  it('does not sell extra usage without a plan', async () => {
    render(<BillingTab />)
    expect(await screen.findByText('Extra usage is for people on a plan. Choose a plan first.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Buy $20' })).not.toBeInTheDocument()
  })
})

describe('BillingTab — on a plan', () => {
  beforeEach(() => {
    billing = status({
      plan: 'editor', subscribedPlan: 'editor', planState: 'active', currentPeriodEnd: '2026-11-08T00:00:00Z',
      hasCustomer: true, canBuyExtraUsage: true, nextExpiry: { at: '2027-10-08T00:00:00Z', cents: 2000 },
    })
  })

  it('shows the plan and opens the Stripe portal from Manage plan', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ url: 'https://billing.stripe.com/p/session' })))
    render(<BillingTab />)
    expect(await screen.findByText(/Renews on/)).toBeInTheDocument()
    expect(screen.getByText('Editor')).toBeInTheDocument()
    const assign = vi.fn()
    const original = window.location
    Object.defineProperty(window, 'location', { value: { set href(v: string) { assign(v) } }, configurable: true, writable: true })
    onTestFinished(() => { Object.defineProperty(window, 'location', { value: original, configurable: true, writable: true }) })
    expect(screen.queryByRole('list', { name: 'Plans' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Manage plan' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/billing/portal', expect.objectContaining({ method: 'POST' })))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session'))
  })

  it('sells $20 / $50 / $100 / $500 of extra usage and shows the next expiry', async () => {
    render(<BillingTab />)
    const amounts = await screen.findByRole('list', { name: 'Extra usage amounts' })
    for (const amount of [20, 50, 100, 500]) expect(within(amounts).getByRole('button', { name: `Buy $${amount}` })).toBeEnabled()
    expect(screen.getByText(/\$20\.00 of extra usage expires on/)).toBeInTheDocument()
    await userEvent.click(within(amounts).getByRole('button', { name: 'Buy $100' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({
      body: JSON.stringify({ kind: 'extra_usage', amountUsd: 100 }),
    })))
  })

  it('saves auto-reload with a monthly cap in dollars', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ enabled: true, monthlyCapCents: 6000 })))
    render(<BillingTab />)
    await userEvent.click(await screen.findByLabelText('Auto-reload on'))
    const cap = screen.getByLabelText('Monthly limit ($)')
    await userEvent.clear(cap)
    await userEvent.type(cap, '60')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/billing/auto-reload', expect.objectContaining({
      body: JSON.stringify({ enabled: true, monthlyCapUsd: 60 }),
    })))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
  })

  it('says why auto-reload stopped', async () => {
    billing = { ...billing, autoReload: { ...billing.autoReload, disabledReason: 'Auto-reload payment failed: Your card was declined.' } }
    render(<BillingTab />)
    expect(await screen.findByText('Auto-reload payment failed: Your card was declined.')).toBeInTheDocument()
  })

  it('explains a paused plan after a failed payment, and that extra usage still works', async () => {
    billing = { ...billing, plan: 'none', planState: 'paused', canBuyExtraUsage: false }
    render(<BillingTab />)
    expect(await screen.findByText(/weekly usage is paused/)).toHaveTextContent('Extra usage you bought still works.')
    expect(screen.getByRole('button', { name: 'Manage plan' })).toBeInTheDocument()
  })
})

describe('BillingTab — returning from Stripe', () => {
  it('refreshes usage and the plan after checkout', async () => {
    search.value = 'success=plan'
    render(<BillingTab />)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(toast.message).toHaveBeenCalledWith(expect.stringMatching(/plan is starting/))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })

  it('says nothing was charged after a cancelled checkout', async () => {
    search.value = 'cancelled=true'
    render(<BillingTab />)
    await waitFor(() => expect(toast.message).toHaveBeenCalledWith('Checkout cancelled. No charges were made.'))
  })
})
