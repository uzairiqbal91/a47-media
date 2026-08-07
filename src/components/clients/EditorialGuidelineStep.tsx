'use client'

import { useState } from 'react'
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
import { EditorialGuidelineEditor } from './EditorialGuidelineEditor'
import { EditorialGuidelineStaleInputBadge } from './EditorialGuidelineStaleInputBadge'
import { EditorialGuidelineProgressIndicator } from './EditorialGuidelineProgressIndicator'
import { EditorialGuidelineTranscriptInput } from './EditorialGuidelineTranscriptInput'
import { EditorialGuidelineMergeDialog } from './EditorialGuidelineMergeDialog'
import { EditorialGuidelineApproveDialog } from './EditorialGuidelineApproveDialog'
import { summarizeGuidelineMarkers } from '@/lib/clients/editorial-guideline-markers'
import { EditorialGuidelineRollbackDialog } from './EditorialGuidelineRollbackDialog'
import type { EditorialGuidelineVersion } from '@/types/database'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'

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
 *
 * M5 (B6 review): the orchestration surface (isXxx flags, 9 mutation
 * handlers, refetch helper) lives in
 * `useEditorialGuidelineActions` (`src/lib/clients/use-editorial-guideline-actions.ts`).
 * This file is render-focused and delegates state + side effects to the
 * hook.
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
  const { state, actions } = useEditorialGuidelineActions({
    workspaceId,
    initialCurrentVersion: currentGuidelineVersion,
    initialVersions: guidelineVersions,
  })

  const {
    version,
    history,
    isGenerating,
    isGeneratingQuestions,
    isExtracting,
    isRegenerating,
    isApproving,
    isRollingBack,
    isGenerateRunning,
    isAnyOpRunning,
    mergeDialogOverrides,
    approveOpen,
    rollbackTarget,
  } = state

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
            Generate and promote the Master Lens before generating the per-client editorial
            guideline. Promoting it also takes the workspace live.
          </p>
        </div>
      </div>
    )
  }

  // ─── No current version — Generate draft CTA ───
  if (!version) {
    return (
      <div className="p-6 space-y-5">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Generate the editorial guideline
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Seeds every section from the Definitive Master Lens, writing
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
            onClick={actions.handleGenerate}
            disabled={isGenerateRunning}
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
    Array.isArray((questionSet as { blocks?: unknown }).blocks)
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
          onClick={() => actions.setApproveOpen(true)}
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
        disabled={isGenerateRunning}
        onRegenerate={actions.handleRegenerate}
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
        onPatch={actions.handleEditorPatch}
        onError={actions.handleEditorError}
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
            onClick={actions.handleGenerateQuestions}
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
          actions.setVersion(prev =>
            prev ? { ...prev, version: newVersion } : prev,
          )
        }
        onError={actions.handleEditorError}
        onExtract={actions.handleExtract}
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
          onClick={() => actions.setApproveOpen(true)}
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

      {/*
        Inline editorial guideline version history (M2 / B6 review).
        Intentionally NOT consolidated with `LensVersionHistoryList`:
          - This list reuses the in-memory rows the parent already
            holds (no extra /editorial-guideline-versions GET on mount).
          - Guideline versions carry `is_approved` (+ rollback) where
            lens versions carry `is_definitive` (read-only by R25).
          - Guideline versions render raw `rendered_markdown` from the
            DB (only present on approved versions) while lens versions
            stream through `GuideRenderer`.
        When a third consumer emerges, extract a shared
        `VersionHistoryAccordion` primitive. Until then keep these
        flavors independent (drift documented).
      */}
      <EditorialGuidelineHistoryList
        history={history}
        onRollbackClick={(id, n) =>
          actions.setRollbackTarget({ id, versionNumber: n })
        }
      />

      {/* Dialogs */}
      <EditorialGuidelineMergeDialog
        open={mergeDialogOverrides !== null}
        onClose={() => actions.setMergeDialogOverrides(null)}
        overrides={mergeDialogOverrides ?? []}
        currentPayload={payload}
        onApply={actions.handleMergeApply}
      />

      <EditorialGuidelineApproveDialog
        open={approveOpen}
        onClose={() => actions.setApproveOpen(false)}
        approverName={currentUserDisplayName}
        currentVersionNumber={version.version_number}
        expectedVersion={version.version}
        versionId={version.id}
        markerSummary={summarizeGuidelineMarkers(payload)}
        onApprove={actions.handleApprove}
      />

      {rollbackTarget && (
        <EditorialGuidelineRollbackDialog
          open
          onClose={() => actions.setRollbackTarget(null)}
          currentVersionNumber={version.version_number}
          sourceVersionNumber={rollbackTarget.versionNumber}
          sourceVersionId={rollbackTarget.id}
          onRollback={actions.handleRollback}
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
// EditorialGuidelineHistoryList — inline version-history accordion
// ────────────────────────────────────────────────────────────
//
// DRIFT NOTE (M2 / B6 review). This sibling of `LensVersionHistoryList`
// is intentionally separate. See the comment block on the parent
// `<EditorialGuidelineHistoryList />` JSX above (and the one on
// `LensVersionHistoryList`) for the rationale. The pragmatic v1 decision
// is to keep these independent and extract a shared
// `VersionHistoryAccordion` only when a third consumer emerges.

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
