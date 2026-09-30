'use client'

import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { PRICING_TIERS } from '@/lib/credits/constants'
import { a47Button } from '@/components/creation/button-types'
import { cn } from '@/lib/utils'

type PricingTier = (typeof PRICING_TIERS)[number]

interface CreditPurchaseSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tier: PricingTier
  balance: number
  onConfirm: () => void
  isSubmitting?: boolean
  error?: string | null
  /** 'new-direction': S5 Review purchase in the A47 look (same content and actions). */
  appearance?: 'live' | 'new-direction'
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
  appearance = 'live',
}: CreditPurchaseSheetProps) {
  const projectedBalance = balance + tier.credits
  const exceedsLimit = projectedBalance > 100000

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
            <DialogDescription className="type-body-sm mt-1 text-muted-foreground">One-time credit purchase. Nothing is charged until Stripe.</DialogDescription>
          </div>
          <div className="flex flex-col gap-5 px-6 pb-6">
            <div className="rounded-control bg-muted p-4">
              <p className="type-label-md text-foreground">{tier.name} pack</p>
              <div className="mt-2 flex items-baseline justify-between gap-4">
                <span className="type-heading-md tabular-nums text-foreground">{formatter.format(tier.credits)} credits</span>
                <span className="type-title-lg tabular-nums text-foreground">${tier.price}</span>
              </div>
              <p className="type-body-sm mt-1 text-muted-foreground">${pricePerCredit(tier)} a credit</p>
            </div>
            <dl className="type-body-sm flex flex-col gap-3">
              <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Current balance</dt><dd className="tabular-nums text-foreground">{formatter.format(balance)} credits</dd></div>
              <div className="flex justify-between gap-4"><dt className="text-foreground">Balance after purchase</dt><dd className="type-label-md tabular-nums text-primary">{formatter.format(projectedBalance)} credits</dd></div>
            </dl>
            {exceedsLimit && <p role="alert" className="type-body-sm rounded-control bg-destructive/10 p-3 text-destructive">This purchase would exceed the 100,000-credit account limit.</p>}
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
          <DialogDescription className="mt-2">One-time credit purchase.</DialogDescription>
        </div>
        <div className="space-y-6 px-6 pb-6">
          <div className="rounded-lg bg-muted/45 px-4 py-4">
            <p className="text-sm font-medium text-foreground">{tier.name} package</p>
            <div className="mt-2 flex items-baseline justify-between gap-4"><span className="font-sans text-3xl font-bold tracking-tight text-foreground tabular-nums">{formatter.format(tier.credits)} credits</span><span className="font-sans text-xl font-semibold text-foreground tabular-nums">${tier.price}</span></div>
            <p className="mt-1 text-sm text-muted-foreground">${pricePerCredit(tier)} per credit</p>
          </div>
          <dl className="space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-muted-foreground">Current balance</dt><dd className="font-medium text-foreground tabular-nums">{formatter.format(balance)} credits</dd></div><div className="flex justify-between gap-4"><dt className="font-medium text-foreground">Balance after purchase</dt><dd className="font-semibold text-primary tabular-nums">{formatter.format(projectedBalance)} credits</dd></div></dl>
          {exceedsLimit && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">This purchase would exceed the 100,000-credit account limit.</p>}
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
