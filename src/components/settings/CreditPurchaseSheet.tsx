'use client'

import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import type { PRICING_TIERS } from '@/lib/credits/constants'

type PricingTier = (typeof PRICING_TIERS)[number]

interface CreditPurchaseSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tier: PricingTier
  balance: number
  onConfirm: () => void
  isSubmitting?: boolean
  error?: string | null
}

const formatter = new Intl.NumberFormat('en-US')

function pricePerCredit(tier: PricingTier) {
  return tier.perCredit.toFixed(tier.perCredit < 0.2 ? 3 : 2)
}

export function CreditPurchaseSheet({
  open,
  onOpenChange,
  tier,
  balance,
  onConfirm,
  isSubmitting = false,
  error = null,
}: CreditPurchaseSheetProps) {
  const projectedBalance = balance + tier.credits
  const exceedsLimit = projectedBalance > 100000

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        aria-label="Review purchase"
        className="theme-creator inset-x-0 bottom-0 z-[60] max-h-[min(42rem,calc(100dvh-env(safe-area-inset-bottom)))] rounded-t-2xl border-border bg-card p-0 sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:w-[28rem] sm:-translate-x-1/2 sm:rounded-lg"
      >
        <div className="mx-auto mt-3 h-1 w-10 rounded-full bg-muted-foreground/30 sm:hidden" aria-hidden="true" />
        <div className="border-b border-border px-6 pb-5 pt-6">
          <SheetTitle className="font-display text-2xl font-medium">Review purchase</SheetTitle>
          <SheetDescription className="mt-1">One-time credit purchase. You’ll complete payment securely with Stripe.</SheetDescription>
        </div>
        <div className="space-y-5 px-6 py-5">
          <div className="border border-border bg-background p-4">
            <p className="text-sm font-medium text-foreground">{tier.name} package</p>
            <div className="mt-2 flex items-baseline justify-between gap-4"><span className="font-display text-3xl font-medium text-foreground">{formatter.format(tier.credits)} credits</span><span className="text-lg font-semibold text-foreground">${tier.price}</span></div>
            <p className="mt-1 text-sm text-muted-foreground">${pricePerCredit(tier)} per credit</p>
          </div>
          <dl className="space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-muted-foreground">Current balance</dt><dd className="font-medium text-foreground">{formatter.format(balance)} credits</dd></div><div className="flex justify-between gap-4 border-t border-border pt-3"><dt className="font-medium text-foreground">Balance after purchase</dt><dd className="font-semibold text-primary">{formatter.format(projectedBalance)} credits</dd></div></dl>
          {exceedsLimit && <p role="alert" className="border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">This purchase would exceed the 100,000-credit account limit.</p>}
          {error && <p role="alert" className="border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
        </div>
        <div className="flex flex-col-reverse gap-3 border-t border-border px-6 py-4 safe-bottom-inset sm:flex-row sm:justify-end">
          <SheetClose asChild><Button type="button" variant="outline" className="min-h-11" disabled={isSubmitting}>Cancel</Button></SheetClose>
          <Button type="button" className="min-h-11" disabled={isSubmitting || exceedsLimit} onClick={onConfirm}>{isSubmitting ? 'Opening secure checkout…' : `Continue to payment — $${tier.price}`}</Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
