'use client'

/**
 * A47 New Direction · Pack card (Figma 88:1086: State = Default / Selected, Best value). Batch 2, S4.
 * Goes to: src/components/account/pack-card.tsx
 * Used by: BillingTab (appearance="new-direction"). Packs and prices are today's PRICING_TIERS.
 *
 * One button per pack: name (+ "Best value" on the popular tier) · extra usage in dollars · price
 * (heading/md) · usage per $1 (always shown, so packs compare honestly) · "Choose {name}". It opens
 * Review purchase; nothing is charged from the card. Disabled over the $100,000 extra-usage limit.
 * ENG-1142: a pack adds `credits × CENTS_PER_OLD_CREDIT` cents of extra usage until plans arrive.
 */

import { cn } from '@/lib/utils'
import { formatUsageDollars } from '@/lib/usage/prices'
import { packUsageCents } from '@/lib/usage/pack-usage'

export interface PackCardProps {
  name: string
  credits: number
  price: number
  /** Kept for the PRICING_TIERS shape; the card shows usage per $1 instead. */
  perCredit?: number
  bestValue?: boolean
  selected?: boolean
  disabled?: boolean
  onChoose: () => void
}

export function PackCard({ name, credits, price, bestValue = false, selected = false, disabled = false, onChoose }: PackCardProps) {
  return (
    <button
      type="button"
      data-credit-package={name}
      aria-label={disabled ? `${name}: exceeds limit` : `Choose ${name}`}
      disabled={disabled}
      onClick={onChoose}
      className={cn(
        'a47-press flex h-full w-full flex-col gap-1 rounded-card border p-4 text-left disabled:opacity-40',
        selected ? 'border-primary bg-accent' : 'border-border bg-card hover-fine:border-input',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="type-title-md text-foreground">{name}</span>
        {bestValue && <span className="type-label-sm shrink-0 whitespace-nowrap rounded-pill bg-primary-dark px-2 py-0.5 text-primary-foreground">Best value</span>}
      </span>
      <span data-testid={`credit-amount-${name}`} className="type-body-sm text-muted-foreground">{formatUsageDollars(packUsageCents(credits))} of extra usage</span>
      <span className="type-heading-md mt-3 text-foreground">${price}</span>
      <span className="type-caption text-muted-foreground">{formatUsageDollars(Math.round(packUsageCents(credits) / price))} of usage per $1</span>
      <span className="type-label-md mt-auto pt-3 text-primary">{disabled ? 'Exceeds limit' : `Choose ${name}`}</span>
    </button>
  )
}
