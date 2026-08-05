'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/**
 * Record that the CLIENT confirmed this Master Lens version sounds like them (U9b · R35, KD14).
 *
 * IT DOES NOT GATE ANYTHING. The workspace is already live by the time this is offered — promotion
 * did that (R15) — and nothing about generation, publishing or the unlock reads this record. The
 * copy says so out loud, because a dialog that looks like an approval step invites an operator to
 * believe they are blocking on the client, which is precisely the second finish line KD14 removes.
 *
 * Reuses two guards from `DefinitiveConfirmDialog`, both of which exist for reasons that apply here
 * unchanged: an `AbortSignal.timeout` so a stalled connection cannot trap the operator in a modal
 * with no exit, and a dismissal block while submitting so Escape / backdrop-click cannot appear to
 * cancel a request that is still going to land.
 */
export interface ClientConfirmationDialogProps {
  open: boolean
  onClose: () => void
  workspaceId: string
  lensId: string
  versionId: string
  versionNumber: number
  onRecorded: () => void
}

export function ClientConfirmationDialog({
  open,
  onClose,
  workspaceId,
  lensId,
  versionId,
  versionNumber,
  onRecorded,
}: ClientConfirmationDialogProps) {
  const [confirmedByName, setConfirmedByName] = useState('')
  const [note, setNote] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const canSubmit = confirmedByName.trim().length > 0 && !isSubmitting

  async function handleSubmit() {
    if (!canSubmit) return
    setIsSubmitting(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/${lensId}/client-confirmation`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirmed_by_name: confirmedByName.trim(),
            version_id: versionId,
            note: note.trim() || undefined,
          }),
          signal: AbortSignal.timeout(60_000),
        },
      )

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        toast.error(body?.error ?? `Could not record the confirmation (${res.status})`)
        onClose()
        return
      }

      toast.success('Client confirmation recorded')
      setConfirmedByName('')
      setNote('')
      onRecorded()
      onClose()
    } catch (err) {
      toast.error((err as Error).message || 'Could not record the confirmation')
      onClose()
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Same guard as the Definitive dialog: a dismissal while in flight would LOOK like a cancel
        // and cancel nothing, so a late 2xx would fire `onRecorded()` after the operator believed
        // they backed out.
        if (!next && !isSubmitting) onClose()
      }}
    >
      <DialogContent
        onEscapeKeyDown={(e) => {
          if (isSubmitting) e.preventDefault()
        }}
        onInteractOutside={(e) => {
          if (isSubmitting) e.preventDefault()
        }}
      >
        <DialogHeader>
          <DialogTitle>Record the client&apos;s confirmation</DialogTitle>
          <DialogDescription>
            For your records only — this does not change anything. The workspace is already live, and
            the client&apos;s confirmation is not required for it to stay that way.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="confirmed-by" className="font-sans text-sm text-foreground">
              Who confirmed it?
            </label>
            <Input
              id="confirmed-by"
              value={confirmedByName}
              onChange={(e) => setConfirmedByName(e.target.value)}
              placeholder="Name at the client"
              maxLength={120}
              disabled={isSubmitting}
            />
            <p className="font-sans text-xs text-muted-foreground">
              Recorded against <strong className="text-foreground">v{versionNumber}</strong> — the
              version they actually read. Editing the lens later creates a new version and leaves
              this record attached to this one.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirmation-note" className="font-sans text-sm text-foreground">
              Note <span className="text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="confirmation-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything they said worth keeping"
              maxLength={1000}
              rows={3}
              disabled={isSubmitting}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {isSubmitting ? 'Recording…' : 'Record confirmation'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
