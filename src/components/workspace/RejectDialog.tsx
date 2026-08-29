'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import {
  REJECT_REASONS,
  canSubmitRejection,
  composeRejectionReason,
  findRejectReason,
} from './reject-reasons'

interface RejectDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /**
   * Answers with a RESULT carrying its refusal reason, never a bare boolean (DESIGN.md §14).
   *
   * A boolean is enough to decide whether to close the sheet and not enough to say why it stayed
   * open, and on a phone the toast corner is exactly where the keyboard and the tab bar are. So the
   * reason travels back here and renders inside the sheet, where nothing can cover it.
   */
  onConfirm: (reason: string) => Promise<SubmitResult>
}

/**
 * Why a piece was rejected — one component, two presentations (ENG-439 U11, R18/R19/R27).
 *
 * A bottom sheet below `lg`, the existing modal above it. NOT a second rejection surface: the
 * detail panel already hands off to this one deliberately, and a phone copy with its own rules is
 * how two dialogs end up disagreeing about what a valid reason is.
 *
 * ─── One tap, and no keyboard ───
 *
 * The settled decision kept a reason REQUIRED (the endpoint 400s without one, and the agent learns
 * from every rejection) and made it cheap: six preset chips, each of which submits on its own. The
 * textarea therefore must NOT autofocus below `lg` — the old one did, which raised the on-screen
 * keyboard the instant Reject was tapped, over the very chips that exist to avoid typing.
 */
export function RejectDialog({ open, onOpenChange, onConfirm }: RejectDialogProps) {
  const isPhone = useIsPhoneViewport()
  const [reasonId, setReasonId] = useState<string | null>(null)
  const [detail, setDetail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  // A fresh sheet is a fresh decision — a reason or a refusal must not survive into the next piece.
  // Reset on EVERY transition, not only on close. Dismissing mid-request left the refusal behind,
  // so the next piece opened showing why the LAST one could not be rejected.
  /**
   * Every `open` transition is a new decision, and the token is what makes that true for a request
   * ALREADY IN FLIGHT.
   *
   * Resetting the fields is not enough on its own: the reset runs ON the transition, while a
   * dismissed request resolves AFTER it. Dismiss mid-flight, open the sheet for the next piece, and
   * the first piece's refusal wrote itself into it — or, if that one was accepted, closed the sheet
   * the operator had just opened. Cancel used to be `disabled` while submitting, which hid this
   * behind Escape and the overlay tap; those were always open, and un-disabling Cancel put the one
   * discoverable control on the same path.
   */
  const requestToken = useRef(0)

  useEffect(() => {
    requestToken.current += 1
    setReasonId(null)
    setDetail('')
    setRefusal(null)
    setSubmitting(false)
  }, [open])

  const selected = findRejectReason(reasonId)
  const needsDetail = Boolean(selected?.requiresDetail) && !detail.trim()
  const canSubmit = canSubmitRejection(reasonId, detail) && !needsDetail && !submitting

  async function submit() {
    if (!canSubmit) return
    const token = requestToken.current
    setSubmitting(true)
    setRefusal(null)
    try {
      const result = await onConfirm(composeRejectionReason(reasonId, detail))
      // The sheet moved on while this was in flight — the answer belongs to a piece that is no
      // longer on screen, so it is dropped rather than written into whatever is.
      if (requestToken.current !== token) return
      // Closed only on acceptance. The old handler cleared the open flag BEFORE its fetch, so the
      // sheet was already gone when a 400 or 403 arrived — which is why refusals could only ever be
      // toasts (R19).
      if (result.accepted) onOpenChange(false)
      else setRefusal(result.reason)
    } catch {
      if (requestToken.current !== token) return
      // A handler that THROWS rather than refusing must not leave the sheet stuck submitting with
      // no message and no way out.
      setRefusal('Something went wrong. Please try again.')
    } finally {
      if (requestToken.current === token) setSubmitting(false)
    }
  }

  const body = (
    <div className="space-y-4">
      {refusal && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12.5px] leading-snug text-destructive">
          {refusal}
        </p>
      )}

      <div className="space-y-2">
        <Label className="text-[13px] font-medium">Why are you rejecting this?</Label>
        <div className="flex flex-wrap gap-2">
          {REJECT_REASONS.map((reason) => {
            const active = reasonId === reason.id
            return (
              <button
                key={reason.id}
                type="button"
                aria-pressed={active}
                onClick={() => setReasonId(active ? null : reason.id)}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-[12.5px] font-medium transition-colors',
                  active
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-black/15 bg-background text-foreground',
                )}
              >
                {reason.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="reject-reason" className="text-[13px] font-medium">
          {selected?.requiresDetail ? 'Say a little more' : 'Add anything else (optional)'}
        </Label>
        <textarea
          id="reject-reason"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          placeholder={
            selected?.requiresDetail
              ? 'What was wrong with it?'
              : 'e.g. leads on the wrong story, buries the number…'
          }
          className="h-24 w-full resize-none rounded-lg border border-black/10 p-3 font-sans text-[13px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          // Never on a phone: it raises the keyboard over the chips that exist to avoid typing.
          autoFocus={!isPhone}
        />
        {needsDetail && (
          <p className="text-[11.5px] text-muted-foreground">
            &ldquo;Something else&rdquo; on its own tells the agent nothing — a few words will do.
          </p>
        )}
      </div>
    </div>
  )

  const actions = (
    <div className="flex justify-end gap-2">
      {/* NOT disabled while a rejection is in flight. `BottomSheet` and `Dialog` both pass the same
          ungated `onOpenChange` to Radix, so an overlay tap and Escape stayed open regardless — the
          lock removed the one honest exit and left two undiscoverable ones, which on a hung request
          means the only visible way out is the one that no longer works. What it was written to
          prevent is handled by `requestToken` instead: a resolution that lands after the sheet has
          moved on is dropped, so it cannot reach the next piece through ANY of the three exits. */}
      <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="min-h-[44px] text-[13px] lg:min-h-0">
        Cancel
      </Button>
      <Button
        type="button"
        variant="destructive"
        disabled={!canSubmit}
        onClick={submit}
        className="min-h-[44px] text-[13px] lg:min-h-0"
      >
        {submitting ? 'Rejecting…' : 'Reject piece'}
      </Button>
    </div>
  )

  if (isPhone) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title="Reject this piece"
        description="One tap is enough. The agent learns from it."
        footer={actions}
      >
        <div className="px-6 py-4">{body}</div>
      </BottomSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle className="font-display text-lg">Reject Content</DialogTitle>
          <DialogDescription className="text-[13px]">
            Provide a reason for rejection. This helps the agent improve future content.
          </DialogDescription>
        </DialogHeader>
        <div className="mt-2 space-y-4">
          {body}
          {actions}
        </div>
      </DialogContent>
    </Dialog>
  )
}
