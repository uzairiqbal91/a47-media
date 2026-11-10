'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, RotateCcw, ShieldX, Sparkles, X } from 'lucide-react'

import { RecipeDialogFrame } from '@/components/creation/recipe-dialog'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  SEEDREAM_EDIT_INSTRUCTION_MAX,
  SEEDREAM_EDIT_MAX_AREAS,
  composeSeedreamAreaInstruction,
  seedreamEditAreas,
  type SeedreamAreaSelection,
  type SeedreamBoundingBoxSelection,
  type SeedreamEditSelection,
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
  /** ENG-2010 — what a finished edit says when the caller knows more (a carousel slide switched in). */
  readyCopy?: { title: string; message: string; tone?: 'success' | 'warning' } | null
}

const ACTIVE_STATUSES = new Set<SeedreamTargetedEditJob['status']>([
  'queued',
  'processing',
  'persisting',
  'persistence_incomplete',
])

type StatusTone = 'success' | 'warning' | 'danger' | 'working'

function statusCopy(job: SeedreamTargetedEditJob) {
  if (job.status === 'ready' && job.readyCopy) {
    return { tone: job.readyCopy.tone ?? 'success' as const, title: job.readyCopy.title, message: job.readyCopy.message }
  }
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

function coordinateSummary(selection: SeedreamEditSelection | null, wholeLabel: string): string {
  if (!selection) return 'No target selected'
  if (selection.type === 'whole') return wholeLabel
  if (selection.type === 'areas') {
    return selection.areas.length === 1 ? areaKind(selection.areas[0].target) : `${selection.areas.length} areas`
  }
  if (selection.type === 'point') return `Point · ${selection.x}, ${selection.y}`
  return `Box · ${selection.x1}, ${selection.y1} → ${selection.x2}, ${selection.y2}`
}

function areaKind(area: SeedreamAreaSelection): string {
  return area.type === 'point' ? 'Point' : 'Box'
}

type DraftArea = { key: number; target: SeedreamAreaSelection; note: string }

/**
 * ENG-2012 — the request for what is on screen. One marked area keeps the original single-area
 * shape (so it runs exactly as before); several become one multi-area edit; Whole targets it all.
 * Null while something is still missing.
 */
function draftRequest(input: { wholeImage: boolean; wholeInstruction: string; areas: DraftArea[] }):
  { selection: SeedreamEditSelection; instruction: string } | null {
  if (input.wholeImage) {
    const instruction = input.wholeInstruction.trim()
    return instruction.length >= 3 ? { selection: { type: 'whole' }, instruction } : null
  }
  if (input.areas.length === 0) return null
  const areas = input.areas.map((area) => ({ target: area.target, note: area.note.trim() }))
  if (areas.some((area) => area.note.length < 3)) return null
  const instruction = composeSeedreamAreaInstruction(areas)
  if (instruction.length > SEEDREAM_EDIT_INSTRUCTION_MAX) return null
  if (areas.length === 1) return { selection: areas[0].target, instruction }
  return { selection: { type: 'areas', areas }, instruction }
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
  wholeLabel = 'Whole image',
  resultNote = 'The source image and any saved layers remain unchanged. You will review the new result before using it.',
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
  /** What the Whole tool is called: "Whole slide" on a carousel, "Whole image" elsewhere. */
  wholeLabel?: string
  /** ENG-2010 — what happens to the result: a carousel slide is switched in on its own. */
  resultNote?: string
}) {
  const [areas, setAreas] = useState<DraftArea[]>([])
  const [wholeImage, setWholeImage] = useState(false)
  const [protectedAreas, setProtectedAreas] = useState<SeedreamBoundingBoxSelection[]>([])
  const [instruction, setInstruction] = useState('')
  const nextAreaKey = useRef(1)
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
        setAreas([])
        setWholeImage(false)
        setProtectedAreas([])
        setInstruction('')
        setConfirmed(false)
        requestKey.current = crypto.randomUUID()
      }
    }
    wasOpen.current = open
  }, [job, open])

  const reset = () => {
    setAreas([])
    setWholeImage(false)
    setProtectedAreas([])
    setInstruction('')
    setConfirmed(false)
    setError(null)
    setSubmittedReceipt(null)
    requestKey.current = crypto.randomUUID()
  }

  const addArea = (target: SeedreamAreaSelection) => {
    setAreas((current) => current.length >= SEEDREAM_EDIT_MAX_AREAS
      ? current
      : [...current, { key: nextAreaKey.current++, target, note: '' }])
  }

  const removeArea = (key: number) => setAreas((current) => current.filter((area) => area.key !== key))

  const updateNote = (key: number, note: string) => {
    setAreas((current) => current.map((area) => (area.key === key ? { ...area, note } : area)))
  }

  const draft = draftRequest({ wholeImage, wholeInstruction: instruction, areas })
  // Nothing typed yet reads 0, not the length of the bare "1. 2. 3." numbering.
  const notesLength = areas.some((area) => area.note.trim()) ? composeSeedreamAreaInstruction(areas).length : 0

  const submit = async () => {
    if (!draft || !confirmed || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const request = {
        instruction: draft.instruction,
        selection: draft.selection,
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
  const visibleAreas = visibleJob ? seedreamEditAreas(visibleJob.selection) : areas.map((area) => area.target)
  const visibleWholeImage = visibleJob ? visibleJob.selection.type === 'whole' : wholeImage
  const visibleProtectedAreas = visibleJob?.protectedAreas ?? protectedAreas
  const copy = visibleJob ? statusCopy(visibleJob) : null
  const targetSummary = visibleJob ? coordinateSummary(visibleJob.selection, wholeLabel) : ''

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
              areas={visibleAreas}
              wholeImage={visibleWholeImage}
              wholeLabel={wholeLabel}
              protectedAreas={visibleProtectedAreas}
              onAreaAdd={addArea}
              onWholeImageChange={setWholeImage}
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
              <p className="mt-2 whitespace-pre-line rounded-[14px] border border-border bg-muted/30 p-3 text-sm leading-6">{visibleJob.instruction}</p>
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
            {wholeImage ? (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Target</p>
                <p className="mt-2 text-sm font-medium">{wholeLabel}</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">The change applies to the whole picture. Choose Point or Box to mark spots instead.</p>
                {areas.length > 0 && (
                  <p className="mt-2 rounded-[14px] border border-border bg-muted/45 p-3 text-xs leading-5">
                    {`Your ${areas.length} marked ${areas.length === 1 ? 'area is' : 'areas are'} set aside and won't be sent. Choose Point or Box to go back to ${areas.length === 1 ? 'it' : 'them'}.`}
                  </p>
                )}
                <label htmlFor="seedream-edit-instruction" className="mt-4 block text-sm font-semibold">What should change?</label>
                <Textarea
                  id="seedream-edit-instruction"
                  value={instruction}
                  maxLength={SEEDREAM_EDIT_INSTRUCTION_MAX}
                  onChange={(event) => setInstruction(event.target.value)}
                  placeholder="For example: Make the colours warmer and brighter."
                  className="mt-2 min-h-32 rounded-[14px]"
                />
                <p className="mt-1 text-right text-xs text-muted-foreground">{instruction.length}/1,000</p>
              </div>
            ) : (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  Areas to change · {areas.length}/{SEEDREAM_EDIT_MAX_AREAS}
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {areas.length >= SEEDREAM_EDIT_MAX_AREAS
                    ? `That's the most for one edit. Remove an area to mark a different one.`
                    : 'Tap a Point or draw a Box for each thing to fix. Each one gets its own note, and all of them are done in one edit.'}
                </p>
                {areas.length === 0 ? (
                  <p className="mt-3 rounded-[14px] border border-dashed border-border p-3 text-sm text-muted-foreground">
                    No areas yet. Mark one on the picture, or choose {wholeLabel}.
                  </p>
                ) : (
                  <ol className="mt-3 space-y-3">
                    {areas.map((area, index) => (
                      <li key={area.key} className="rounded-[14px] border border-border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="grid h-5 min-w-5 place-items-center bg-primary px-1 type-micro font-semibold leading-none text-primary-foreground" aria-hidden="true">{index + 1}</span>
                            <label htmlFor={`seedream-edit-note-${area.key}`} className="text-sm font-semibold">
                              {`Area ${index + 1} · ${areaKind(area.target)}`}
                            </label>
                          </div>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label={`Remove area ${index + 1}`}
                            onClick={() => removeArea(area.key)}
                            className="h-9 w-9 rounded-control"
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                        <Textarea
                          id={`seedream-edit-note-${area.key}`}
                          value={area.note}
                          maxLength={SEEDREAM_EDIT_INSTRUCTION_MAX}
                          onChange={(event) => updateNote(area.key, event.target.value)}
                          placeholder={index === 0 ? 'What should change here? For example: Remove the dark box behind the logo.' : 'What should change here?'}
                          className="mt-2 min-h-20 rounded-[14px]"
                        />
                      </li>
                    ))}
                  </ol>
                )}
                {areas.length > 0 && (
                  <p className={`mt-1 text-right text-xs ${notesLength > SEEDREAM_EDIT_INSTRUCTION_MAX ? 'text-destructive' : 'text-muted-foreground'}`}>
                    {notesLength.toLocaleString('en-US')}/1,000{areas.length > 1 ? ' across all notes' : ''}
                  </p>
                )}
                {notesLength > SEEDREAM_EDIT_INSTRUCTION_MAX && (
                  <p role="status" className="mt-1 text-xs text-destructive">The notes are too long together. Shorten them to 1,000 characters or fewer.</p>
                )}
              </div>
            )}
            <p className="text-xs leading-5 text-muted-foreground">Green boxes (Keep unchanged) ask Seedream to leave those areas alone as a best effort.</p>
            {protectedAreas.length > 0 && (
              <Button type="button" variant="outline" onClick={() => setProtectedAreas([])} className="min-h-11 w-full rounded-[14px]">
                <ShieldX className="h-4 w-4" /> Clear keep-unchanged areas
              </Button>
            )}
            <div className="rounded-[14px] border border-border bg-muted/45 p-4 text-sm leading-6">
              <p className="font-semibold">New flattened result · {formatUsageDollars(SEEDREAM_EDIT_CENTS)} of usage</p>
              <UsageCostHint cents={SEEDREAM_EDIT_CENTS} className="text-sm" />
              <p className="mt-1 text-muted-foreground">{resultNote}</p>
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
              <Button type="button" onClick={() => void submit()} disabled={!draft || !confirmed || submitting} className="min-h-11 rounded-[14px]">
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
