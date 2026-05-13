'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  Loader2,
  Pencil,
  Save,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  getSampleSectionSlice,
  replaceSampleSectionSlice,
  SampleSliceContainsH1Error,
  SAMPLE_LENS_SECTIONS,
} from '@/lib/clients/sample-lens-parser'
import { ConflictDialog } from './_shared/ConflictDialog'

/**
 * Sample Lens display + per-section inline edit (U3).
 *
 * Renders the sample lens markdown as 6 flat cards (one per H1 section). Each
 * card has an always-visible Pencil edit button. Clicking Edit replaces the
 * card body with an auto-grow textarea showing the section's raw markdown
 * slice. Save POSTs a section-level CAS body to
 * `/api/clients/[workspaceId]/sample-lens/[lensId]/save`. On 409
 * `section_stale` we surface the same Keep mine / Take theirs / Edit further
 * conflict dialog used by master-lens cards.
 *
 * The slicer guards against `# H1` lines inside section content. The card
 * editor catches the 422 response (or the equivalent client-side throw) and
 * surfaces an inline error without discarding the user's text.
 */

const SECTIONS = SAMPLE_LENS_SECTIONS.map(name => ({ id: name, label: name }))

export interface SampleLensCardsProps {
  workspaceId: string
  lensId: string
  initialMd: string
  /**
   * Whether the user is currently mid-edit on any section. Parent can use this
   * to disable a "Continue to Step 2" button while an edit is in flight.
   */
  onEditingChange?: (isEditing: boolean) => void
  onSaved?: (next: { versionNumber: number; sampleLensMd: string }) => void
}

interface ConflictState {
  sectionId: string
  pendingNewSlice: string
  serverCurrentSlice: string
  serverCurrentVersion: number
}

