'use client'

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { format } from 'date-fns'
import {
  Loader2,
  Sparkles,
  AlertCircle,
  CheckCircle,
  ListTree,
  Lock,
  Pencil,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import {
  EditorialGuidelineEditor,
  postEditorialGuidelineSave,
  type EditorialGuidelineSectionsPatch,
} from './EditorialGuidelineEditor'
import { EditorialGuidelineStaleInputBadge } from './EditorialGuidelineStaleInputBadge'
import { EditorialGuidelineProgressIndicator } from './EditorialGuidelineProgressIndicator'
import { EditorialGuidelineTranscriptInput } from './EditorialGuidelineTranscriptInput'
import { EditorialGuidelineMergeDialog } from './EditorialGuidelineMergeDialog'
import {
  EditorialGuidelineApproveDialog,
  type EditorialGuidelineApproveResult,
} from './EditorialGuidelineApproveDialog'
import {
  EditorialGuidelineRollbackDialog,
  type EditorialGuidelineRollbackResult,
} from './EditorialGuidelineRollbackDialog'
import type { EditorialGuidelineVersion } from '@/types/database'
import type {
  EditorialGuidelinePayload,
  FieldOverride,
} from '@/lib/clients/editorial-guideline-types'

/**
 * Pipeline step 5 — Editorial Guideline (U8).
 *
 * Orchestrates every Step 5 UI affordance:
 *   - Locked placeholder when Master Lens is not Definitive (gate R1).
 *   - Stale-input badge + Regenerate flow (R19, R20).
 *   - Progress indicator across every long-running op (R26).
 *   - "Generate draft editorial guideline" CTA when no version exists.
 *   - Schema-driven editor (U6) with debounced auto-save.
 *   - Question-set accordion + Generate / Regenerate questions CTA (F2).
 *   - Transcript paste + Extract → merge dialog flow (F2).
 *   - Approve dialog + emerald approved badge + "Edits since approval" (R18).
 *   - Version history with rollback dialog (R27).
 *
 * Every mutation triggers a fresh fetch of the version history endpoint
 * (`GET /api/clients/[workspaceId]/editorial-guideline-versions`) so the
 * accordion stays in sync, and a `router.refresh()` so the parent server
 * component re-runs the Master Lens + sample-inputs reads (the stale badge
 * depends on those timestamps).
 */

export interface EditorialGuidelineStepProps {
  workspaceId: string
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  masterLensDefinitiveSet: boolean
  masterLensDefinitiveAt: string | null
  sampleInputsUpdatedAt: string | null
  currentUserId: string
  currentUserDisplayName: string
}

/** Format an ISO timestamp the way the approved-badge wants it. */
function formatApprovedAt(iso: string | null): string {
  if (!iso) return ''
  try {
    return format(new Date(iso), 'MMM d, yyyy')
  } catch {
    return ''
  }
}

export function EditorialGuidelineStep({
  workspaceId,
  currentGuidelineVersion,
  guidelineVersions,
  masterLensDefinitiveSet,
  masterLensDefinitiveAt,
  sampleInputsUpdatedAt,
  currentUserId: _currentUserId,
  currentUserDisplayName,
}: EditorialGuidelineStepProps) {
  const router = useRouter()

  // ─── State ───
  const [version, setVersion] = useState<EditorialGuidelineVersion | null>(
    currentGuidelineVersion,
  )
  const [history, setHistory] =
    useState<EditorialGuidelineVersion[]>(guidelineVersions)

  const [isGenerating, setIsGenerating] = useState(false)
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false)
  const [isExtracting, setIsExtracting] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)
  const [isApproving, setIsApproving] = useState(false)
  const [isRollingBack, setIsRollingBack] = useState(false)

  const [mergeDialogOverrides, setMergeDialogOverrides] = useState<
    FieldOverride[] | null
  >(null)
  const [approveOpen, setApproveOpen] = useState(false)
  const [rollbackTarget, setRollbackTarget] = useState<{
    id: string
    versionNumber: number
  } | null>(null)

  // ─── Helpers ───
  const refetchEverything = useCallback(async () => {
    // Pull the latest version-history list; the current row is the entry
    // with `is_current === true`. Mirrors the lens-versions route shape.
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/editorial-guideline-versions`,
      )
      if (res.ok) {
        const body = (await res.json()) as {
          versions: EditorialGuidelineVersion[]
        }
        const rows = body.versions ?? []
        setHistory(rows)
        const current = rows.find(v => v.is_current === true) ?? null
        setVersion(current)
      }
    } catch {
      // Best-effort — the router.refresh below will surface fresh state on
      // the next paint if the version-history fetch transiently failed.
    }
    router.refresh()
  }, [workspaceId, router])

  // ─── Action handlers ───
  const handleGenerate = useCallback(async () => {
    setIsGenerating(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/editorial-guideline/generate`,
        { method: 'POST' },
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
        }
        if (body.error === 'no_definitive_master_lens') {
          toast.error('Master Lens must be Definitive before generating.')
          return
        }
        toast.error(body.error ?? `Generation failed (${res.status})`)
        return
      }
      await refetchEverything()
      toast.success('Draft editorial guideline generated')
    } catch (err) {
      toast.error((err as Error).message || 'Generation failed')
    } finally {
      setIsGenerating(false)
    }
  }, [workspaceId, refetchEverything])

  const handleRegenerate = useCallback(async () => {
    setIsRegenerating(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/editorial-guideline/generate`,
        { method: 'POST' },
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
        }
        toast.error(body.error ?? `Regeneration failed (${res.status})`)
        return
      }
      await refetchEverything()
      toast.success('Editorial guideline regenerated from current inputs')
    } catch (err) {
      toast.error((err as Error).message || 'Regeneration failed')
    } finally {
      setIsRegenerating(false)
    }
  }, [workspaceId, refetchEverything])

  const handleGenerateQuestions = useCallback(async () => {
    if (!version) return
    // If a question set already exists AND there's been at least one
    // extractor run, surface the brainstorm-spec'd confirm copy. Native
    // confirm() is acceptable for v1 — the brainstorm F2 note didn't
    // require a custom dialog.
    const hasExistingQuestionSet =
      version.json_payload.question_set !== null &&
      version.json_payload.question_set !== undefined
    const hasExtracted = version.json_payload.last_extraction_at !== null
    if (hasExistingQuestionSet && hasExtracted) {
      if (
        typeof window !== 'undefined' &&
        !window.confirm(
          'Re-generating questions will not affect already-extracted field values. Continue?',
        )
      ) {
        return
      }
    }

    setIsGeneratingQuestions(true)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/editorial-guideline/${version.editorial_guideline_id}/generate-questions`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expected_version: version.version }),
        },
      )
      if (res.status === 409) {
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
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
        }
        toast.error(body.error ?? `Question generation failed (${res.status})`)
        return
      }
      await refetchEverything()
      toast.success('Operational questions generated')
    } catch (err) {
      toast.error((err as Error).message || 'Question generation failed')
    } finally {
      setIsGeneratingQuestions(false)
    }
  }, [workspaceId, version, refetchEverything])

  const handleExtract = useCallback(
    async (transcript: string) => {
      if (!version) return
      setIsExtracting(true)
      try {
        const res = await fetch(
          `/api/clients/${workspaceId}/editorial-guideline/${version.editorial_guideline_id}/extract-from-transcript`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              transcript,
              expected_version: version.version,
            }),
          },
        )
        if (res.status === 409) {
          // 409 now exclusively means the in-flight advisory lock is held
          // (B4 / rel-003). The "extractor lost CAS on the timestamp
          // patch" path is no longer a 409 (B4 / rel-002 — overrides are
          // returned as 200 with `timestamp_save_stale: true`).
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          if (body.error === 'generate_in_progress') {
            toast.error(
              'Another extraction is in progress. Wait for it to finish before retrying.',
            )
            return
          }
          toast.error(
            'Another staff member has edited. Reload to see latest.',
            {
              action: {
                label: 'Reload',
                onClick: () => {
                  if (typeof window !== 'undefined') window.location.reload()
                },
              },
            },
          )
          return
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          toast.error(body.error ?? `Extraction failed (${res.status})`)
          return
        }
        const body = (await res.json()) as {
          overrides: FieldOverride[]
          // B4 / rel-002: present and truthy when the extractor succeeded
          // but the `last_extraction_at` patch lost CAS. Overrides are
          // still actionable — the merge dialog's /save uses its own
          // expected_version. We still re-fetch (router.refresh +
          // version-history GET) so the AM sees the AM's concurrent edit
          // landed during the extraction.
          timestamp_save_stale?: boolean
        }
        // Always re-fetch so the version-bump from last_extraction_at AND
        // any concurrent edit that landed during the 280s LLM run both
        // surface. Do this BEFORE opening the merge dialog so the dialog's
        // currentPayload reflects the latest state.
        await refetchEverything()
        setMergeDialogOverrides(body.overrides ?? [])
        if (body.timestamp_save_stale) {
          // Surface a hint so the AM knows their concurrent edit was
          // picked up — without it the apply could feel surprising.
          toast.info(
            'Extracted overrides — a concurrent edit landed during extraction. Review against the latest draft.',
          )
        }
      } catch (err) {
        toast.error((err as Error).message || 'Extraction failed')
      } finally {
        setIsExtracting(false)
      }
    },
    [workspaceId, version, refetchEverything],
  )

  const handleMergeApply = useCallback(
    async (accepted: FieldOverride[]) => {
      if (!version) return
      if (accepted.length === 0) return
      // Group accepted overrides by section_id (the part before the dot
      // in `field_key`) and build the canonical full-key patch the saver
      // expects.
      const patch: EditorialGuidelineSectionsPatch = {}
      for (const o of accepted) {
        const sectionId = o.field_key.split('.')[0]
        if (!sectionId) continue
        const sectionPatch = patch[sectionId] ?? { fields: {} }
        sectionPatch.fields = {
          ...sectionPatch.fields,
          [o.field_key]: { value: o.proposed_value },
        }
        patch[sectionId] = sectionPatch
      }

      try {
        const result = await postEditorialGuidelineSave(
          workspaceId,
          version.editorial_guideline_id,
          patch,
          version.version,
          'extractor_apply',
        )
        if ('stale' in result && result.stale) {
          toast.error(
            'Another staff member has edited. Reload to see latest.',
            {
              action: {
                label: 'Reload',
                onClick: () => {
                  if (typeof window !== 'undefined') window.location.reload()
                },
              },
            },
          )
          return
        }
        toast.success(
          `Applied ${accepted.length} extractor change${accepted.length === 1 ? '' : 's'}`,
        )
        await refetchEverything()
      } catch (err) {
        toast.error((err as Error).message || 'Failed to apply changes')
      }
    },
    [workspaceId, version, refetchEverything],
  )

  const handleEditorPatch = useCallback(
    async (
      patch: EditorialGuidelineSectionsPatch,
      source: 'am_inline' | 'extractor_apply',
    ) => {
      if (!version) {
        throw new Error('No current version to save against')
      }
      const result = await postEditorialGuidelineSave(
        workspaceId,
        version.editorial_guideline_id,
        patch,
        version.version,
        source,
      )
      // Reflect the bumped version locally so subsequent saves carry the
      // latest CAS token without needing a full refetch round-trip.
      if (!('stale' in result) || !result.stale) {
        setVersion(prev =>
          prev
            ? {
                ...prev,
                version: result.version,
                json_payload: result.payload,
              }
            : prev,
        )
      }
      return result
    },
    [workspaceId, version],
  )

  const handleEditorError = useCallback(
    (err: {
      type: 'stale' | 'needs_tech_immutable' | 'network'
      message?: string
    }) => {
      if (err.type === 'stale') {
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
      if (err.type === 'needs_tech_immutable') {
        toast.error('That field is handled offline by the technical team.')
        return
      }
      toast.error(err.message ?? 'Save failed')
    },
    [],
  )

  const handleApprove = useCallback(
    async (input: {
      expectedVersion: number
      versionId: string
    }): Promise<EditorialGuidelineApproveResult> => {
      if (!version) {
        return { status: 'stale', errorMessage: 'No current version' }
      }
      setIsApproving(true)
      try {
        const res = await fetch(
          `/api/clients/${workspaceId}/editorial-guideline/${version.editorial_guideline_id}/approve`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              expected_version: input.expectedVersion,
              version_id: input.versionId,
            }),
          },
        )
        if (res.status === 409) {
          const body = (await res.json().catch(() => ({}))) as {
            current_version?: number
          }
          return { status: 'stale', currentVersion: body.current_version }
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          if (body.error === 'not_current') {
            return { status: 'not_current' }
          }
          return {
            status: 'stale',
            errorMessage: body.error ?? `Approval failed (${res.status})`,
          }
        }
        const body = (await res.json()) as {
          status: 'ok' | 'already_approved'
        }
        if (body.status === 'already_approved') {
          await refetchEverything()
          return { status: 'already_approved' }
        }
        await refetchEverything()
        return { status: 'ok' }
      } catch (err) {
        return {
          status: 'stale',
          errorMessage: (err as Error).message || 'Approval failed',
        }
      } finally {
        setIsApproving(false)
      }
    },
    [workspaceId, version, refetchEverything],
  )

  const handleRollback = useCallback(
    async (sourceVersionId: string): Promise<EditorialGuidelineRollbackResult> => {
      if (!version) {
        return { status: 'source_not_found', errorMessage: 'No current version' }
      }
      setIsRollingBack(true)
      try {
        const res = await fetch(
          `/api/clients/${workspaceId}/editorial-guideline/${version.editorial_guideline_id}/rollback`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source_version_id: sourceVersionId }),
          },
        )
        // B3 / api-005: server returns 403 for both "source doesn't exist"
        // and "source belongs to a different guideline" — both surface here
        // as `wrong_guideline` (the dialog renders an error toast either
        // way). Keep `source_not_found` in the result union for backward
        // compatibility with callers that already handle it; the route no
        // longer emits it.
        if (res.status === 403) {
          return { status: 'wrong_guideline' }
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          return {
            status: 'source_not_found',
            errorMessage: body.error ?? `Rollback failed (${res.status})`,
          }
        }
        await refetchEverything()
        return { status: 'ok' }
      } catch (err) {
        return {
          status: 'source_not_found',
          errorMessage: (err as Error).message || 'Rollback failed',
        }
      } finally {
        setIsRollingBack(false)
      }
    },
    [workspaceId, version, refetchEverything],
  )

  // ─── Gate: Master Lens not Definitive ───
  if (!masterLensDefinitiveSet) {
    return (
      <div className="p-6 space-y-4">
        <div className="rounded-2xl border-2 border-dashed border-muted-foreground/30 p-8 text-center space-y-3">
          <Lock
            className="w-6 h-6 mx-auto text-muted-foreground"
            aria-hidden="true"
          />
          <h3 className="text-base font-display font-semibold text-foreground">
            Editorial guideline locked
          </h3>
          <p className="text-sm text-muted-foreground font-sans max-w-md mx-auto">
            Promote the Master Lens to Definitive in Step 4 before generating
            the per-client editorial guideline.
          </p>
        </div>
      </div>
    )
  }

  const isAnyOpRunning =
    isGenerating ||
    isGeneratingQuestions ||
    isExtracting ||
    isRegenerating ||
    isApproving ||
    isRollingBack

  // ─── No current version — Generate draft CTA ───
  if (!version) {
    return (
      <div className="p-6 space-y-5">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Generate the editorial guideline
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Seeds 19 sections from the Definitive Master Lens, writing
            samples, and onboarding interview. Expect 30-60 seconds.
          </p>
        </div>

        <EditorialGuidelineProgressIndicator
          isRunning={isGenerating}
          label="Generating draft editorial guideline…"
        />

        <div>
          <Button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="gap-2"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate draft editorial guideline
              </>
            )}
          </Button>
        </div>
      </div>
    )
  }

  // ─── Has a current version ───
  const payload = version.json_payload as EditorialGuidelinePayload
  const transcriptDraft = payload.transcript_draft ?? ''
  const questionSet = payload.question_set
  const hasQuestionSet =
    questionSet !== null &&
    questionSet !== undefined &&
    Array.isArray(
      (questionSet as { blocks?: unknown }).blocks,
    )
  // B4 / rel-007: surface the last question-generator attempt outcome so the
  // AM has a trace when the AI errored. Only render the failed-attempt
  // banner when the most recent attempt failed AND the AM hasn't yet
  // regenerated successfully.
  const lastQuestionSetAttempt = payload.last_question_set_attempt
  const lastAttemptFailed =
    lastQuestionSetAttempt !== null &&
    lastQuestionSetAttempt !== undefined &&
    lastQuestionSetAttempt.status !== 'ok'
  const editsSinceApproval =
    version.is_approved &&
    version.version_at_approval !== null &&
    version.version > version.version_at_approval

  // History list shaping — convert raw EditorialGuidelineVersion rows into
  // the shape `LensVersionHistoryList`'s internal fetch returns. We pass
  // the workspaceId for download URLs but mock `lensType` as 'master' —
  // however `LensVersionHistoryList` actually re-fetches its own list, so
  // we cannot directly inject our rows. Instead, render an in-line history
  // accordion below the editor mirroring the LensVersionHistoryList shape.
  //
  // For simplicity and to keep this within scope, the version history
  // here is rendered as a small custom accordion list using the in-memory
  // `history` array so we don't double-fetch.

  const progressLabel = isGenerating
    ? 'Generating draft editorial guideline…'
    : isGeneratingQuestions
    ? 'Generating operational questions…'
    : isExtracting
    ? 'Extracting from transcript…'
    : isRegenerating
    ? 'Regenerating draft from current inputs…'
    : isApproving
    ? 'Approving version…'
    : isRollingBack
    ? 'Rolling back…'
    : ''

  return (
    <div className="p-6 space-y-5">
      {/* Approved badge */}
      {version.is_approved && (
        <button
          type="button"
          onClick={() => setApproveOpen(true)}
          className="inline-flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
          aria-label="View approval — click to re-approve"
        >
          <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>
            Approved by{' '}
            {version.approved_by_name ?? 'Unknown'}
            {version.approved_at &&
              ` on ${formatApprovedAt(version.approved_at)}`}
          </span>
          {editsSinceApproval && (
            <span className="ml-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-800">
              <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
              Edits since approval
            </span>
          )}
        </button>
      )}

      {/* Stale input badge */}
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt={masterLensDefinitiveAt}
        workspaceSampleInputsUpdatedAt={sampleInputsUpdatedAt}
        guidelineCreatedAt={version.created_at}
        isRegenerating={isRegenerating}
        onRegenerate={handleRegenerate}
      />

      {/* Progress indicator */}
      <EditorialGuidelineProgressIndicator
        isRunning={isAnyOpRunning}
        label={progressLabel || 'Working…'}
      />

      {/* Editor */}
      <EditorialGuidelineEditor
        workspaceId={workspaceId}
        guidelineId={version.editorial_guideline_id}
        payload={payload}
        version={version.version}
        onPatch={handleEditorPatch}
        onError={handleEditorError}
        readOnly={isAnyOpRunning}
      />

      {/* Question set panel */}
      <section className="space-y-3 rounded-lg border bg-card p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-display font-semibold text-foreground flex items-center gap-2">
              <ListTree className="w-4 h-4" aria-hidden="true" />
              Operational questions
            </h4>
            <p className="text-xs text-muted-foreground font-sans mt-1">
              Six-block question scaffold targeted at the unresolved fields
              for your AM's interview.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={hasQuestionSet ? 'outline' : 'default'}
            onClick={handleGenerateQuestions}
            disabled={isAnyOpRunning}
            className="gap-2 shrink-0"
          >
            {isGeneratingQuestions ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                {hasQuestionSet
                  ? 'Regenerate questions'
                  : 'Generate operational questions'}
              </>
            )}
          </Button>
        </div>

        {lastAttemptFailed && (
          <div
            className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive flex items-start gap-2"
            role="status"
          >
            <AlertCircle
              className="w-3.5 h-3.5 mt-0.5 shrink-0"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold">
                Last attempt failed
                {lastQuestionSetAttempt?.at &&
                  ` — ${formatApprovedAt(lastQuestionSetAttempt.at)}`}
              </p>
              <p className="text-destructive/80">
                {lastQuestionSetAttempt?.status === 'ai_error'
                  ? 'AI generation failed.'
                  : 'AI output failed validation.'}
                {lastQuestionSetAttempt?.error
                  ? ` Detail: ${lastQuestionSetAttempt.error}`
                  : ''}{' '}
                Click {hasQuestionSet ? '"Regenerate questions"' : '"Generate operational questions"'}{' '}
                to try again.
              </p>
            </div>
          </div>
        )}

        {hasQuestionSet && (
          <QuestionSetAccordion
            questionSet={questionSet as unknown as { blocks: Array<unknown> }}
          />
        )}
      </section>

      {/* Transcript input + Extract */}
      <EditorialGuidelineTranscriptInput
        initialTranscript={transcriptDraft}
        workspaceId={workspaceId}
        guidelineId={version.editorial_guideline_id}
        version={version.version}
        onPatchVersion={newVersion =>
          setVersion(prev => (prev ? { ...prev, version: newVersion } : prev))
        }
        onError={handleEditorError}
        onExtract={handleExtract}
        isExtracting={isExtracting}
        disabled={isAnyOpRunning && !isExtracting}
      />

      {/* Approve button (when not yet approved or for re-approval) */}
      <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
        {!version.is_approved && (
          <Badge
            variant="secondary"
            className="border-amber-200 bg-amber-50 text-amber-700 text-[10px] uppercase tracking-wide"
          >
            Draft
          </Badge>
        )}
        <Button
          type="button"
          onClick={() => setApproveOpen(true)}
          disabled={isAnyOpRunning}
          className="gap-2"
        >
          {isApproving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Approving…
            </>
          ) : (
            <>
              <CheckCircle className="w-4 h-4" />
              {version.is_approved ? 'Re-approve current edits' : 'Approve'}
            </>
          )}
        </Button>
      </div>

      {/* Version history — uses the shared component pointed at the
          editorial-guideline endpoint via the lensType `master` slot? No —
          LensVersionHistoryList is lens-specific. Render a tailored inline
          history accordion instead, keyed to our in-memory rows. */}
      <EditorialGuidelineHistoryList
        history={history}
        onRollbackClick={(id, n) => setRollbackTarget({ id, versionNumber: n })}
      />

      {/* Dialogs */}
      <EditorialGuidelineMergeDialog
        open={mergeDialogOverrides !== null}
        onClose={() => setMergeDialogOverrides(null)}
        overrides={mergeDialogOverrides ?? []}
        currentPayload={payload}
        onApply={handleMergeApply}
      />

      <EditorialGuidelineApproveDialog
        open={approveOpen}
        onClose={() => setApproveOpen(false)}
        approverName={currentUserDisplayName}
        currentVersionNumber={version.version_number}
        expectedVersion={version.version}
        versionId={version.id}
        onApprove={handleApprove}
      />

      {rollbackTarget && (
        <EditorialGuidelineRollbackDialog
          open
          onClose={() => setRollbackTarget(null)}
          currentVersionNumber={version.version_number}
          sourceVersionNumber={rollbackTarget.versionNumber}
          sourceVersionId={rollbackTarget.id}
          onRollback={handleRollback}
        />
      )}
    </div>
  )
}

