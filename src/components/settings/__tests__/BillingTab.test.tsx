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
    billingInterval: null,
    cancelAtPeriodEnd: false,
    hasCustomer: false,
    isStaff: false,
    canBuyExtraUsage: false,
    extraCents: 660,
    nextExpiry: null,
    wallOffer: null,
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
  it('shows the three plans on sale compared with Free, never a weekly dollar amount (ENG-1637, ENG-2258)', async () => {
    render(<BillingTab />)
    const plans = await screen.findByRole('list', { name: 'Plans' })
    expect(within(plans).queryByText('Creator')).not.toBeInTheDocument()
    expect(within(plans).queryByText(/\$19/)).not.toBeInTheDocument()
    for (const [label, price, times] of [['Editor', '$49', 10], ['Producer', '$99', 22], ['Publisher', '$300', 69]] as const) {
      const card = within(plans).getByText(label).closest('button')!
      expect(card).toHaveTextContent(price)
      expect(card).toHaveTextContent(`About ${times}× the usage of Free`)
      expect(card).not.toHaveTextContent(/\$[\d.]+ (of usage )?a week/)
    }
    expect(screen.getByText('a little usage every week', { exact: false })).toBeInTheDocument()
    // ENG-2251: each card says what the plan makes, from the pricing page's examples.
    expect(within(plans).getByText('Editor').closest('button')!).toHaveTextContent('About 37 images or 11 short videos a week')
    expect(screen.getByRole('link', { name: 'Compare plans' })).toHaveAttribute('href', '/pricing')
  })

  it('shows the wall offer and checks out Editor with it (ENG-2255)', async () => {
    billing = status({ wallOffer: { endsAt: new Date(Date.now() + 10 * 3_600_000).toISOString() } })
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ url: 'https://checkout.stripe.com/x' })))
    render(<BillingTab />)
    expect(await screen.findByText(/50% off your first month of Editor: \$24\.50, then \$49\/month\./)).toBeInTheDocument()
    expect(screen.getByText(/Ends in 10 hours/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Pick Editor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $24.50 first month' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({
      body: JSON.stringify({ kind: 'plan', plan: 'editor', offer: 'wall' }),
    })))
  })

  it('switches the plan cards and checkout to yearly (ENG-2257)', async () => {
    render(<BillingTab />)
    const plans = await screen.findByRole('list', { name: 'Plans' })
    await userEvent.click(screen.getByRole('radio', { name: 'Yearly · 2 months free' }))
    expect(within(plans).getByText('Editor').closest('button')!).toHaveTextContent('$490 /year')
    await userEvent.click(within(plans).getByRole('button', { name: /Editor/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $490/year' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({
      body: JSON.stringify({ kind: 'plan', plan: 'editor', interval: 'year' }),
    })))
  })

  it('picks the plan a See plans link names (ENG-2251)', async () => {
    search.value = 'tab=billing&plan=editor'
    render(<BillingTab />)
    const plans = await screen.findByRole('list', { name: 'Plans' })
    expect(within(plans).getByText('Editor').closest('button')!).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Continue to secure payment — $49/month' })).toBeInTheDocument()
  })

  it('shows this week as a % bar and extra usage in dollars, with no weekly dollar amount (ENG-1637)', async () => {
    const { container } = render(<BillingTab />)
    await screen.findByRole('list', { name: 'Plans' })
    expect(screen.getByRole('progressbar', { name: 'Weekly usage' })).toHaveAttribute('aria-valuenow', '40')
    expect(screen.getByText('40% used')).toBeInTheDocument()
    expect(screen.getByText('$6.60 left')).toBeInTheDocument()
    expect(container).not.toHaveTextContent(/left this week|\$0\.60|\$1\.00|of usage a week/)
  })

  it('sends the chosen plan to checkout and points promo codes at the payment page', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ error: 'Stripe error: down' }, 502)))
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: /Publisher/ }))
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByText('Have a promo code? You can enter it on the payment page.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $300/month' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ kind: 'plan', plan: 'publisher' }),
    })))
    expect(await screen.findByRole('alert')).toHaveTextContent('Stripe error')
  })

  it('shows the reason a checkout was refused, not just "Forbidden" (ENG-2323)', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/billing' ? json(billing) : json({ error: 'Forbidden', message: 'Your access is review-only.' }, 403)))
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: /Editor/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to secure payment — $49/month' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Your access is review-only.')
    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument()
  })

  it('does not sell extra usage without a plan', async () => {
    render(<BillingTab />)
    expect(await screen.findByText('Extra usage is for people on a plan. Choose a plan first.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Buy $20' })).not.toBeInTheDocument()
  })

  it('does not say "choose a plan" while the plan is still loading (ENG-1654)', async () => {
    let finish: (value: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve }))
    render(<BillingTab />)
    expect(screen.getByText('Loading your plan…')).toBeInTheDocument()
    expect(screen.queryByText(/Choose a plan first/)).not.toBeInTheDocument()
    finish(json(status({ subscribedPlan: 'creator', planState: 'active', canBuyExtraUsage: true })))
    expect(await screen.findByRole('button', { name: 'Buy $20' })).toBeInTheDocument()
    expect(screen.queryByText(/Choose a plan first/)).not.toBeInTheDocument()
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
    expect(screen.getByText(/about 10× the usage of Free/)).toBeInTheDocument()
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

function signalThatTimesOut(): AbortSignal {
  const controller = new AbortController()
  queueMicrotask(() => {
    controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
  })
  return controller.signal
}

function stallUntilAbort(_url: string, init?: RequestInit): Promise<Response> {
  const signal = init?.signal
  return new Promise((_resolve, reject) => {
    if (!signal) {
      reject(new Error('missing abort signal'))
      return
    }
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

describe('BillingTab — plan load timeout', () => {
  it('shows the plan after one timed-out attempt', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => signalThatTimesOut())
    onTestFinished(() => timeout.mockRestore())
    let attempts = 0
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url !== '/api/billing') return json({ error: 'unexpected' }, 500)
      attempts += 1
      if (attempts === 1) return stallUntilAbort(url, init)
      return json(status({
        subscribedPlan: 'creator', planState: 'active', canBuyExtraUsage: true, currentPeriodEnd: '2026-12-08T00:00:00Z',
      }))
    })
    render(<BillingTab />)
    expect(await screen.findByText(/Renews on/)).toBeInTheDocument()
    expect(attempts).toBe(2)
    expect(timeout).toHaveBeenCalledTimes(2)
    expect(timeout).toHaveBeenNthCalledWith(1, 10_000)
    expect(timeout).toHaveBeenNthCalledWith(2, 10_000)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Loading your plan…')).not.toBeInTheDocument()
  })

  it('shows the plan error after the retry times out, and Try again loads the plan', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => signalThatTimesOut())
    onTestFinished(() => timeout.mockRestore())
    let attempts = 0
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url !== '/api/billing') return json({ error: 'unexpected' }, 500)
      attempts += 1
      if (attempts < 3) return stallUntilAbort(url, init)
      return json(status())
    })
    render(<BillingTab />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your plan")
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Loading your plan…')).not.toBeInTheDocument()
    expect(attempts).toBe(2)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('list', { name: 'Plans' })).toBeInTheDocument()
    expect(attempts).toBe(3)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not retry a refused plan load', async () => {
    fetchMock.mockImplementation((url: string) => json({ error: 'nope' }, url === '/api/billing' ? 401 : 500))
    render(<BillingTab />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your plan")
    expect(fetchMock).toHaveBeenCalledTimes(1)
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
