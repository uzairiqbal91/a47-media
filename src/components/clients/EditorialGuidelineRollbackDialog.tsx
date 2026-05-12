'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { History, Loader2 } from 'lucide-react'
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
 * Rollback confirmation dialog for the editorial guideline (U7, R27).
 *
 * Rollback is implemented server-side as copy-forward: the rollback route
 * creates a NEW draft version whose payload is a deep clone of the source
 * version. The previous "current" stays in history. Approval does NOT
 * transfer — the AM must re-approve. The dialog body spells this out so an
 * accidental rollback isn't silently un-approved.
 *
 * Mirrors `DefinitiveConfirmDialog` for shape + disabled-during-flight.
 * The actual POST is delegated to the parent via `onRollback` so the dialog
 * stays decoupled from the API surface.
 */
export interface EditorialGuidelineRollbackResult {
  status: 'ok' | 'wrong_guideline' | 'source_not_found'
  errorMessage?: string
}

export interface EditorialGuidelineRollbackDialogProps {
  open: boolean
  onClose: () => void
  currentVersionNumber: number
  sourceVersionNumber: number
  sourceVersionId: string
  onRollback: (
    sourceVersionId: string
  ) => Promise<EditorialGuidelineRollbackResult>
}

export function EditorialGuidelineRollbackDialog({
  open,
  onClose,
  currentVersionNumber,
  sourceVersionNumber,
  sourceVersionId,
  onRollback,
}: EditorialGuidelineRollbackDialogProps) {
  const [isRollingBack, setIsRollingBack] = useState(false)
  const newVersionNumber = currentVersionNumber + 1

  async function handleConfirm() {
    setIsRollingBack(true)
    try {
      const result = await onRollback(sourceVersionId)
      if (result.status === 'ok') {
        toast.success(
          `Rolled back to V${sourceVersionNumber} (now V${newVersionNumber} draft)`
        )
        onClose()
        return
      }
      toast.error(result.errorMessage ?? 'Rollback failed')
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Rollback failed'
      toast.error(message)
    } finally {
      setIsRollingBack(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="w-5 h-5 text-primary" />
            Roll back from V{currentVersionNumber} to V{sourceVersionNumber}?
          </DialogTitle>
          <DialogDescription className="pt-2 space-y-3 text-left">
            <span className="block text-sm text-foreground">
              This creates a new draft version{' '}
              <strong className="text-foreground">V{newVersionNumber}</strong>{' '}
              that is a copy of V{sourceVersionNumber}. The current version V
              {currentVersionNumber} stays in history.
            </span>
            <span className="block text-sm text-amber-700">
              Approval does <strong>NOT</strong> transfer — you&apos;ll need to
              re-approve V{newVersionNumber} before it becomes the export
              endpoint&apos;s response.
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose} disabled={isRollingBack}>
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={isRollingBack}
            className="gap-2"
          >
            {isRollingBack ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Rolling back…
              </>
            ) : (
              <>
                <History className="w-4 h-4" /> Confirm rollback
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
