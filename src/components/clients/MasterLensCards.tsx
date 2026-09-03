'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Pencil,
  Save,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  CARD_SUMMARY_SECTION,
  getSectionSlice,
  replaceSectionSlice,
  SliceContainsH2Error,
} from '@/lib/clients/master-lens-parser'
import { ConflictDialog } from './_shared/ConflictDialog'

/**
 * Master Lens display + per-section inline edit (U6).
 *
 * Renders the master lens markdown as 9 grouped cards:
 *   • Overview:    Card Summary (the leading blockquote before the first H2)
 *   • Lens Sections (6 core): Brand Voice & Personality, Target Audience,
 *     Topics Covered, Tone & Style, Editorial Perspective, Content Goals
 *   • Appendix:    Additional Context & Guardrails, Voice Fidelity Sample
 *
 * Each card has an always-visible Pencil edit button in its header. Clicking
 * Edit replaces the card body with an auto-grow textarea showing the section's
 * raw markdown slice. Save POSTs a section-level CAS body to
 * `/master-lens/[lensId]/save`; the server validates the section's current
 * slice still matches `previousSlice` and rejects with 409 + the server's
 * current slice if another staff member edited the same section concurrently.
 * On 409 we surface a conflict-resolution affordance (Keep mine / Take theirs
 * / Edit further); we never silently auto-reload-and-discard.
 *
 * The slicer guards against `## H2` lines inside section content. The card
 * editor catches that 422 response and surfaces an inline error without
 * discarding the user's text.
 */

interface SectionDef {
  /** Stable identifier — either CARD_SUMMARY_SECTION or the H2 title. */
  id: string
  /** What the user sees as the card title. */
  label: string
  group: 'overview' | 'lens' | 'appendix'
}

/**
 * ENG-481 — the anchor a section card carries, so a rail beside the editor can jump to it.
 * One spelling, exported, because the rail and the card must agree byte for byte.
 */
export function lensSectionAnchorId(sectionId: string): string {
  return `lens-section-${sectionId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}`
}

/** The sections the editor renders, in order — exported for the Voice screen's rail (ENG-481). */
const SECTIONS: SectionDef[] = [
  { id: CARD_SUMMARY_SECTION, label: 'Card Summary', group: 'overview' },
  { id: 'Brand Voice & Personality', label: 'Brand Voice & Personality', group: 'lens' },
  { id: 'Target Audience', label: 'Target Audience', group: 'lens' },
  { id: 'Topics Covered', label: 'Topics Covered', group: 'lens' },
  { id: 'Tone & Style', label: 'Tone & Style', group: 'lens' },
  { id: 'Editorial Perspective', label: 'Editorial Perspective', group: 'lens' },
  { id: 'Content Goals', label: 'Content Goals', group: 'lens' },
  {
    id: 'Additional Context & Guardrails',
    label: 'Additional Context & Guardrails',
    group: 'appendix',
  },
  { id: 'Voice Fidelity Sample', label: 'Voice Fidelity Sample', group: 'appendix' },
]

export const MASTER_LENS_SECTIONS: ReadonlyArray<SectionDef> = SECTIONS

export interface MasterLensCardsProps {
  workspaceId: string
  lensId: string
  initialMd: string
  initialVersion: number
  isDefinitive: boolean
  onSaved?: (next: {
    versionNumber: number
    masterLensMd: string
    isDefinitive: boolean
  }) => void
}

interface ConflictState {
  sectionId: string
  pendingNewSlice: string
  serverCurrentSlice: string
  serverCurrentVersion: number
}

