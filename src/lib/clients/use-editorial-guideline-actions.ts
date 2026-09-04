'use client'

import type { DroppedPatchKey } from '@/lib/clients/editorial-guideline-types'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  postEditorialGuidelineSave,
} from '@/components/clients/EditorialGuidelineEditor'
import type {
  EditorialGuidelineEditorError,
  EditorialGuidelineSaveResult,
} from '@/components/clients/EditorialGuidelineEditor'
import type { EditorialGuidelineApproveResult } from '@/components/clients/EditorialGuidelineApproveDialog'
import type { EditorialGuidelineRollbackResult } from '@/components/clients/EditorialGuidelineRollbackDialog'
import type { GuidelineVersionHistoryEntry } from '@/lib/clients/editorial-guideline-persistence'

/**
 * ENG-526 follow-up — what this hook can actually promise about a version row.
 *
 * Two sources feed the same state and NEITHER is a superset of the other. `initialCurrentVersion`
 * is a full `GuidelineVersionView` from the server, which carries `approved_by` and
 * `rendered_generation_markdown` but no `created_by_name`. `refetchEverything` then replaces it
 * with `GET /editorial-guideline-versions`, whose hand-projected `GuidelineVersionHistoryEntry`
 * carries `created_by_name` but neither of the other two.
 *
 * Declaring either type over both told TypeScript that fields were present on state they are
 * absent from for half its lifetime. That is the defect recorded in
 * `docs/solutions/logic-errors/editorial-guideline-version-history-select-strip-undefined-url-2026-05-12.md`
 * — whose own prevention rule this file was breaking, four lines from the bug it documents.
 *
 * So name the intersection instead. Every field below is guaranteed by BOTH producers and is read
 * by this hook or by `WorkspaceBrandGuideline`; adding one means checking both producers first.
 */
export interface GuidelineVersionView {
  id: string
  editorial_guideline_id: string
  version_number: number
  /** CAS optimistic-lock token, bumped on every in-place draft edit. */
  version: number
  /**
   * Deliberately `unknown`. The two producers disagree on its declared type — the server row says
   * `EditorialGuidelinePayload`, the projection says `Record<string, unknown>`, and an interface
   * without an index signature is not assignable to the latter. Neither this hook nor its consumer
   * can honestly claim one over the other, so both narrow explicitly at the point of use, which is
   * where the knowledge about which keys are being read actually lives.
   */
  json_payload: unknown
  is_current: boolean
  is_approved: boolean
  approved_by_name: string | null
  approved_at: string | null
  version_at_approval: number | null
}
import type {
  EditorialGuidelineEditSource,
  EditorialGuidelineSectionsPatch,
  FieldOverride,
} from '@/lib/clients/editorial-guideline-types'

/**
 * Step 5 (Editorial Guideline) action hook (M5 / B6 review).
 *
 * Extracts the orchestration surface of `EditorialGuidelineStep` — the
 * isXxx loading flags, 9 mutation handlers, dialog state, and the
 * `refetchEverything` helper — into a single hook so the component file
 * stays render-focused.
 *
 * Why a hook (not a context, not a store)?
 *   - Single consumer (the step component). A hook is the lightest
 *     abstraction that achieves separation.
 *   - All state is local to one rendered subtree — no cross-component
 *     sharing required.
 *   - Mirrors React's idiomatic "extract a custom hook" guidance for
 *     "component is doing too much."
 *
 * The hook returns `{ state, actions }` where:
 *   - `state` is everything the JSX reads (current version, version
 *     history, isXxx flags, dialog open states).
 *   - `actions` is everything the JSX wires to event handlers
 *     (handleGenerate, handleApprove, …) plus the explicit setters the
 *     JSX needs (open the approve dialog, set the rollback target, …).
 *
 * Tests for the step component remain compatible — the hook is private to
 * the step's call site and the step's exported component contract is
 * unchanged.
 */