// ────────────────────────────────────────────────────────────
// QuestionSetAccordion — inline panel showing the 6 blocks
// ────────────────────────────────────────────────────────────

interface QuestionBlock {
  block_id?: string
  block_title?: string
  probes?: Array<{ question?: string; rationale?: string }>
}

function QuestionSetAccordion({
  questionSet,
}: {
  questionSet: { blocks: Array<unknown> }
}) {
  const blocks = (questionSet.blocks ?? []) as QuestionBlock[]
  if (blocks.length === 0) return null

  return (
    <Accordion type="multiple" className="border rounded-lg bg-background">
      {blocks.map((block, idx) => (
        <AccordionItem
          key={block.block_id ?? `block-${idx}`}
          value={block.block_id ?? `block-${idx}`}
          className="border-b last:border-b-0"
        >
          <AccordionTrigger className="px-4 text-sm">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground">
                Block {block.block_id ?? idx + 1}: {block.block_title ?? 'Untitled'}
              </span>
              <span className="text-xs text-muted-foreground font-sans font-normal">
                ({(block.probes ?? []).length} probes)
              </span>
            </div>
          </AccordionTrigger>
          <AccordionContent className="px-4 pb-3">
            <ul className="space-y-2 list-disc pl-5">
              {(block.probes ?? []).map((probe, pIdx) => (
                <li
                  key={`${block.block_id ?? idx}-${pIdx}`}
                  className="text-sm text-foreground"
                >
                  {probe.question ?? ''}
                  {probe.rationale && (
                    <span className="block text-xs text-muted-foreground italic mt-0.5">
                      Why: {probe.rationale}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}

// ────────────────────────────────────────────────────────────
// EditorialGuidelineHistoryList — small inline version-history accordion
// ────────────────────────────────────────────────────────────

function EditorialGuidelineHistoryList({
  history,
  onRollbackClick,
}: {
  history: EditorialGuidelineVersion[]
  onRollbackClick: (sourceVersionId: string, sourceVersionNumber: number) => void
}) {
  if (history.length === 0) {
    return null
  }

  return (
    <div className="mt-2 border-t border-border pt-4">
      <h4 className="text-sm font-display font-semibold text-foreground mb-3">
        Version history
        <span className="ml-2 text-xs text-muted-foreground font-sans font-normal">
          ({history.length})
        </span>
      </h4>
      <Accordion type="multiple" className="border rounded-lg bg-card">
        {history.map(v => (
          <AccordionItem
            key={v.id}
            value={v.id}
            className="border-b last:border-b-0"
          >
            <AccordionTrigger className="px-4 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground">
                  Version {v.version_number}
                </span>
                {v.is_current && (
                  <span className="text-[10px] uppercase tracking-wide bg-emerald-500/10 text-emerald-700 px-1.5 py-0.5 rounded">
                    Current
                  </span>
                )}
                {v.is_approved && (
                  <span className="text-[10px] uppercase tracking-wide bg-primary/10 text-primary px-1.5 py-0.5 rounded">
                    Approved
                  </span>
                )}
                <span className="text-muted-foreground font-sans font-normal">
                  · {formatApprovedAt(v.created_at) || v.created_at}
                </span>
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-4 pb-3 space-y-2">
              {v.rendered_markdown ? (
                <pre className="text-xs whitespace-pre-wrap bg-muted/40 rounded p-3 max-h-64 overflow-auto">
                  {v.rendered_markdown}
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground italic">
                  No rendered markdown — only generated on approval.
                </p>
              )}
              {!v.is_current && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onRollbackClick(v.id, v.version_number)}
                  className="gap-1"
                >
                  <AlertCircle className="w-3 h-3" />
                  Roll back to this version
                </Button>
              )}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </div>
  )
}