export function MasterLensCards({
  workspaceId,
  lensId,
  initialMd,
  initialVersion,
  isDefinitive,
  onSaved,
}: MasterLensCardsProps) {
  const [fullMd, setFullMd] = useState(initialMd)
  const [currentVersion, setCurrentVersion] = useState(initialVersion)
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [keepMineSubmitting, setKeepMineSubmitting] = useState(false)

  // Sync local state when the parent passes a new lens (avoids the
  // useState(prop) mount-capture anti-pattern flagged in docs/solutions/).
  useEffect(() => {
    setFullMd(initialMd)
  }, [initialMd])
  useEffect(() => {
    setCurrentVersion(initialVersion)
  }, [initialVersion])

  return (
    <div className="space-y-6">
      <GroupedCards
        sections={SECTIONS}
        fullMd={fullMd}
        currentVersion={currentVersion}
        editingSectionId={editingSectionId}
        isDefinitive={isDefinitive}
        onEditStart={setEditingSectionId}
        onEditEnd={() => setEditingSectionId(null)}
        onSaveResponse={(versionNumber, masterLensMd, nextIsDefinitive) => {
          setFullMd(masterLensMd)
          setCurrentVersion(versionNumber)
          setEditingSectionId(null)
          onSaved?.({
            versionNumber,
            masterLensMd,
            isDefinitive: nextIsDefinitive,
          })
        }}
        onConflict={c => setConflict(c)}
        workspaceId={workspaceId}
        lensId={lensId}
      />

      {conflict && (
        <ConflictDialog
          conflict={conflict}
          sectionLabel={
            SECTIONS.find(s => s.id === conflict.sectionId)?.label ??
            conflict.sectionId
          }
          dialogTitleId="master-conflict-dialog-title"
          keepMineSubmitting={keepMineSubmitting}
          onClose={() => {
            if (keepMineSubmitting) return
            setConflict(null)
          }}
          onKeepMine={async () => {
            if (keepMineSubmitting) return
            setKeepMineSubmitting(true)
            // Resend the save with previousSlice = server's currentSlice so
            // the CAS check now passes. Reuses the existing save handler via
            // the same path the original Save click took.
            try {
              const result = await postSectionSave({
                workspaceId,
                lensId,
                sectionName: conflict.sectionId,
                previousSlice: conflict.serverCurrentSlice,
                newSlice: conflict.pendingNewSlice,
              })
              if (result.ok) {
                setFullMd(result.masterLensMd)
                setCurrentVersion(result.versionNumber)
                setEditingSectionId(null)
                setConflict(null)
                onSaved?.({
                  versionNumber: result.versionNumber,
                  masterLensMd: result.masterLensMd,
                  isDefinitive: result.isDefinitive,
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
            // SectionCard re-renders with what was kept — without waiting on
            // a parent refetch.
            try {
              const merged = replaceSectionSlice(
                fullMd,
                conflict.sectionId,
                conflict.serverCurrentSlice
              )
              setFullMd(merged)
              setCurrentVersion(conflict.serverCurrentVersion)
            } catch {
              // If the slicer rejects (e.g. server slice happens to contain a
              // `##` line — should be impossible since it came from a saved
              // doc, but defend), fall back to clearing edit mode and
              // letting the next parent refetch reconcile.
            }
            setConflict(null)
            setEditingSectionId(null)
            toast.message("Their changes kept — your edit discarded.")
          }}
          onEditFurther={() => {
            // Return to the textarea with the user's pending value preserved
            // and the section still in edit mode.
            setConflict(null)
            setEditingSectionId(conflict.sectionId)
          }}
        />
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Grouped card rendering
// ─────────────────────────────────────────────────────────────────────────────

interface GroupedCardsProps {
  sections: SectionDef[]
  fullMd: string
  currentVersion: number
  editingSectionId: string | null
  isDefinitive: boolean
  onEditStart: (id: string) => void
  onEditEnd: () => void
  onSaveResponse: (versionNumber: number, masterLensMd: string, isDefinitive: boolean) => void
  onConflict: (c: ConflictState) => void
  workspaceId: string
  lensId: string
}

function GroupedCards(props: GroupedCardsProps) {
  const overview = props.sections.filter(s => s.group === 'overview')
  const lens = props.sections.filter(s => s.group === 'lens')
  const appendix = props.sections.filter(s => s.group === 'appendix')

  return (
    <>
      {overview.length > 0 && (
        <section className="space-y-2">
          <GroupLabel>Overview</GroupLabel>
          {overview.map(s => (
            <SectionCard
              key={s.id}
              section={s}
              fullMd={props.fullMd}
              currentVersion={props.currentVersion}
              isEditing={props.editingSectionId === s.id}
              editLocked={
                props.editingSectionId !== null &&
                props.editingSectionId !== s.id
              }
              showDefinitiveBadge={
                s.id === CARD_SUMMARY_SECTION && props.isDefinitive
              }
              cardClassName="border-2"
              onEditStart={() => props.onEditStart(s.id)}
              onEditEnd={props.onEditEnd}
              onSaveResponse={props.onSaveResponse}
              onConflict={props.onConflict}
              workspaceId={props.workspaceId}
              lensId={props.lensId}
            />
          ))}
        </section>
      )}

      {lens.length > 0 && (
        <section className="space-y-3">
          <GroupLabel>Lens Sections</GroupLabel>
          <div className="space-y-3">
            {lens.map(s => (
              <SectionCard
                key={s.id}
                section={s}
                fullMd={props.fullMd}
                currentVersion={props.currentVersion}
                isEditing={props.editingSectionId === s.id}
                editLocked={
                  props.editingSectionId !== null &&
                  props.editingSectionId !== s.id
                }
                onEditStart={() => props.onEditStart(s.id)}
                onEditEnd={props.onEditEnd}
                onSaveResponse={props.onSaveResponse}
                onConflict={props.onConflict}
                workspaceId={props.workspaceId}
                lensId={props.lensId}
              />
            ))}
          </div>
        </section>
      )}

      {appendix.length > 0 && (
        <section className="space-y-3 border-t border-border pt-6">
          <GroupLabel>Appendix</GroupLabel>
          <div className="space-y-3">
            {appendix.map(s => (
              <SectionCard
                key={s.id}
                section={s}
                fullMd={props.fullMd}
                currentVersion={props.currentVersion}
                isEditing={props.editingSectionId === s.id}
                editLocked={
                  props.editingSectionId !== null &&
                  props.editingSectionId !== s.id
                }
                onEditStart={() => props.onEditStart(s.id)}
                onEditEnd={props.onEditEnd}
                onSaveResponse={props.onSaveResponse}
                onConflict={props.onConflict}
                workspaceId={props.workspaceId}
                lensId={props.lensId}
              />
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground font-sans">
      {children}
    </p>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SectionCard — read mode + inline editor
// ─────────────────────────────────────────────────────────────────────────────

interface SectionCardProps {
  section: SectionDef
  fullMd: string
  currentVersion: number
  isEditing: boolean
  editLocked: boolean
  showDefinitiveBadge?: boolean
  cardClassName?: string
  onEditStart: () => void
  onEditEnd: () => void
  onSaveResponse: (
    versionNumber: number,
    masterLensMd: string,
    isDefinitive: boolean
  ) => void
  onConflict: (c: ConflictState) => void
  workspaceId: string
  lensId: string
}

function SectionCard(props: SectionCardProps) {
  const editButtonRef = useRef<HTMLButtonElement>(null)
  const slice = useMemo(
    () => getSectionSlice(props.fullMd, props.section.id),
    [props.fullMd, props.section.id]
  )

  // Slice is null if the section doesn't exist in the markdown. Only one
  // section is allowed to be missing on legacy lenses today: Additional
  // Context & Guardrails (added May 2026). Legacy lenses pre-date the H2;
  // the card surfaces a "re-generate to add" hint instead of an editor so
  // Save doesn't silently fail with `section_not_found`. All other sections
  // are produced by the generator unconditionally — a missing slice there
  // means the markdown is malformed and we still allow Edit (Save will 404,
  // surfaces the real issue) so AMs aren't stranded.
  const sectionMissing = slice === null
  const isLegacyOptional =
    props.section.id === 'Additional Context & Guardrails'
  const safeSlice = slice ?? ''

  return (
    <div
      id={lensSectionAnchorId(props.section.id)}
      className={
        `scroll-mt-24 rounded-md border p-4 transition-colors ` +
        (props.isEditing
          ? 'border-primary ring-1 ring-primary/20 '
          : 'border-border ') +
        (props.editLocked ? 'opacity-50 ' : '') +
        (props.cardClassName ?? '')
      }
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-display font-semibold text-foreground">
            {props.section.label}
          </h4>
          {props.showDefinitiveBadge && (
            <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide bg-primary/10 text-primary px-1.5 py-0.5 rounded">
              <CheckCircle2 className="w-3 h-3" /> Definitive
            </span>
          )}
        </div>
        {!props.isEditing && !(sectionMissing && isLegacyOptional) && (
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

      {sectionMissing && isLegacyOptional ? (
        <div className="text-sm">
          <p className="italic text-muted-foreground">
            Not in this lens version — re-generate the Master Lens to add this
            section.
          </p>
        </div>
      ) : props.isEditing ? (
        <SectionEditor
          section={props.section}
          initialSlice={safeSlice}
          fullMd={props.fullMd}
          currentVersion={props.currentVersion}
          workspaceId={props.workspaceId}
          lensId={props.lensId}
          onCancel={() => {
            props.onEditEnd()
            // Defer focus return so the editor unmounts first.
            requestAnimationFrame(() => editButtonRef.current?.focus())
          }}
          onSaveResponse={(v, md, def) => {
            props.onSaveResponse(v, md, def)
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
  section: SectionDef
  initialSlice: string
  fullMd: string
  currentVersion: number
  workspaceId: string
  lensId: string
  onCancel: () => void
  onSaveResponse: (
    versionNumber: number,
    masterLensMd: string,
    isDefinitive: boolean
  ) => void
  onConflict: (c: ConflictState) => void
}

function SectionEditor(props: SectionEditorProps) {
  const [value, setValue] = useState(props.initialSlice)
  const [isSaving, setIsSaving] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Focus into the textarea on mount (D-08).
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  // Esc cancels (D-08).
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

    // Client-side slicer guard — fail fast, don't even hit the server when
    // the new slice contains a `## H2` line.
    try {
      replaceSectionSlice(props.fullMd, props.section.id, value)
    } catch (err) {
      if (err instanceof SliceContainsH2Error) {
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
        props.onSaveResponse(
          result.versionNumber,
          result.masterLensMd,
          result.isDefinitive
        )
        return
      }

      if (result.code === 'section_stale') {
        // Surface conflict UI — don't auto-reload-and-discard.
        props.onConflict({
          sectionId: props.section.id,
          pendingNewSlice: value,
          serverCurrentSlice: result.currentSlice,
          serverCurrentVersion: result.currentVersion,
        })
        return
      }

      // Validation or other server error — surface inline.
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
  masterLensMd: string
  isDefinitive: boolean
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
    `/api/clients/${args.workspaceId}/master-lens/${args.lensId}/save`,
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
    master_lens_md: string
    is_definitive: boolean
  }
  return {
    ok: true,
    versionNumber: body.version_number,
    masterLensMd: body.master_lens_md,
    isDefinitive: body.is_definitive,
  }
}
