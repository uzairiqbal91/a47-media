'use client'

/**
 * ENG-1142 (b) — the cost preview next to a Generate button: "About 12% of your week".
 *
 * Shows only when the action uses more than 2% of this person's weekly limit (cheap actions
 * just run). Staff and people without a weekly limit see nothing — the button already shows the
 * dollars. `cents` must come from the shared price module (src/lib/usage/prices.ts), never a
 * hand-copied number. `upTo` for a ceiling that settles down afterwards.
 */
import { useOptionalCreditBalance } from '@/components/credits/credit-balance-context'
import { costPreviewLabel } from '@/lib/usage/usage-meter'
import { cn } from '@/lib/utils'

/** The label for `cents`, or null. Safe outside a usage provider (null there). */
export function useCostPreview(cents: number | null | undefined, options: { upTo?: boolean } = {}): string | null {
  const ctx = useOptionalCreditBalance()
  if (cents == null) return null
  return costPreviewLabel(cents, ctx?.usage ?? null, options)
}

function sentenceCase(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function UsageCostHint({
  cents,
  upTo = false,
  className,
}: {
  cents: number | null | undefined
  upTo?: boolean
  className?: string
}) {
  const label = useCostPreview(cents, { upTo })
  if (!label) return null
  return (
    <p data-testid="usage-cost-hint" className={cn('text-xs text-muted-foreground', className)}>
      {sentenceCase(label)}
    </p>
  )
}
