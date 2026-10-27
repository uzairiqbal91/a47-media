'use client'

import { useEffect, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import type { SubmitResult } from '@/lib/dashboard/submit-result'

interface RetractDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (reason: string) => Promise<SubmitResult>
}

/**
 * Compelled takedown confirm (ENG-147). Reason is required; copy is honest about which
 * platforms we can delete versus which stay live for a manual PostForMe / in-app removal.
 */
export function RetractDialog({ open, onOpenChange, onConfirm }: RetractDialogProps) {
  const isPhone = useIsPhoneViewport()
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const requestToken = useRef(0)

  useEffect(() => {
    requestToken.current += 1
    setReason('')
    setRefusal(null)
    setSubmitting(false)
  }, [open])

  const trimmed = reason.trim()
  const canSubmit = trimmed.length > 0 && !submitting

  async function submit() {
    if (!canSubmit) return
    const token = requestToken.current
    setSubmitting(true)
    setRefusal(null)
    try {
      const result = await onConfirm(trimmed)
      if (requestToken.current !== token) return
      if (result.accepted) onOpenChange(false)
      else setRefusal(result.reason)
    } catch {
      if (requestToken.current !== token) return
      setRefusal('Something went wrong. Please try again.')
    } finally {
      if (requestToken.current === token) setSubmitting(false)
    }
  }

  const body = (
    <div className="space-y-4">
      {refusal && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12.5px] leading-snug text-destructive"
        >
          {refusal}
        </p>
      )}
      <p className="text-[13px] leading-relaxed text-muted-foreground">
        This records a compelled takedown. Posts published directly to LinkedIn or X can be
        deleted automatically. Instagram, TikTok, YouTube, Facebook, and anything posted through
        Post for Me or Postiz stay live until you remove them by hand. A Postiz delete only
        removes the calendar entry.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="retract-reason" className="text-[13px] font-medium">
          Why are you retracting this?
        </Label>
        <textarea
          id="retract-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Required — the audit trail keeps this reason."
          className="h-24 w-full resize-none rounded-lg border border-border p-3 font-sans text-[13px] outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          autoFocus={!isPhone}
        />
      </div>
    </div>
  )

  const actions = (
    <div className="flex justify-end gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={() => onOpenChange(false)}
        className="min-h-[44px] text-[13px] lg:min-h-0"
      >
        Cancel
      </Button>
      <Button
        type="button"
        variant="destructive"
        disabled={!canSubmit}
        onClick={submit}
        className="min-h-[44px] text-[13px] lg:min-h-0"
      >
        {submitting ? 'Retracting…' : 'Retract piece'}
      </Button>
    </div>
  )

  if (isPhone) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title="Retract this piece"
        description="A reason is required. Some platforms must be taken down by hand."
        footer={actions}
      >
        <div className="px-6 py-4">{body}</div>
      </BottomSheet>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="theme-creator theme-a47 sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="text-lg">Retract this piece</DialogTitle>
          <DialogDescription className="text-[13px]">
            A reason is required. Some platforms must be taken down by hand.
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
