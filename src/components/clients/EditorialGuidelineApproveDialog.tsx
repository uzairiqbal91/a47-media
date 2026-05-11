'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Loader2 } from 'lucide-react'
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
 * Approval confirmation dialog for the editorial guideline (U7, R18).
 *
 * Approval is the gate that flips a draft version into the export
 * endpoint's response shape. Per the plan, unresolved markers do NOT block
 * approval — AM judgment is the gate. The dialog mirrors the
 * `DefinitiveConfirmDialog` shape: disabled-during-flight Approve button,
 * 409 stale handled with a reload-toast, idempotent on `already_approved`.
 *
 * The actual POST to `.../approve` is delegated to the parent via the
 * `onApprove` callback so the parent can re-fetch the version list and
 * surface the approved state without this dialog needing to know the API.
 */
export interface EditorialGuidelineApproveResult {
  status: 'ok' | 'stale' | 'already_approved' | 'not_current'
  currentVersion?: number
  errorMessage?: string
}

export interface EditorialGuidelineApproveDialogProps {
  open: boolean
  onClose: () => void
  approverName: string
  currentVersionNumber: number
  expectedVersion: number
  versionId: string
  onApprove: (input: {
    expectedVersion: number
    versionId: string
  }) => Promise<EditorialGuidelineApproveResult>
}

export function EditorialGuidelineApproveDialog({
  open,
  onClose,
  approverName,
  currentVersionNumber,
  expectedVersion,
  versionId,
  onApprove,
}: EditorialGuidelineApproveDialogProps) {
  const [isApproving, setIsApproving] = useState(false)
  const nowIso = new Date().toISOString()

  async function handleApprove() {
    setIsApproving(true)
    try {
      const result = await onApprove({ expectedVersion, versionId })

      if (result.status === 'ok') {
        toast.success(`Version ${currentVersionNumber} approved`)
        onClose()
        return
      }

      if (result.status === 'already_approved') {
        // Idempotent — close silently; parent re-fetches and shows approved.
        onClose()
        return
      }

      if (result.status === 'stale' || result.status === 'not_current') {
        // Canonical 409 reload toast (verbatim mirror of MasterLensEditor).
        toast.error('Another staff member has edited. Reload to see latest.', {
          action: {
            label: 'Reload',
            onClick: () => {
              if (typeof window !== 'undefined') window.location.reload()
            },
          },
        })
        return
      }

      // Anything else surfaces as an inline error toast; dialog stays open.
      toast.error(result.errorMessage ?? 'Approval failed')
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Approval failed'
      toast.error(message)
    } finally {
      setIsApproving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            Approve version {currentVersionNumber}?
          </DialogTitle>
          <DialogDescription className="pt-2 space-y-3 text-left">
            <span className="block text-sm text-foreground">
              This will mark V{currentVersionNumber} as the export
              endpoint&apos;s response. Approver:{' '}
              <strong className="text-foreground">{approverName}</strong>.
            </span>
            <span className="block text-xs text-muted-foreground font-mono">
              Timestamp: {nowIso}
            </span>
            <span className="block text-sm text-muted-foreground">
              Unresolved markers will not block approval — AM judgment is the
              gate.
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose} disabled={isApproving}>
            Cancel
          </Button>
          <Button
            onClick={handleApprove}
            disabled={isApproving}
            className="gap-2"
          >
            {isApproving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Approving…
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" /> Approve
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
