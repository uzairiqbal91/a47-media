'use client'

import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

/**
 * Merge-on-overwrite confirmation for `InterviewStep`'s Extract action.
 *
 * Origin requirement R12 + AE3: when the AM clicks "Extract from transcript"
 * with fields already containing content, the safe default is to KEEP the
 * current content. Each pre-filled field becomes a checkbox; checking means
 * "yes, overwrite this one with the extraction." Empty fields are always
 * populated (handled by the parent — they're never listed here).
 *
 * M8 (B6 review): renamed from `MergeOverwriteDialog` →
 * `InterviewExtractOverwriteDialog` to disambiguate from
 * `EditorialGuidelineMergeDialog`. Both end in "Dialog" and dealt with
 * "merging" extracted fields, but they have different semantics:
 *   - This dialog: boolean per-field overwrite (Interview flow, R12 / AE3).
 *   - `EditorialGuidelineMergeDialog`: three-state accept / edit / reject
 *     (editorial guideline flow, U7 / R12).
 * The explicit name makes the intent obvious at the call site.
 */

export interface InterviewExtractOverwriteDialogProps {
  open: boolean
  onClose: () => void
  /** Fields that already contain content — only these need confirmation. */
  fieldsWithContent: Array<{
    key: string
    label: string
    currentWords: number
    extractedWords: number
  }>
  onConfirm: (overwriteKeys: string[]) => void
}

export function InterviewExtractOverwriteDialog({
  open,
  onClose,
  fieldsWithContent,
  onConfirm,
}: InterviewExtractOverwriteDialogProps) {
  // Track the AM's checkbox selections. Defaults to empty set on every open —
  // the safe default is "keep current" (none checked).
  const [checked, setChecked] = useState<Set<string>>(new Set())

  // Reset selection whenever the dialog re-opens with a fresh field list.
  useEffect(() => {
    if (open) {
      setChecked(new Set())
    }
  }, [open, fieldsWithContent])

  function toggle(key: string) {
    setChecked(prev => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  function handleApply() {
    onConfirm(Array.from(checked))
  }

  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Some fields already have content</DialogTitle>
          <DialogDescription>
            Choose which fields to overwrite with the extraction. Empty fields
            will always be populated.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
          {fieldsWithContent.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">
              No fields would be overwritten.
            </p>
          ) : (
            fieldsWithContent.map(f => (
              <label
                key={f.key}
                htmlFor={`merge-${f.key}`}
                className="flex items-start gap-3 p-3 rounded-lg border border-border hover:bg-muted/40 cursor-pointer transition-colors"
              >
                <input
                  id={`merge-${f.key}`}
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                  checked={checked.has(f.key)}
                  onChange={() => toggle(f.key)}
                />
                <div className="flex-1">
                  <p className="text-sm font-semibold text-foreground font-sans">
                    {f.label}
                  </p>
                  <p className="text-xs text-muted-foreground font-sans mt-0.5">
                    Current: {f.currentWords} words → Extracted:{' '}
                    {f.extractedWords} words
                  </p>
                </div>
              </label>
            ))
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleApply}>
            Apply{checked.size > 0 ? ` (${checked.size})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
