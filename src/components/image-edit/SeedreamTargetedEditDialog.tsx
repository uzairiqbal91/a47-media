'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, RotateCcw, ShieldX, Sparkles } from 'lucide-react'

import { PreviewDialogShell } from '@/components/shared/PreviewDialogShell'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type {
  SeedreamBoundingBoxSelection,
  SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'

import { SeedreamSelectionCanvas } from './SeedreamSelectionCanvas'

export type SeedreamTargetedEditRequest = {
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas: SeedreamBoundingBoxSelection[]
  requestKey: string
}

export function SeedreamTargetedEditDialog({
  open,
  title,
  sourceUrl,
  sourceAlt,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  title: string
  sourceUrl: string
  sourceAlt: string
  onOpenChange: (open: boolean) => void
  onSubmit: (request: SeedreamTargetedEditRequest) => Promise<void>
}) {
  const [selection, setSelection] = useState<SeedreamEditSelection | null>(null)
  const [protectedAreas, setProtectedAreas] = useState<SeedreamBoundingBoxSelection[]>([])
  const [instruction, setInstruction] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestKey = useRef(crypto.randomUUID())

  useEffect(() => {
    if (!open) return
    setError(null)
  }, [open])

  const reset = () => {
    setSelection(null)
    setProtectedAreas([])
    setInstruction('')
    setConfirmed(false)
    setError(null)
    requestKey.current = crypto.randomUUID()
  }

  const submit = async () => {
    if (!selection || instruction.trim().length < 3 || !confirmed || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit({
        instruction: instruction.trim(),
        selection,
        protectedAreas,
        requestKey: requestKey.current,
      })
      reset()
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The edit could not be queued.')
    } finally {
      setSubmitting(false)
    }
  }

  const coordinateSummary = !selection
    ? 'No target selected'
    : selection.type === 'point'
      ? `Point · ${selection.x}, ${selection.y}`
      : `Box · ${selection.x1}, ${selection.y1} → ${selection.x2}, ${selection.y2}`

  return (
    <PreviewDialogShell
      open={open}
      identityKey={sourceUrl}
      title={title}
      mediaLabel="Image editor"
      detailsLabel="Edit instructions"
      onOpenChange={onOpenChange}
      media={(
        <div className="h-full min-h-0 w-full p-3 lg:p-5">
          <SeedreamSelectionCanvas
            imageUrl={sourceUrl}
            imageAlt={sourceAlt}
            selection={selection}
            protectedAreas={protectedAreas}
            onSelectionChange={setSelection}
            onProtectedAreasChange={setProtectedAreas}
          />
        </div>
      )}
      details={(
        <div className="space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Target</p>
            <p className="mt-2 text-sm font-medium">{coordinateSummary}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Choose Point for an object or Box for an exact area. Green boxes are protected.</p>
          </div>
          {protectedAreas.length > 0 && (
            <Button type="button" variant="outline" onClick={() => setProtectedAreas([])} className="min-h-11 w-full rounded-[14px]">
              <ShieldX className="h-4 w-4" /> Clear protected areas
            </Button>
          )}
          <div>
            <label htmlFor="seedream-edit-instruction" className="text-sm font-semibold">What should change?</label>
            <Textarea
              id="seedream-edit-instruction"
              value={instruction}
              maxLength={1000}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder="For example: Replace the selected chart with a simple upward line graph."
              className="mt-2 min-h-32 rounded-[14px]"
            />
            <p className="mt-1 text-right text-xs text-muted-foreground">{instruction.length}/1,000</p>
          </div>
          <div className="rounded-[14px] border border-border bg-muted/45 p-4 text-sm leading-6">
            <p className="font-semibold">New flattened result · at most 1 credit</p>
            <p className="mt-1 text-muted-foreground">The source image and any saved layers remain unchanged. You will review the new result before using it.</p>
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-border p-3 text-sm leading-5">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              aria-label="Confirm targeted edit"
              className="mt-1 h-4 w-4 accent-primary"
            />
            <span>I understand this queues a Seedream 5.0 Pro edit costing at most one credit.</span>
          </label>
          {error && <p role="alert" className="rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" variant="outline" onClick={reset} disabled={submitting} className="min-h-11 rounded-[14px]"><RotateCcw className="h-4 w-4" /> Reset</Button>
            <Button type="button" onClick={() => void submit()} disabled={!selection || instruction.trim().length < 3 || !confirmed || submitting} className="min-h-11 rounded-[14px]">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {submitting ? 'Queueing…' : 'Create edited result'}
            </Button>
          </div>
        </div>
      )}
    />
  )
}
