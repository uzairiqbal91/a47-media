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

/**
 * ENG-171 U7 — read a claim-check refusal off a 422 and decide whether to offer the override.
 *
 * Shared by every publish surface that speaks to a claim-check-gated endpoint (PublishDialog's
 * internal + WordPress buttons, and the Library's WordPressPublishModal) so the client-side
 * contract for "is this refusal overridable" is parsed in exactly ONE place. Two independent
 * copies is the drift hazard this PR's own review flagged elsewhere — a surface that grows its
 * own copy can silently diverge from what the server actually promises.
 *
 * `overridable` comes from the SERVER, never from inspecting the message: a judge outage and a
 * completed adverse verdict both arrive as a refused publish, and only the second may be waved
 * through (KTD8). Anything missing the hash is treated as non-overridable, so a partial or older
 * response degrades to today's hard stop rather than to a confirmation with nothing behind it.
 */
export function asOverridableRefusal(data: Record<string, unknown>): ClaimCheckRefusal | null {
  if (data.code !== 'claim_check_failed' || data.overridable !== true) return null
  if (typeof data.body_hash !== 'string' || typeof data.output_id !== 'string') return null
  return {
    reason: typeof data.error === 'string' ? data.error : 'This piece failed the publish-time claim check.',
    outputId: data.output_id,
    bodyHash: data.body_hash,
  }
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
      <DialogContent className="theme-creator theme-a47 sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="text-lg flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-primary" aria-hidden />
            The claim check flagged this piece
          </DialogTitle>
          <DialogDescription className="text-[13px]">
            Publishing to {destination}.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-control border border-border p-3 text-[13px] leading-relaxed">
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