export function SampleLensCards({
  workspaceId,
  lensId,
  initialMd,
  onEditingChange,
  onSaved,
}: SampleLensCardsProps) {
  const [fullMd, setFullMd] = useState(initialMd)
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [keepMineSubmitting, setKeepMineSubmitting] = useState(false)

  useEffect(() => {
    setFullMd(initialMd)
  }, [initialMd])
  useEffect(() => {
    onEditingChange?.(editingSectionId !== null)
  }, [editingSectionId, onEditingChange])

  return (
    <div className="space-y-3">
      {SECTIONS.map(s => (
        <SectionCard
          key={s.id}
          section={s}
          fullMd={fullMd}
          isEditing={editingSectionId === s.id}
          editLocked={editingSectionId !== null && editingSectionId !== s.id}
          onEditStart={() => setEditingSectionId(s.id)}
          onEditEnd={() => setEditingSectionId(null)}
          onSaveResponse={(versionNumber, sampleLensMd) => {
            setFullMd(sampleLensMd)
            setEditingSectionId(null)
            onSaved?.({ versionNumber, sampleLensMd })
          }}
          onConflict={c => setConflict(c)}
          workspaceId={workspaceId}
          lensId={lensId}
        />
      ))}

      {conflict && (
        <ConflictDialog
          conflict={conflict}
          sectionLabel={
            SECTIONS.find(s => s.id === conflict.sectionId)?.label ??
            conflict.sectionId
          }
          dialogTitleId="sample-conflict-dialog-title"
          keepMineSubmitting={keepMineSubmitting}
          onClose={() => {
            if (keepMineSubmitting) return
            setConflict(null)
          }}
          onKeepMine={async () => {
            if (keepMineSubmitting) return
            setKeepMineSubmitting(true)
            try {
              const result = await postSectionSave({
                workspaceId,
                lensId,
                sectionName: conflict.sectionId,
                previousSlice: conflict.serverCurrentSlice,
                newSlice: conflict.pendingNewSlice,
              })
              if (result.ok) {
                setFullMd(result.sampleLensMd)
                setEditingSectionId(null)
                setConflict(null)
                onSaved?.({
                  versionNumber: result.versionNumber,
                  sampleLensMd: result.sampleLensMd,
                })
                toast.success(`Saved as v${result.versionNumber}`)
              } else {
                toast.error(result.message)
              }
            } catch (err) {
              toast.error((err as Error).message)
            } finally {
              setKeepMineSubmitting(false)
            }
          }}
          onTakeTheirs={() => {
            // Adopt the server's current slice into the local fullMd so the
            // section card re-renders with what was kept — no wait for parent
            // refetch.
            try {
              const merged = replaceSampleSectionSlice(
                fullMd,
                conflict.sectionId,
                conflict.serverCurrentSlice
              )
              setFullMd(merged)
            } catch {
              // Defensive: server slice should never trigger the H1 guard
              // (it came from a saved doc). Fall back to clearing edit mode.
            }
            setConflict(null)
            setEditingSectionId(null)
            toast.message("Their changes kept — your edit discarded.")
          }}
          onEditFurther={() => {
            setConflict(null)
            setEditingSectionId(conflict.sectionId)
          }}
        />
      )}

    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SectionCard — read mode + inline editor
// ─────────────────────────────────────────────────────────────────────────────

interface SectionCardProps {
  section: { id: string; label: string }
  fullMd: string
  isEditing: boolean
  editLocked: boolean
  onEditStart: () => void
  onEditEnd: () => void
  onSaveResponse: (versionNumber: number, sampleLensMd: string) => void
  onConflict: (c: ConflictState) => void
  workspaceId: string
  lensId: string
}

function SectionCard(props: SectionCardProps) {
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const slice = useMemo(
    () => getSampleSectionSlice(props.fullMd, props.section.id),
    [props.fullMd, props.section.id]
  )
  const safeSlice = slice ?? ''

  return (
    <div
      className={
        `rounded-md border p-4 transition-colors ` +
        (props.isEditing
          ? 'border-primary ring-1 ring-primary/20 '
          : 'border-border ') +
        (props.editLocked ? 'opacity-50 ' : '')
      }
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <h4 className="text-sm font-display font-semibold text-foreground">
          {props.section.label}
        </h4>
        {!props.isEditing && (
          <Button
            ref={editButtonRef}
            size="sm"
            variant="ghost"
            onClick={props.onEditStart}
            disabled={props.editLocked}
            aria-label={`Edit ${props.section.label}`}
            className="h-7 w-7 p-0"
          >
            <Pencil className="w-4 h-4" />
          </Button>
        )}
      </div>

      {props.isEditing ? (
        <SectionEditor
          section={props.section}
          initialSlice={safeSlice}
          fullMd={props.fullMd}
          workspaceId={props.workspaceId}
          lensId={props.lensId}
          onCancel={() => {
            props.onEditEnd()
            requestAnimationFrame(() => editButtonRef.current?.focus())
          }}
          onSaveResponse={(v, md) => {
            props.onSaveResponse(v, md)
            requestAnimationFrame(() => editButtonRef.current?.focus())
          }}
          onConflict={props.onConflict}
        />
      ) : (
        <div className="text-sm">
          {safeSlice.trim().length > 0 ? (
            <GuideRenderer markdown={safeSlice} />
          ) : (
            <p className="italic text-muted-foreground">
              No content yet — click the pencil to add.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SectionEditor — inline textarea + Save/Cancel + slicer-guard inline error
// ─────────────────────────────────────────────────────────────────────────────

interface SectionEditorProps {
  section: { id: string; label: string }
  initialSlice: string
  fullMd: string
  workspaceId: string
  lensId: string
  onCancel: () => void
  onSaveResponse: (versionNumber: number, sampleLensMd: string) => void
  onConflict: (c: ConflictState) => void
}

function SectionEditor(props: SectionEditorProps) {
  const [value, setValue] = useState(props.initialSlice)
  const [isSaving, setIsSaving] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        props.onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [props])

  async function handleSave() {
    setInlineError(null)

    // Client-side slicer guard — fail fast.
    try {
      replaceSampleSectionSlice(props.fullMd, props.section.id, value)
    } catch (err) {
      if (err instanceof SampleSliceContainsH1Error) {
        setInlineError(err.message)
        return
      }
      throw err
    }

    setIsSaving(true)
    try {
      const result = await postSectionSave({
        workspaceId: props.workspaceId,
        lensId: props.lensId,
        sectionName: props.section.id,
        previousSlice: props.initialSlice,
        newSlice: value,
      })

      if (result.ok) {
        toast.success(`Saved as v${result.versionNumber}`)
        props.onSaveResponse(result.versionNumber, result.sampleLensMd)
        return
      }

      if (result.code === 'section_stale') {
        props.onConflict({
          sectionId: props.section.id,
          pendingNewSlice: value,
          serverCurrentSlice: result.currentSlice,
          serverCurrentVersion: result.currentVersion,
        })
        return
      }

      setInlineError(result.message)
    } catch (err) {
      setInlineError((err as Error).message || 'Save failed')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={e => setValue(e.target.value)}
        disabled={isSaving}
        className="resize-none [field-sizing:content] font-mono text-sm"
        aria-label={`Edit ${props.section.label}`}
      />

      {inlineError && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 flex items-start gap-2 text-xs">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
          <p className="text-amber-700">{inlineError}</p>
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={props.onCancel}
          disabled={isSaving}
          className="gap-1.5"
        >
          <X className="w-3.5 h-3.5" /> Cancel
        </Button>
        <Button
          size="sm"
          onClick={handleSave}
          disabled={isSaving || value === props.initialSlice}
          className="gap-1.5"
        >
          {isSaving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Save className="w-3.5 h-3.5" />
          )}
          Save
        </Button>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Save call — shared by SectionEditor and ConflictDialog's "Keep mine"
// ─────────────────────────────────────────────────────────────────────────────

type SaveSuccess = {
  ok: true
  versionNumber: number
  sampleLensMd: string
}
type SaveConflict = {
  ok: false
  code: 'section_stale'
  currentSlice: string
  currentVersion: number
  message: string
}
type SaveError = { ok: false; code: 'error'; message: string }
type SaveResult = SaveSuccess | SaveConflict | SaveError

async function postSectionSave(args: {
  workspaceId: string
  lensId: string
  sectionName: string
  previousSlice: string
  newSlice: string
}): Promise<SaveResult> {
  const res = await fetch(
    `/api/clients/${args.workspaceId}/sample-lens/${args.lensId}/save`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sectionName: args.sectionName,
        previousSlice: args.previousSlice,
        newSlice: args.newSlice,
      }),
    }
  )

  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      currentSlice?: string
      currentVersion?: number
    }
    if (
      body.error === 'section_stale' &&
      typeof body.currentSlice === 'string' &&
      typeof body.currentVersion === 'number'
    ) {
      return {
        ok: false,
        code: 'section_stale',
        currentSlice: body.currentSlice,
        currentVersion: body.currentVersion,
        message: 'Another staff member edited this section.',
      }
    }
    return { ok: false, code: 'error', message: 'Save conflict (409).' }
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      detail?: string
      missing?: string[]
    }
    const msg =
      body.detail ??
      body.error ??
      (body.missing && body.missing.length > 0
        ? `Missing components: ${body.missing.join(', ')}`
        : `Save failed (${res.status})`)
    return { ok: false, code: 'error', message: msg }
  }

  const body = (await res.json()) as {
    version_number: number
    sample_lens_md: string
  }
  return {
    ok: true,
    versionNumber: body.version_number,
    sampleLensMd: body.sample_lens_md,
  }
}