interface UseEditorialGuidelineActionsParams {
  workspaceId: string
  initialCurrentVersion: GuidelineVersionView | null
  initialVersions: GuidelineVersionView[]
}

export interface EditorialGuidelineActionsState {
  version: GuidelineVersionView | null
  history: GuidelineVersionView[]
  isGenerating: boolean
  isGeneratingQuestions: boolean
  isExtracting: boolean
  isRegenerating: boolean
  isApproving: boolean
  isRollingBack: boolean
  /**
   * True while either Generate or Regenerate is in flight. Both POST the same
   * per-workspace-serialised endpoint, so both CTAs disable on this rather than
   * on their own flag — the individual flags still drive each one's own label.
   */
  isGenerateRunning: boolean
  isAnyOpRunning: boolean
  mergeDialogOverrides: FieldOverride[] | null
  approveOpen: boolean
  rollbackTarget: { id: string; versionNumber: number } | null
}

export interface EditorialGuidelineActions {
  // Mutation handlers
  handleGenerate: () => Promise<void>
  handleRegenerate: () => Promise<void>
  handleGenerateQuestions: () => Promise<void>
  handleExtract: (transcript: string) => Promise<void>
  handleMergeApply: (accepted: FieldOverride[]) => Promise<void>
  handleEditorPatch: (
    patch: EditorialGuidelineSectionsPatch,
    source: EditorialGuidelineEditSource,
  ) => Promise<EditorialGuidelineSaveResult>
  handleEditorError: (err: EditorialGuidelineEditorError) => void
  handleApprove: (input: {
    expectedVersion: number
    versionId: string
  }) => Promise<EditorialGuidelineApproveResult>
  handleRollback: (
    sourceVersionId: string,
  ) => Promise<EditorialGuidelineRollbackResult>
  // Setters the JSX needs directly (dialogs)
  setMergeDialogOverrides: (next: FieldOverride[] | null) => void
  setApproveOpen: (next: boolean) => void
  setRollbackTarget: (
    next: { id: string; versionNumber: number } | null,
  ) => void
  // Direct version mutation (used by transcript input + extractor flows)
  setVersion: (
    updater: (
      prev: GuidelineVersionView | null,
    ) => GuidelineVersionView | null,
  ) => void
  // Refetch helper for callers that mutate outside the hook surface
  refetchEverything: () => Promise<void>
}

/**
 * Identity of a served guideline version: the row, plus its CAS token so an in-place draft edit
 * counts as a change too. `null` when there is no version yet — itself a state worth transitioning
 * out of, once the first generation lands.
 */
function versionIdentity(v: GuidelineVersionView | null): string | null {
  return v ? `${v.id}:${v.version}` : null
}

/**
 * How far along a served version is.
 *
 * Server-side both counters only ever go UP: `version_number` on generation / extraction-merge /
 * rollback (a rollback publishes a NEW, higher-numbered row rather than resurrecting an old one),
 * and `version` on each in-place draft edit. So a prop arriving with a LOWER rank than the one
 * already applied is a late payload from a superseded refresh, never a real transition — and
 * applying it would roll the operator's panel backwards to content the server has moved past.
 * `router.refresh()` is fired without awaiting anywhere this hook is used, so two can be in flight.
 */
function versionRank(v: GuidelineVersionView | null): number {
  return v ? v.version_number * 1_000_000 + v.version : -1
}

/**
 * Identity of the served history list, tracked separately from the current version so the sibling
 * list can follow the server on its own. Gating `history` behind a CURRENT-version change would
 * leave the list stale whenever the set moves while the current row does not.
 */
function historyIdentity(vs: GuidelineVersionView[]): string {
  return vs.map(v => `${v.id}:${v.version}`).join(',')
}

