import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PRICING_TIERS } from '@/lib/credits/constants'

const { search, refresh, replace, balance, toast } = vi.hoisted(() => ({
  search: { value: '' }, refresh: vi.fn(), replace: vi.fn(), balance: { value: 720 as number | null }, toast: { error: vi.fn(), message: vi.fn() },
}))

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search.value),
  useRouter: () => ({ replace }),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: balance.value, refresh }) }))
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => true }))
vi.mock('sonner', () => ({ toast }))

import { BillingTab } from '../BillingTab'

function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); sessionStorage.clear(); search.value = ''; balance.value = 720 })

describe('BillingTab', () => {
  it('renders every canonical package and marks the canonical popular tier', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    for (const tier of PRICING_TIERS) expect(screen.getByText(tier.name)).toBeInTheDocument()
    expect(screen.getByText('Most popular')).toBeInTheDocument()
  })

  it('shows a retryable transaction error without changing checkout controls', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'History unavailable' }, 500)).mockResolvedValueOnce(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<BillingTab />)
    expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable')
    await userEvent.click(screen.getByRole('button', { name: 'Retry activity' }))
    expect(await screen.findByText('No credit activity yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose Pro' })).toBeEnabled()
  })

  it('opens review before checkout and sends only the selected canonical tier on confirmation', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ transactions: [] })).mockResolvedValueOnce(response({}))
    vi.stubGlobal('fetch', fetchMock)
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Pro' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Continue to payment — $310' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/checkout/session', expect.objectContaining({ method: 'POST', body: JSON.stringify({ tierName: 'Pro' }) })))
  })

  it('keeps the review open and reports a checkout error', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ transactions: [] })).mockResolvedValueOnce(response({ error: 'Payment unavailable' }, 500))
    vi.stubGlobal('fetch', fetchMock)
    render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Pro' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to payment — $310' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Payment unavailable')
    expect(screen.getByRole('dialog', { name: 'Review purchase' })).toBeInTheDocument()
  })

  it('does not open packages that would exceed the credit ceiling', async () => {
    balance.value = 99_000
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    expect(await screen.findAllByRole('button', { name: 'Exceeds limit' })).not.toHaveLength(0)
    for (const button of screen.getAllByRole('button', { name: 'Exceeds limit' })) expect(button).toBeDisabled()
  })

  it('uses the persisted pre-checkout balance on a full-page successful Stripe return', async () => {
    search.value = 'success=true'
    sessionStorage.setItem('a47:billing:pre-checkout-balance', '720')
    balance.value = 900
    const fetchMock = vi.fn().mockResolvedValue(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<BillingTab />)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(await screen.findByRole('status')).toHaveTextContent('Credits added: +180')
    expect(sessionStorage.getItem('a47:billing:pre-checkout-balance')).toBeNull()
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })

  it('does not show credits added without a valid pre-checkout balance', async () => {
    search.value = 'success=true'
    balance.value = 900
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('does not persist or announce a purchase when the pre-checkout balance was unknown', async () => {
    balance.value = null
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ transactions: [] }))
      .mockResolvedValueOnce(response({ url: 'https://checkout.stripe.test/session' }))
    vi.stubGlobal('fetch', fetchMock)
    const navigationError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rerender } = render(<BillingTab />)
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Pro' }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue to payment — $310' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(sessionStorage.getItem('a47:billing:pre-checkout-balance')).toBeNull()
    navigationError.mockRestore()
    search.value = 'success=true'
    balance.value = 900
    rerender(<BillingTab />)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('shows the no-charge message for a cancelled Stripe return', async () => {
    search.value = 'cancelled=true'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    await waitFor(() => expect(toast.message).toHaveBeenCalledWith('Purchase cancelled. No charges were made.'))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })
})
