'use client'

import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Shared side-by-side conflict-resolution dialog used by both
 * `MasterLensCards` and `SampleLensCards` when a section-level CAS save
 * returns 409 `section_stale`. Renders the user's pending edit on the left
 * and the server's current version on the right, with three actions:
 *
 *   - Keep mine: resend the save with previousSlice = server's current slice
 *   - Take theirs: discard the pending edit, exit edit mode
 *   - Edit further: return to the textarea with the pending edit preserved
 *
 * The dialog is purely presentational — all the component-specific
 * Keep-mine state (per-component saver, full-md splice on Take-theirs) lives
 * in the parent. This file is the canonical UI; both card files import it.
 *
 * `dialogTitleId` lets the parent give each instance a unique aria-labelledby
 * so two mounted dialogs (impossible today, but cheap insurance) don't collide.
 */

export interface ConflictDialogConflict {
  /** The H2 or H1 section identifier the user was editing. */
  sectionId: string
  /** The user's pending edit (left side). */
  pendingNewSlice: string
  /** The server's current slice for the same section (right side). */
  serverCurrentSlice: string
  /** Version number that produced `serverCurrentSlice`. */
  serverCurrentVersion: number
}

export interface ConflictDialogProps {
  /** Conflict shape — the same `ConflictState` parents already track. */
  conflict: ConflictDialogConflict
  /** Display label for the disputed section (e.g. "Brand Voice & Personality"). */
  sectionLabel: string
  /** Backdrop-click / Esc close handler. */
  onClose: () => void
  /** "Keep mine" — resend the save with the user's pending slice. */
  onKeepMine: () => void
  /** Loading flag for the Keep mine button — disables both actions + shows a spinner. */
  keepMineSubmitting?: boolean
  /** "Take theirs" — discard the pending edit, fall back to the server's slice. */
  onTakeTheirs: () => void
  /** "Edit further" — re-open the textarea with the pending edit preserved. */
  onEditFurther: () => void
  /**
   * DOM id for the `<h2>` so `aria-labelledby` resolves. Defaults to a sensible
   * unique-enough literal; callers may override to avoid collisions if two
   * dialogs ever mount simultaneously.
   */
  dialogTitleId?: string
}

export function ConflictDialog({
  conflict,
  sectionLabel,
  onClose,
  onKeepMine,
  keepMineSubmitting = false,
  onTakeTheirs,
  onEditFurther,
  dialogTitleId = 'lens-conflict-dialog-title',
}: ConflictDialogProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={dialogTitleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bg-card rounded-xl border border-border max-w-3xl w-full max-h-[80vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2
              id={dialogTitleId}
              className="text-base font-display font-semibold text-foreground"
            >
              Another staff member edited &ldquo;{sectionLabel}&rdquo;
            </h2>
            <p className="text-sm text-muted-foreground font-sans mt-1">
              Pick whose version to keep, or return to your edit.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-md border border-border p-3 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Your pending edit
            </p>
            <pre className="text-xs font-mono whitespace-pre-wrap break-words bg-muted/40 rounded p-2 max-h-64 overflow-y-auto">
              {conflict.pendingNewSlice}
            </pre>
          </div>
          <div className="rounded-md border border-border p-3 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Server&apos;s current version (v{conflict.serverCurrentVersion})
            </p>
            <pre className="text-xs font-mono whitespace-pre-wrap break-words bg-muted/40 rounded p-2 max-h-64 overflow-y-auto">
              {conflict.serverCurrentSlice}
            </pre>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
          <Button
            variant="ghost"
            size="sm"
            onClick={onEditFurther}
            disabled={keepMineSubmitting}
          >
            Edit further
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onTakeTheirs}
            disabled={keepMineSubmitting}
          >
            Take theirs
          </Button>
          <Button
            size="sm"
            onClick={onKeepMine}
            disabled={keepMineSubmitting}
          >
            {keepMineSubmitting ? 'Keeping…' : 'Keep mine'}
          </Button>
        </div>
      </div>
    </div>
  )
}