export function useEditorialGuidelineActions({
  workspaceId,
  initialCurrentVersion,
  initialVersions,
}: UseEditorialGuidelineActionsParams): {
  state: EditorialGuidelineActionsState
  actions: EditorialGuidelineActions
} {
  const router = useRouter()

  // ─── State ───
  const [version, setVersion] = useState<GuidelineVersionView | null>(
    initialCurrentVersion,
  )
  const [history, setHistory] =
    useState<GuidelineVersionView[]>(initialVersions)

  /**
   * Follow the server when the SERVER changes — R36.
   *
   * These two are seeded once. That was survivable while every host unmounted the guideline sooner
   * or later: `WizardAccordion` unmounts a step that is not active (`PipelineStepper` passes no
   * `keepAliveStepIds`), so switching steps and back re-seeded this hook from fresh props. R36
   * mounts the guideline permanently in `OnboardingFlow`, which removed that self-heal — a
   * `router.refresh()` from deep research (whose whole purpose is to enrich §17 competitors and flag the
   * guideline for re-approval) would then never reach the panel for the rest of the session.
   *
   * The guard is deliberately on the PROP's identity, not on prop-vs-local difference. Local state
   * legitimately LEADS the props: an operation here sets `version` from its own response while
   * `initialCurrentVersion` still names the old one until the refetch lands. Syncing on "they
   * differ" would clobber that fresher local value with a stale server one. Syncing on "the prop
   * moved" cannot: an unchanged prop is not evidence of anything.
   */
  const seededVersionRef = useRef({
    key: versionIdentity(initialCurrentVersion),
    rank: versionRank(initialCurrentVersion),
  })
  const seededHistoryRef = useRef(historyIdentity(initialVersions))
  useEffect(() => {
    const key = versionIdentity(initialCurrentVersion)
    const rank = versionRank(initialCurrentVersion)
    // Move forward only. A different identity at a LOWER rank is a superseded refresh landing late,
    // and taking it would roll the panel back past content the server already replaced.
    if (key !== seededVersionRef.current.key && rank > seededVersionRef.current.rank) {
      seededVersionRef.current = { key, rank }
      setVersion(initialCurrentVersion)
    }
    // The list follows the server independently of the current row: a version can be added or
    // archived while the current one stands still, and vice versa.
    const historyKey = historyIdentity(initialVersions)
    if (historyKey !== seededHistoryRef.current) {
      seededHistoryRef.current = historyKey
      setHistory(initialVersions)
    }
  }, [initialCurrentVersion, initialVersions])

  const [isGenerating, setIsGenerating] = useState(false)
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false)
  const [isExtracting, setIsExtracting] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)

  // Generate and Regenerate POST the same endpoint, which serialises per
  // workspace and 409s the loser. A ref — not the isGenerating/isRegenerating
  // state — is what makes this a guard: setState is async, so two calls in one
  // tick would both read `false` and both fire. The two overlap for real in one
  // window: handleGenerate awaits refetchEverything (which sets `version`, and
  // so mounts the Regenerate badge) before its finally clears isGenerating.
  const generateInFlightRef = useRef(false)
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
        // The route returns `getGuidelineVersionHistory`'s projection, not a full row. Declare it
        // as what it is; `GuidelineVersionView` is the subset both producers guarantee.
        const body = (await res.json()) as {
          versions: GuidelineVersionHistoryEntry[]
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
    if (generateInFlightRef.current) return
    generateInFlightRef.current = true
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
        if (res.status === 409 || body.error === 'generate_in_progress') {
          // A generate is already running for this client (~90s). This is the common cause of a
          // scary-looking 409: the operator clicked again (or refreshed + re-clicked) while the
          // first run was still in flight. It is NOT a failure — the first run will land.
          toast.info('Already generating this guideline (~90s). Hang tight — it will appear here when it lands.')
          return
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
      generateInFlightRef.current = false
      setIsGenerating(false)
    }
  }, [workspaceId, refetchEverything])

  const handleRegenerate = useCallback(async () => {
    if (generateInFlightRef.current) return
    generateInFlightRef.current = true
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
        if (res.status === 409 || body.error === 'generate_in_progress') {
          toast.info('Already regenerating this guideline (~90s). Hang tight — it will refresh here when it lands.')
          return
        }
        toast.error(body.error ?? `Regeneration failed (${res.status})`)
        return
      }
      await refetchEverything()
      toast.success('Editorial guideline regenerated from current inputs')
    } catch (err) {
      toast.error((err as Error).message || 'Regeneration failed')
    } finally {
      generateInFlightRef.current = false
      setIsRegenerating(false)
    }
  }, [workspaceId, refetchEverything])

  const handleGenerateQuestions = useCallback(async () => {
    if (!version) return
    // If a question set already exists AND there's been at least one
    // extractor run, surface the brainstorm-spec'd confirm copy. Native
    // confirm() is acceptable for v1 — the brainstorm F2 note didn't
    // require a custom dialog.
    // Narrowed here rather than on the state type: these are the only two keys this hook reads,
    // and the two producers declare the payload differently (see `GuidelineVersionView`).
    const payload = (version.json_payload ?? {}) as Record<string, unknown>
    const hasExistingQuestionSet =
      payload.question_set !== null && payload.question_set !== undefined
    const hasExtracted = payload.last_extraction_at !== null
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
        // ENG-404 U9 (KTD7): the payload would not render, so NOTHING was written. Reported as a
        // failure rather than folded into the success toast — this seam already exists because it
        // once discarded droppedKeys and toasted unconditional success, and reporting a rejected
        // save as "applied" would be the same silent-discard in a new place.
        if ('renderFailed' in result) {
          toast.error(result.renderFailed.detail)
          return
        }
        // U16 (R47): this path used to discard droppedKeys and toast unconditional success — the
        // exact silent-discard the loud saver retires, one seam over from the editor. Surface the
        // alarming classes here too; a read_only echo is not data loss and stays quiet.
        const dropped = (result.droppedKeys ?? []).filter((d: DroppedPatchKey) => d.reason !== 'read_only')
        if (dropped.length > 0) {
          toast.warning(
            `Applied ${accepted.length - dropped.length} of ${accepted.length} extractor change${accepted.length === 1 ? '' : 's'} — could not save: ${dropped.map((d: DroppedPatchKey) => d.key).join(', ')}`,
          )
        } else {
          toast.success(
            `Applied ${accepted.length} extractor change${accepted.length === 1 ? '' : 's'}`,
          )
        }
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
      source: EditorialGuidelineEditSource,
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
      // ENG-404 U9 — a rejected save has no version to adopt. Returned to the editor, which owns
      // the persistent banner and the pending-patch re-arm.
      if ('renderFailed' in result) return result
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
    (err: EditorialGuidelineEditorError) => {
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
          status: 'ok' | 'already_approved' | 'generation_view_backfilled'
        }
        if (body.status === 'already_approved') {
          await refetchEverything()
          return { status: 'already_approved' }
        }
        if (body.status === 'generation_view_backfilled') {
          // Repair arm: an approval just gained — or refreshed — its generation view. The
          // dialog toasts this honestly rather than closing silently as a plain no-op.
          await refetchEverything()
          return { status: 'generation_view_backfilled' }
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
    async (
      sourceVersionId: string,
    ): Promise<EditorialGuidelineRollbackResult> => {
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

  const isGenerateRunning = isGenerating || isRegenerating

  const isAnyOpRunning =
    isGenerateRunning ||
    isGeneratingQuestions ||
    isExtracting ||
    isApproving ||
    isRollingBack

  return {
    state: {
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
    },
    actions: {
      handleGenerate,
      handleRegenerate,
      handleGenerateQuestions,
      handleExtract,
      handleMergeApply,
      handleEditorPatch,
      handleEditorError,
      handleApprove,
      handleRollback,
      setMergeDialogOverrides,
      setApproveOpen,
      setRollbackTarget,
      setVersion,
      refetchEverything,
    },
  }
}
