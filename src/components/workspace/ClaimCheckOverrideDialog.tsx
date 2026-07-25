'use client'

import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * ENG-171 U7 — the "publish anyway?" confirmation for a COMPLETED adverse claim-check verdict.
 *
 * Mirrors `DefinitiveConfirmDialog`: a confirmation flag PLUS the specific artifact it applies to.
 * Here the artifact is a hash of the exact body that was judged, so the acknowledgement cannot be
 * replayed against a different piece or against edited text (R7).
 *
 * WHAT THIS DIALOG IS FOR, AND WHAT WOULD RUIN IT
 * ----------------------------------------------
 * It exists because the alternative to a hard stop is not "no gate" — it is a gate the operator can
 * pass deliberately, with a record. But a confirmation that fires on half of everything becomes
 * background noise inside a week and gets clicked through on reflex, which is WORSE than a hard stop
 * because it looks like protection while providing none (KTD4). That is why U6's tuning lands before
 * this ships, and why the reason is shown in full rather than summarised into a shrug.
 *
 * The verdict is deliberately NOT softened in the copy. "The check found a claim your sources don't
 * support" is the thing the operator is overruling; wording it as a formality would defeat the point.
 */
export interface ClaimCheckRefusal {
  /** The judge's actionable refusal message. */
  reason: string
  /** The piece the refusal applies to. */
  outputId: string
  /** Hash of the exact body judged — echoed back with the acknowledgement. */
  bodyHash: string
}

export interface ClaimCheckOverrideDialogProps {
  refusal: ClaimCheckRefusal | null
  onCancel: () => void
  /** Re-issues the original request carrying the acknowledgement. Resolves when it settles. */
  onConfirm: (ack: { acknowledged: true; output_id: string; body_hash: string }) => Promise<void>
  /** Where this publishes to, named plainly — "your client's live site" is not the same decision
   *  as an internal dry run, and the operator deserves to know which one they are making. */
  destination: string
}

export function ClaimCheckOverrideDialog({
  refusal,
  onCancel,
  onConfirm,
  destination,
}: ClaimCheckOverrideDialogProps) {
  const [submitting, setSubmitting] = useState(false)

  const handleConfirm = async () => {
    if (!refusal) return
    setSubmitting(true)
    try {
      await onConfirm({
        acknowledged: true,
        output_id: refusal.outputId,
        body_hash: refusal.bodyHash,
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={refusal !== null}
      // Dismissal is blocked mid-flight so a stray Escape cannot leave the caller believing the
      // override was cancelled while the request is still on its way to publishing.
      onOpenChange={(next) => {
        if (!next && !submitting) onCancel()
      }}
    >
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="font-display text-lg flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#B8451E]" aria-hidden />
            The claim check flagged this piece
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            Publishing to {destination}.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-[6px] border border-editorial-rule p-3 text-[13px] leading-relaxed">
          {refusal?.reason}
        </div>

        <p className="text-[13px] text-muted-foreground">
          You can publish it anyway. Your name, this piece and the verdict you overruled are
          recorded.
        </p>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            Go back and fix it
          </Button>
          <Button onClick={handleConfirm} disabled={submitting}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Publish anyway'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
