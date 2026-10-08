import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GenerationStatePanel, stateFor } from './GenerationStatePanel'

describe('stateFor', () => {
  it('reports an explicit refund from the persisted refund field', () => {
    expect(stateFor({ status: 'failed', creditsCharged: 10, creditsRefunded: true }).message)
      .toContain('$0.10 of usage was returned')
  })

  it('does not invent a refund when a charge could not be returned', () => {
    expect(stateFor({ status: 'failed', creditsCharged: 10, creditsRefunded: false }).message)
      .toContain('could not be returned automatically')
  })

  it('keeps processing actionable with cancel', () => {
    expect(stateFor({ status: 'processing' }).action).toBe('cancel')
  })

  it('does not make a money claim when the charge is unknown', () => {
    expect(stateFor({ status: 'failed', creditsCharged: 10, creditsRefunded: false, chargeKnown: false }).message)
      .not.toMatch(/refunded|could not be returned/i)
  })
})

describe('GenerationStatePanel', () => {
  it.each(['light', 'stage'] as const)('formats insufficient usage in dollars on the %s surface', (tone) => {
    render(<GenerationStatePanel status="low-credit" required={125} balance={75} tone={tone} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Not enough usage left')
    expect(screen.getByText('Needs $1.25 · $0.75 left')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add usage' })).toHaveAttribute('href', '/dashboard/settings?tab=credits')
    expect(screen.queryByText(/credits/i)).not.toBeInTheDocument()
  })

  it('renders a safe retry action for failures', () => {
    const onRetry = vi.fn()
    render(<GenerationStatePanel status="failed" errorMessage="Provider unavailable" onRetry={onRetry} />)
    expect(screen.getByText(/Provider unavailable/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Retry' }).click()
    expect(onRetry).toHaveBeenCalledOnce()
  })
})
