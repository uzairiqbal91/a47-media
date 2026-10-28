'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, RotateCcw, ShieldX, Sparkles, X } from 'lucide-react'

import { RecipeDialogFrame } from '@/components/creation/recipe-dialog'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type {
  SeedreamBoundingBoxSelection,
  SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'

import { SeedreamSelectionCanvas } from './SeedreamSelectionCanvas'
import { SEEDREAM_EDIT_CENTS, formatUsageDollars } from '@/lib/usage/prices'
import { UsageCostHint } from '@/components/usage/UsageCostHint'

export type SeedreamTargetedEditRequest = {
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas: SeedreamBoundingBoxSelection[]
  requestKey: string
}

export type SeedreamTargetedEditJob = {
  id: string
  status: 'queued' | 'processing' | 'provider_unknown' | 'persisting' | 'ready' | 'persistence_incomplete' | 'failed' | 'expired'
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas: SeedreamBoundingBoxSelection[]
  resultUrl?: string | null
  errorMessage?: string | null
}

const ACTIVE_STATUSES = new Set<SeedreamTargetedEditJob['status']>([
  'queued',
  'processing',
  'persisting',
  'persistence_incomplete',
])

type StatusTone = 'success' | 'warning' | 'danger' | 'working'

function statusCopy(job: SeedreamTargetedEditJob) {
  if (job.status === 'ready') {
    return {
      tone: 'success' as const,
      title: 'Edited result ready',
      message: job.resultUrl
        ? 'Compare the saved result with the unchanged source before deciding whether to use it.'
        : 'The result is saved. Its preview is loading now.',
    }
  }
  if (job.status === 'provider_unknown') {
    return {
      tone: 'warning' as const,
      title: 'Provider outcome needs review',
      message: 'BytePlus may have accepted the request. The usage reserved for it stays held and this edit will not retry automatically.',
    }
  }
  if (job.status === 'failed' || job.status === 'expired') {
    const policyBlock = /SensitiveContentDetected|PolicyViolation|copyright|content (?:safety|policy)|moderation/i.test(job.errorMessage ?? '')
    return {
      tone: 'danger' as const,
      title: policyBlock ? 'BytePlus blocked this edit' : 'Targeted edit failed',
      message: policyBlock
        ? 'The source or result was flagged by BytePlus’s content or copyright policy. The source was not changed and the reserved usage was returned.'
        : 'No edited result was saved. The source was not changed and the reserved usage was returned.',
    }
  }
  if (job.status === 'persisting' || job.status === 'persistence_incomplete') {
    return {
      tone: 'working' as const,
      title: 'Saving the edited result…',
      message: 'The provider finished. The durable copy is being saved before it can be reviewed.',
    }
  }
  return {
    tone: 'working' as const,
    title: job.status === 'queued' ? 'Edit queued…' : 'Creating the edited result…',
    message: 'This continues in the background. You can close the editor and return later.',
  }
}

function statusToneClass(tone: StatusTone): string {
  switch (tone) {
    case 'success':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800'
    case 'danger':
      return 'border-red-200 bg-red-50 text-red-800'
    case 'warning':
      return 'border-amber-200 bg-amber-50 text-amber-800'
    case 'working':
      return 'border-border bg-muted/45 text-foreground'
  }
}

function coordinateSummary(selection: SeedreamEditSelection | null): string {
  if (!selection) return 'No target selected'
  if (selection.type === 'point') return `Point · ${selection.x}, ${selection.y}`
  return `Box · ${selection.x1}, ${selection.y1} → ${selection.x2}, ${selection.y2}`
}

function protectedAreasSummary(count: number): string {
  if (count === 0) return 'No keep-unchanged areas.'
  const noun = count === 1 ? 'area' : 'areas'
  return `${count} keep-unchanged ${noun} requested as best effort.`
}

export function SeedreamTargetedEditDialog({
  open,
  title,
  sourceUrl,
  sourceAlt,
  job = null,
  onOpenChange,
  onSubmit,
  onStartNew,
  onUseResult,
  resultActionLabel = 'Use edited result',
}: {
  open: boolean
  title: string
  sourceUrl: string
  sourceAlt: string
  job?: SeedreamTargetedEditJob | null
  onOpenChange: (open: boolean) => void
  onSubmit: (request: SeedreamTargetedEditRequest) => Promise<void>
  onStartNew?: () => void
  onUseResult?: () => Promise<void> | void
  resultActionLabel?: string
}) {
  const [selection, setSelection] = useState<SeedreamEditSelection | null>(null)
  const [protectedAreas, setProtectedAreas] = useState<SeedreamBoundingBoxSelection[]>([])
  const [instruction, setInstruction] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [usingResult, setUsingResult] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submittedReceipt, setSubmittedReceipt] = useState<SeedreamTargetedEditJob | null>(null)
  const requestKey = useRef(crypto.randomUUID())
  const wasOpen = useRef(false)

  useEffect(() => {
    if (open && !wasOpen.current) {
      setError(null)
      setUsingResult(false)
      setSubmittedReceipt(null)
      if (!job) {
        setSelection(null)
        setProtectedAreas([])
        setInstruction('')
        setConfirmed(false)
        requestKey.current = crypto.randomUUID()
      }
    }
    wasOpen.current = open
  }, [job, open])

  const reset = () => {
    setSelection(null)
    setProtectedAreas([])
    setInstruction('')
    setConfirmed(false)
    setError(null)
    setSubmittedReceipt(null)
    requestKey.current = crypto.randomUUID()
  }

  const submit = async () => {
    if (!selection || instruction.trim().length < 3 || !confirmed || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const request = {
        instruction: instruction.trim(),
        selection,
        protectedAreas,
        requestKey: requestKey.current,
      }
      await onSubmit(request)
      setSubmittedReceipt({
        id: request.requestKey,
        status: 'queued',
        instruction: request.instruction,
        selection: request.selection,
        protectedAreas: request.protectedAreas,
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The edit could not be queued.')
    } finally {
      setSubmitting(false)
    }
  }

  const startNew = () => {
    reset()
    onStartNew?.()
  }

  const useResult = async () => {
    if (!onUseResult || usingResult) return
    setUsingResult(true)
    setError(null)
    try {
      await onUseResult()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The edited result could not be selected.')
    } finally {
      setUsingResult(false)
    }
  }

  const visibleJob = job ?? submittedReceipt
  const visibleSelection = visibleJob?.selection ?? selection
  const visibleProtectedAreas = visibleJob?.protectedAreas ?? protectedAreas
  const copy = visibleJob ? statusCopy(visibleJob) : null
  const targetSummary = coordinateSummary(visibleSelection)

  return (
    // The one fullscreen frame (design system Phase 3, Dialog step two) with a light panel; the title and
    // description are read by assistive tech only, as before.
    <RecipeDialogFrame
      open={open}
      onOpenChange={onOpenChange}
      mediaLabel="Image editor"
      closeLabel="Close image editor"
      panelTone="light"
      panelLabel="Edit instructions"
      media={(
        visibleJob?.status === 'ready' && visibleJob.resultUrl ? (
          <div className="grid h-full min-h-0 w-full gap-3 p-3 md:grid-cols-2 lg:p-5">
            <figure className="flex min-h-0 flex-col gap-2">
              <figcaption className="text-xs font-semibold uppercase tracking-[0.14em] text-stage-muted">Original · unchanged</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sourceUrl} alt={sourceAlt} className="min-h-0 flex-1 rounded-[18px] border border-border bg-black object-contain" />
            </figure>
            <figure className="flex min-h-0 flex-col gap-2">
              <figcaption className="text-xs font-semibold uppercase tracking-[0.14em] text-stage-muted">Edited result</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={visibleJob.resultUrl} alt={`Edited result for ${sourceAlt}`} className="min-h-0 flex-1 rounded-[18px] border border-border bg-black object-contain" />
            </figure>
          </div>
        ) : (
          <div className={`h-full min-h-0 w-full p-3 lg:p-5 ${visibleJob ? 'pointer-events-none' : ''}`}>
            <SeedreamSelectionCanvas
              imageUrl={sourceUrl}
              imageAlt={sourceAlt}
              selection={visibleSelection}
              protectedAreas={visibleProtectedAreas}
              onSelectionChange={setSelection}
              onProtectedAreasChange={setProtectedAreas}
            />
          </div>
        )
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-5 lg:p-6">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">Choose an area of the image, describe the change and confirm the cost.</DialogDescription>
        {(
        visibleJob && copy ? (
          <div className="space-y-5">
            <div className={`rounded-[14px] border p-4 text-sm leading-6 ${statusToneClass(copy.tone)}`}>
              <div className="flex items-start gap-3">
                {copy.tone === 'working' && (
                  <Loader2 className="mt-1 h-4 w-4 flex-shrink-0 animate-spin" aria-hidden="true" />
                )}
                {copy.tone === 'success' && (
                  <Check className="mt-1 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                )}
                <div>
                  <p className="font-semibold">{copy.title}</p>
                  <p className="mt-1 opacity-80">{copy.message}</p>
                </div>
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Submitted edit</p>
              <p className="mt-2 text-sm font-medium">{targetSummary}</p>
              <p className="mt-2 rounded-[14px] border border-border bg-muted/30 p-3 text-sm leading-6">{visibleJob.instruction}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                {protectedAreasSummary(visibleJob.protectedAreas.length)}
              </p>
            </div>
            {error && <p role="alert" className="rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            {visibleJob.status === 'ready' && visibleJob.resultUrl && onUseResult && (
              <Button type="button" onClick={() => void useResult()} disabled={usingResult} className="min-h-11 w-full rounded-[14px]">
                {usingResult ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {usingResult ? 'Applying…' : resultActionLabel}
              </Button>
            )}
            {(visibleJob.status === 'ready' || visibleJob.status === 'failed' || visibleJob.status === 'expired') && (
              <Button type="button" variant="outline" onClick={startNew} className="min-h-11 w-full rounded-[14px]">
                <Sparkles className="h-4 w-4" /> Create another edit
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="min-h-11 w-full rounded-[14px]">
              <X className="h-4 w-4" />
              {ACTIVE_STATUSES.has(visibleJob.status) ? 'Close and continue in background' : 'Close editor'}
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Target</p>
              <p className="mt-2 text-sm font-medium">{targetSummary}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">Choose Point for an object or Box for an exact area. Green boxes ask Seedream to keep those areas unchanged as a best effort.</p>
            </div>
            {protectedAreas.length > 0 && (
              <Button type="button" variant="outline" onClick={() => setProtectedAreas([])} className="min-h-11 w-full rounded-[14px]">
                <ShieldX className="h-4 w-4" /> Clear keep-unchanged areas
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
              <p className="font-semibold">New flattened result · {formatUsageDollars(SEEDREAM_EDIT_CENTS)} of usage</p>
              <UsageCostHint cents={SEEDREAM_EDIT_CENTS} className="text-sm" />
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
              <span>I understand this queues a Seedream 5.0 Pro edit costing {formatUsageDollars(SEEDREAM_EDIT_CENTS)} of usage.</span>
            </label>
            {error && <p role="alert" className="rounded-[14px] border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
            <div className="grid gap-2 sm:grid-cols-2">
              <Button type="button" variant="outline" onClick={reset} disabled={submitting} className="min-h-11 rounded-[14px]"><RotateCcw className="h-4 w-4" /> Reset</Button>
              <Button type="button" onClick={() => void submit()} disabled={!selection || instruction.trim().length < 3 || !confirmed || submitting} className="min-h-11 rounded-[14px]">
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {submitting ? 'Queueing…' : 'Create edit'}
              </Button>
            </div>
          </div>
        )
        )}
      </div>
    </RecipeDialogFrame>
  )
}
