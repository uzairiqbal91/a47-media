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
          // Bounds the in-flight window. Dismissal is blocked while submitting (see
          // the dialog below), so without a timeout a connection that stalls rather
          // than fails — proxy hang, sleeping laptop, dropped keep-alive — would
          // leave `isSubmitting` true forever and trap the AM in a modal with no
          // exit but a reload. On abort this rejects into the `catch`, which toasts
          // and closes, and `finally` clears the flag either way.
          signal: AbortSignal.timeout(60_000),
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

      // U9a / R32: a 200 means the PROMOTION committed. It does not mean the workspace went live.
      // The unlock is a second write that runs after the promotion RPC commits and never throws, so
      // the route reports it as `unlock` on the body instead. Reading only `res.ok` here would toast
      // "Marked as Definitive" and advance the AM past this step while the client stayed locked —
      // the exact silent failure the `unlock` field and the completion banner exist to prevent.
      const body = (await res.json().catch(() => ({}))) as { unlock?: string }
      const unlockFailed = body.unlock === 'failed'

      // `onConfirmed()` still fires: the promotion is real and the pipeline must record it. Only the
      // message changes, so the AM knows to go and use the banner's retry rather than assume done.
      if (unlockFailed) {
        toast.error(
          'Marked as Definitive, but this workspace is still not live — staff have been alerted. Retry from the onboarding page.',
        )
      } else {
        toast.success('Marked as Definitive')
      }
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
    /*
     * Dismissal is blocked while the request is in flight, matching the already-
     * disabled Cancel button. Without this, Escape / backdrop-click / the X close
     * the dialog but do NOT cancel `handleConfirm`, so a late-resolving 2xx still
     * calls `onConfirmed()` — recording the promotion and force-advancing the AM
     * to the guideline step after they believed they had backed out. The
     * `onOpenChange` guard is what actually holds it (the dialog is controlled, so
     * `open` only changes via `onClose`); the two `preventDefault` handlers stop
     * Radix from animating a close it will not be granted.
     */
    <Dialog
      open={open}
      onOpenChange={v => (!v && !isSubmitting ? onClose() : undefined)}
    >
      <DialogContent
        onEscapeKeyDown={e => {
          if (isSubmitting) e.preventDefault()
        }}
        onPointerDownOutside={e => {
          if (isSubmitting) e.preventDefault()
        }}
      >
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
