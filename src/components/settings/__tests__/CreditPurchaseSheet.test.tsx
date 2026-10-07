import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CreditPurchaseSheet } from '../CreditPurchaseSheet'
import { PRICING_TIERS } from '@/lib/credits/constants'
import { formatUsageDollars } from '@/lib/usage/prices'
import { packUsageCents } from '@/lib/usage/pack-usage'

afterEach(() => vi.restoreAllMocks())

describe('CreditPurchaseSheet', () => {
  const tier = PRICING_TIERS.find((item) => item.name === 'Pro')!

  it('reviews the selected package using the live balance and canonical tier values', () => {
    render(
      <CreditPurchaseSheet
        open
        onOpenChange={vi.fn()}
        tier={tier}
        balance={720}
        onConfirm={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog', { name: 'Review purchase' })
    expect(dialog).toHaveClass('theme-creator', 'z-[70]', 'max-w-md')
    expect(screen.getByRole('heading', { name: 'Review purchase' })).toHaveClass('font-sans')
    expect(screen.getByText('One-time purchase of extra usage.')).toBeInTheDocument()
    expect(screen.getByText('Payment is securely processed by Stripe.')).toBeInTheDocument()
    expect(screen.getByText(`${formatUsageDollars(packUsageCents(tier.credits))} of usage`)).toBeInTheDocument()
    expect(screen.getByText(formatUsageDollars(720))).toBeInTheDocument()
    expect(screen.getByText(formatUsageDollars(720 + packUsageCents(tier.credits)))).toBeInTheDocument()
    expect(screen.getByText(`${formatUsageDollars(Math.round(packUsageCents(tier.credits) / tier.price))} of usage per $1`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Continue to secure payment — $${tier.price}` })).toBeInTheDocument()
  })

  it('cancels without starting payment and keeps focus in the mobile modal', async () => {
    const onOpenChange = vi.fn()
    const onConfirm = vi.fn()
    render(<><button>Bottom navigation</button><CreditPurchaseSheet open onOpenChange={onOpenChange} tier={tier} balance={0} onConfirm={onConfirm} /></>)

    const dialog = screen.getByRole('dialog', { name: 'Review purchase' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onConfirm).not.toHaveBeenCalled()
    const bottomNavigation = screen.getByText('Bottom navigation').closest('button')!
    expect(bottomNavigation.closest('[aria-hidden="true"]')).not.toBeNull()
    bottomNavigation.focus()
    await userEvent.tab()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('prevents a duplicate checkout confirmation while the request is running', async () => {
    const onConfirm = vi.fn()
    render(<CreditPurchaseSheet open onOpenChange={vi.fn()} tier={tier} balance={0} onConfirm={onConfirm} isSubmitting />)

    const confirm = screen.getByRole('button', { name: 'Opening secure checkout…' })
    expect(confirm).toBeDisabled()
    await userEvent.click(confirm)
    expect(onConfirm).not.toHaveBeenCalled()
  })
})
