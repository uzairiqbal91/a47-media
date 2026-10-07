'use client'

import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { PRICING_TIERS } from '@/lib/credits/constants'
import { a47Button } from '@/components/creation/button-types'
import { cn } from '@/lib/utils'
import { formatUsageDollars } from '@/lib/usage/prices'
import { packUsageCents } from '@/lib/usage/pack-usage'

type PricingTier = (typeof PRICING_TIERS)[number]

interface CreditPurchaseSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tier: PricingTier
  /** ENG-1142: usage left, in US cents (weekly left + extra). */
  balance: number
  /** Extra usage in cents — the part a pack adds to, checked against the ceiling. Defaults to `balance`. */
  extraCents?: number
  onConfirm: () => void
  isSubmitting?: boolean
  error?: string | null
  /** 'new-direction': S5 Review purchase in the A47 look (same content and actions). */
  appearance?: 'live' | 'new-direction'
}

/** `credits.balance` ceiling in cents ($100,000 of extra usage). */
const EXTRA_USAGE_CEILING_CENTS = 10_000_000

function usagePerDollar(tier: PricingTier) {
  return formatUsageDollars(Math.round(packUsageCents(tier.credits) / tier.price))
}

export function CreditPurchaseSheet({
  open,
  onOpenChange,
  tier,
  balance,
  extraCents,
  onConfirm,
  isSubmitting = false,
  error = null,
  appearance = 'live',
}: CreditPurchaseSheetProps) {
  const packCents = packUsageCents(tier.credits)
  const projectedBalance = balance + packCents
  const exceedsLimit = (extraCents ?? balance) + packCents > EXTRA_USAGE_CEILING_CENTS

  if (appearance === 'new-direction') {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          aria-label="Review purchase"
          overlayClassName="z-[60] bg-overlay"
          className="theme-creator theme-a47 z-[70] w-[calc(100%-1.5rem)] max-w-md gap-0 overflow-hidden rounded-card border-0 bg-card p-0 shadow-overlay"
        >
          <div className="px-6 pb-4 pt-6 pr-14">
            <DialogTitle className="type-heading-md text-foreground">Review purchase</DialogTitle>
            <DialogDescription className="type-body-sm mt-1 text-muted-foreground">One-time purchase of extra usage. Nothing is charged until Stripe.</DialogDescription>
          </div>
          <div className="flex flex-col gap-5 px-6 pb-6">
            <div className="rounded-control bg-muted p-4">
              <p className="type-label-md text-foreground">{tier.name} pack</p>
              <div className="mt-2 flex items-baseline justify-between gap-4">
                <span className="type-heading-md tabular-nums text-foreground">{formatUsageDollars(packCents)} of usage</span>
                <span className="type-title-lg tabular-nums text-foreground">${tier.price}</span>
              </div>
              <p className="type-body-sm mt-1 text-muted-foreground">{usagePerDollar(tier)} of usage per $1</p>
            </div>
            <dl className="type-body-sm flex flex-col gap-3">
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Usage left now</dt><dd className="tabular-nums text-foreground">{formatUsageDollars(balance)}</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-foreground">Usage left after purchase</dt><dd className="type-label-md tabular-nums text-primary">{formatUsageDollars(projectedBalance)}</dd></div>
            </dl>
            {exceedsLimit && <p role="alert" className="type-body-sm rounded-control bg-destructive/10 p-3 text-destructive">This purchase would exceed the $100,000 extra-usage limit.</p>}
            {error && <p role="alert" className="type-body-sm rounded-control bg-destructive/10 p-3 text-destructive">{error}</p>}
          </div>
          <div className="flex flex-col gap-3 border-t border-border px-6 py-4 safe-bottom-inset">
            <Button type="button" className={cn(a47Button({ type: 'primary' }), 'w-full')} disabled={isSubmitting || exceedsLimit} onClick={onConfirm}>
              {isSubmitting ? 'Opening secure checkout…' : `Continue to secure payment — $${tier.price}`}
            </Button>
            <DialogClose asChild><Button type="button" className={cn(a47Button({ type: 'ghost' }), 'w-full')} disabled={isSubmitting}>Cancel</Button></DialogClose>
            <p className="type-caption text-center text-muted-foreground">Payment is securely processed by Stripe.</p>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-label="Review purchase"
        overlayClassName="z-[60] bg-black/70"
        className="theme-creator z-[70] w-[calc(100%-1.5rem)] max-w-md gap-0 overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl"
      >
        <div className="px-6 pb-4 pt-6 pr-14">
          <DialogTitle className="font-sans text-xl font-semibold tracking-tight text-foreground">Review purchase</DialogTitle>
          <DialogDescription className="mt-2">One-time purchase of extra usage.</DialogDescription>
        </div>
        <div className="space-y-6 px-6 pb-6">
          <div className="rounded-lg bg-muted/45 px-4 py-4">
            <p className="text-sm font-medium text-foreground">{tier.name} package</p>
            <div className="mt-2 flex items-baseline justify-between gap-4"><span className="font-sans text-3xl font-bold tracking-tight text-foreground tabular-nums">{formatUsageDollars(packCents)} of usage</span><span className="font-sans text-xl font-semibold text-foreground tabular-nums">${tier.price}</span></div>
            <p className="mt-1 text-sm text-muted-foreground">{usagePerDollar(tier)} of usage per $1</p>
          </div>
          <dl className="space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-muted-foreground">Usage left now</dt><dd className="font-medium text-foreground tabular-nums">{formatUsageDollars(balance)}</dd></div><div className="flex justify-between gap-4"><dt className="font-medium text-foreground">Usage left after purchase</dt><dd className="font-semibold text-primary tabular-nums">{formatUsageDollars(projectedBalance)}</dd></div></dl>
          {exceedsLimit && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">This purchase would exceed the $100,000 extra-usage limit.</p>}
          {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        </div>
        <div className="border-t border-border px-6 py-4 safe-bottom-inset">
          <p className="mb-3 text-xs text-muted-foreground">Payment is securely processed by Stripe.</p>
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <DialogClose asChild><Button type="button" variant="ghost" className="min-h-11" disabled={isSubmitting}>Cancel</Button></DialogClose>
            <Button type="button" className="min-h-11" disabled={isSubmitting || exceedsLimit} onClick={onConfirm}>{isSubmitting ? 'Opening secure checkout…' : `Continue to secure payment — $${tier.price}`}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
