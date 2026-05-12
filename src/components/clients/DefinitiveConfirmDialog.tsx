'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, ShieldCheck } from 'lucide-react'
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
 * Confirmation dialog for the "Mark as Definitive" action (U11).
 *
 * The Definitive flag is the bar above which the writer agent is allowed to
 * publish autonomously — the dialog surfaces the workspace and the approver
 * so a misclick on the wrong row can't silently flip the wrong client into
 * auto-publish mode. The server route ALSO requires `confirmed: true` plus
 * a matching `target_version_id` for the same reason.
 */
export interface DefinitiveConfirmDialogProps {
  open: boolean
  onClose: () => void
  workspaceId: string
  lensId: string
  versionId: string
  workspaceName: string
  amName: string | null
  onConfirmed: () => void
}

export function DefinitiveConfirmDialog({
  open,
  onClose,
  workspaceId,
  lensId,
  versionId,
  workspaceName,
  amName,
  onConfirmed,
}: DefinitiveConfirmDialogProps) {
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function handleConfirm() {
    setIsSubmitting(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/${lensId}/definitive`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirmed: true,
            target_version_id: versionId,
          }),
        }
      )

      if (res.status === 409) {
        toast.error(
          'Another staff member updated this lens. Reload to see latest.'
        )
        onClose()
        return
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        const msg = body?.error ?? `Definitive promotion failed (${res.status})`
        toast.error(msg)
        onClose()
        return
      }

      toast.success('Marked as Definitive')
      onConfirmed()
      onClose()
    } catch (err) {
      toast.error((err as Error).message || 'Definitive promotion failed')
      onClose()
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" />
            Mark as Definitive?
          </DialogTitle>
          <DialogDescription className="pt-2 space-y-3 text-left">
            <span className="block text-sm text-foreground">
              This will set the active lens for content generation for{' '}
              <strong className="text-foreground">{workspaceName}</strong>.
            </span>
            <span className="block text-sm text-foreground">
              Approver:{' '}
              <strong className="text-foreground">
                {amName ?? 'You'}
              </strong>
            </span>
            <span className="block text-sm text-muted-foreground">
              The previous Definitive version (if any) will be retained in
              version history.
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            variant="outline"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button onClick={handleConfirm} disabled={isSubmitting} className="gap-2">
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Confirming…
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" /> Confirm Definitive
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
