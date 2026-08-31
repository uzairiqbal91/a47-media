import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsageTab } from '../UsageTab'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('UsageTab', () => {
  it('shows the empty state when the transaction history is empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageTab />)

    expect(await screen.findByText('No credit activity yet.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/credits/transactions?limit=20')
  })

  it('retries a failed transaction-history request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'History unavailable' }, 500))
      .mockResolvedValueOnce(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageTab />)

    expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable')
    expect(screen.getByRole('heading', { name: 'Credit activity unavailable' })).toBeInTheDocument()
    expect(screen.queryByText('Generation failed')).not.toBeInTheDocument()
    expect(screen.queryByText('No credit activity yet.')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry activity' }))
    expect(await screen.findByText('No credit activity yet.')).toBeInTheDocument()
  })

  it('uses primary and destructive tones for added and used credits', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ transactions: [
      { id: 'credit-30', publisher_id: 'publisher-1', type: 'purchase', amount: 30, description: 'Credit purchase', related_run_id: null, stripe_payment_id: 'stripe-1', balance_after: 30, created_at: '2026-09-01T08:00:00.000Z' },
      { id: 'credit-4', publisher_id: 'publisher-1', type: 'deduction', amount: -4, description: 'Image generation', related_run_id: 'run-1', stripe_payment_id: null, balance_after: 26, created_at: '2026-09-01T07:00:00.000Z' },
    ] })))
    render(<UsageTab />)

    await screen.findByText('+30')
    expect(screen.getByText('+30')).toHaveClass('text-primary')
    expect(screen.getByText('-4')).toHaveClass('text-destructive')
  })
})
