import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PRICING_TIERS } from '@/lib/credits/constants'

const { search, refresh, replace, balance, toast } = vi.hoisted(() => ({
  search: { value: '' }, refresh: vi.fn(), replace: vi.fn(), balance: { value: 720 }, toast: { error: vi.fn(), message: vi.fn() },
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

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); search.value = ''; balance.value = 720 })

describe('BillingTab', () => {
  it('renders every canonical package and marks the canonical popular tier', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    for (const tier of PRICING_TIERS) expect(screen.getByText(tier.name)).toBeInTheDocument()
    expect(screen.getByText('Most popular')).toBeInTheDocument()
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

  it('refreshes after a successful Stripe return and only announces a positive live-balance delta', async () => {
    search.value = 'success=true'
    const fetchMock = vi.fn().mockResolvedValue(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<BillingTab />)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    balance.value = 900
    rerender(<BillingTab />)
    expect(await screen.findByRole('status')).toHaveTextContent('Credits added: +180')
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })

  it('shows the no-charge message for a cancelled Stripe return', async () => {
    search.value = 'cancelled=true'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [] })))
    render(<BillingTab />)
    await waitFor(() => expect(toast.message).toHaveBeenCalledWith('Purchase cancelled. No charges were made.'))
    expect(replace).toHaveBeenCalledWith('/dashboard/settings?tab=billing')
  })
})
