'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Plus } from 'lucide-react'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import { PlainButton } from '@/components/ui/plain-button'
import Link from 'next/link'
import { OUT_OF_USAGE_CODE } from '@/lib/billing/upgrade'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'

/**
 * Wraps a studio's real submit call. Returns the same result so the caller can still
 * branch on it — the sheet reads it, it does not swallow it.
 */
interface CreationSubmitOptions {
  /** Intermediate accepted steps can keep the form open for a later final submission. */
  dismissOnAccepted?: boolean
}

export type CreationSubmit = (
  run: () => Promise<SubmitResult>,
  options?: CreationSubmitOptions,
) => Promise<SubmitResult>

interface CreationSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Heading, e.g. "New video". Also the sheet's accessible name. */
  title: string
  description: string
  /** The floating trigger's label and accessible name, e.g. "Create video". */
  triggerLabel: string
  /** Receives the submit wrapper the form must route its submission through. */
  children: (submit: CreationSubmit) => React.ReactNode
}

/**
 * The phone creation surface: a floating trigger over the results, and the generator
 * form in a height-capped bottom sheet drawn over them.
 *
 * Results-first is the whole point (KD1) — three of the four things the customer came
 * to do start with seeing what is already there — so creation costs one tap and gives
 * the screen straight back.
 *
 * Below `lg` only. The desktop split-pane is untouched, which is why the trigger and
 * the sheet are both `lg:hidden`.
 *
 * This is a creation-sheet primitive, not a studio shell (KTD3). It owns the sheet, the
 * trigger, and what happens to a submit result. It knows nothing about any studio's
 * form, and it must not grow to.
 */
export function CreationSheet({
  open,
  onOpenChange,
  title,
  description,
  triggerLabel,
  children,
}: CreationSheetProps) {
  const [refusal, setRefusal] = useState<{ reason: string; detail?: string; code?: string } | null>(null)
  const moreUsage = useMoreUsageLink()

  // A refusal belongs to the attempt that caused it. Reopening the sheet is a new
  // attempt, so it starts clean rather than re-accusing the user of the last one.
  useEffect(() => {
    if (!open) setRefusal(null)
  }, [open])

  const submit = useCallback<CreationSubmit>(
    async (run, options) => {
      setRefusal(null)
      const result = await run()
      if (result.accepted) {
        if (options?.dismissOnAccepted !== false) {
          // R9 — hand the results view back with the new job already pending in it.
          onOpenChange(false)
        }
      } else {
        // R25 — stay open. The reason renders inside the sheet, where the on-screen
        // keyboard cannot cover it, and it does not time out.
        setRefusal({ reason: result.reason, detail: result.detail, code: result.code })
      }
      return result
    },
    [onOpenChange]
  )

  return (
    <>
      {/* Full-width phone action above the tab bar. `z-[25]` is the
          floating-indicator rung — above content, below the sheet it opens. */}
      <PlainButton
        onClick={() => onOpenChange(true)}
        aria-label={triggerLabel}
        className="fixed inset-x-4 above-mobile-nav z-[25] flex h-14 min-h-[44px] items-center justify-center rounded-xl border border-primary bg-primary px-14 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 lg:hidden"
      >
        <span>{triggerLabel}</span>
        <span
          className="absolute right-3 flex h-9 w-9 items-center justify-center rounded-full bg-primary-foreground text-primary"
          aria-hidden="true"
        >
          <Plus className="h-5 w-5" />
        </span>
      </PlainButton>

      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        className="lg:hidden"
      >
        {refusal && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-sm border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            <div>
              <p>{refusal.reason}</p>
              {refusal.detail && <p className="mt-1 text-destructive/80">{refusal.detail}</p>}
              {refusal.code === OUT_OF_USAGE_CODE && (
                <Link href={moreUsage.href} className="mt-2 inline-block font-semibold underline underline-offset-2">
                  {moreUsage.label}
                </Link>
              )}
            </div>
          </div>
        )}
        {children(submit)}
      </BottomSheet>
    </>
  )
}
