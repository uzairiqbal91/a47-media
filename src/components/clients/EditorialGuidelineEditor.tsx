'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EditorialGuidelineFieldControl } from './EditorialGuidelineFieldControl'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { resolveFieldMarker } from '@/lib/clients/editorial-guideline-markers'
import type {
  DroppedPatchKey,
  EditorialGuidelineEditSource,
  EditorialGuidelineFieldValueWithMarker,
  EditorialGuidelinePayload,
  EditorialGuidelineSectionsPatch,
  EditorialGuidelineSectionValue,
} from '@/lib/clients/editorial-guideline-types'

// Re-exports retained for source-compatibility with consumers that
// previously imported these types alongside the component (M6).
export type {
  EditorialGuidelineEditSource,
  EditorialGuidelineSectionsPatch,
} from '@/lib/clients/editorial-guideline-types'
import { cn } from '@/lib/utils'

/**
 * Schema-driven editorial guideline editor (U6).
 *
 * Iterates `EDITORIAL_GUIDELINE_SECTION_SPEC` from U2 and renders one
 * Accordion item per section. Inside each section, one
 * `EditorialGuidelineFieldControl` per declared field. Adding or removing
 * fields requires zero code change here — only in the spec module.
 *
 * Persistence model:
 *   1. Every user edit updates the local copy of `payload` immediately.
 *   2. The same edit is merged into a `pendingPatch` ref (per-section,
 *      per-field shape mirroring the server-side patch format).
 *   3. A single 1000ms debounce schedules one POST to `.../save` carrying
 *      ALL touched fields in one patch — coarse-grained to avoid version
 *      churn.
 *   4. On 200 success: bump local version, replace payload with the
 *      server-returned shape, clear the pending patch.
 *   5. On 409 / 400 / network: surface via `onError` so the parent can
 *      toast / reload (R16 pattern, mirrored from `MasterLensEditor`).
 *
 * Debounce hazard guard (per `docs/solutions/ui-bugs/settings-command-
 * center-cosmetic-ui-without-persistence.md`): the saver is read from a
 * ref at fire time so we never close over a stale callback; the timer is
 * a single `setTimeout`, not a `useEffect`-watching-array, so reference
 * equality on the parent payload doesn't fight us.
 *
 * ─── Why this editor does NOT use `useDebouncedSave` (M4) ─────────────
 * `src/lib/clients/use-debounced-save.ts` is the canonical debounce hook
 * for single-value saves (one input → one PATCH, 1500ms debounce). This
 * editor's contract is different and the hook does not fit:
 *
 *   1. Batched per-field accumulation. A single debounce window may
 *      coalesce edits across MULTIPLE fields in MULTIPLE sections into
 *      ONE patch — the saver's optimistic-version model strongly prefers
 *      one POST per debounce instead of N parallel POSTs racing for
 *      `expected_version`.
 *   2. Patch shape is keyed by `{sectionId: {fields: {fieldKey: {value}}}}`,
 *      not a flat scalar. The hook would treat this as a single opaque
 *      "value" and re-fire every keystroke instead of merging.
 *   3. Debounce window is 1000ms here vs the hook's 1500ms. The hook
 *      doesn't accept a per-call window.
 *   4. The success path also has to replace `localPayload` with the
 *      server-canonical response (post-validation + marker transition),
 *      which the hook does not expose.
 *
 * Future contributors: do NOT "simplify" this by switching to
 * `useDebouncedSave`. The hand-rolled ref-based debounce + accumulator
 * here is intentional, exercised by `__tests__/components/clients/
 * EditorialGuidelineEditor.test.tsx`, and pinned by the U6 plan in
 * `docs/plans/2026-05-11-004-feat-editorial-guideline-pipeline-plan.md`.
 *
 * `readOnly` disables every control (used by "view past version" mode).
 */

// `EditorialGuidelineEditSource` and `EditorialGuidelineSectionsPatch`
// are declared next to `EditorialGuidelinePayload` in
// `src/lib/clients/editorial-guideline-types.ts` (M6) and re-exported
// above so importers that previously pulled them from this module keep
// working.

export type EditorialGuidelineSaveResult =
  | {
      stale?: false
      version: number
      payload: EditorialGuidelinePayload
      /**
       * U16 (ENG-258 · R47): patch entries the server discarded, tagged with WHY (`unknown`,
       * `misplaced`, `malformed`, `read_only`). The save still succeeded for everything it
       * recognized; the editor alarms on the non-`read_only` classes so a dropped edit is never
       * silent — while a recognized read-only echo never reads as data loss.
       */
      droppedKeys?: DroppedPatchKey[]
    }
  | { stale: true; currentVersion: number }
  /**
   * ENG-404 U9 (KTD7) — the save was REJECTED: the guideline would not render, so the server wrote
   * NOTHING. Its own arm rather than a thrown error, because the editor must react specifically —
   * re-arm the pending patch AND raise a persistent banner. A generic throw would surface as a
   * transient network-style message and the operator could easily conclude their text landed.
   */
  | { stale?: false; renderFailed: { fieldKey: string; detail: string } }

export type EditorialGuidelineEditorError =
  | { type: 'stale'; message?: string; fieldKey?: string }
  | { type: 'needs_tech_immutable'; message?: string; fieldKey?: string }
  | { type: 'network'; message?: string; fieldKey?: string }

/**
 * Re-arm a saved-snapshot patch back into `pendingPatchRef` after a failed
 * save (stale, network error) so the user's typing isn't lost (adv-02).
 *
 * Newer keystrokes that arrived during the in-flight await sit in the ref
 * and must win on per-field collision — so we merge the snapshot UNDER the
 * current ref state. The merge is per-section + per-field: if the user
 * re-typed the same field during the await, the newer value wins; any
 * fields they didn't touch fall back to the snapshot.
 *
 * Module-level (not closed over component state) so React Strict Mode
 * double-mounts and ref-identity quirks don't change behavior.
 */
function rearmPendingPatch(
  pendingPatchRef: { current: EditorialGuidelineSectionsPatch },
  snapshot: EditorialGuidelineSectionsPatch,
) {
  const current = pendingPatchRef.current
  const remerged: EditorialGuidelineSectionsPatch = {}
  // Start from the snapshot — every section the snapshot covers carries
  // forward unless current overrides on a per-field basis.
  for (const [sectionId, sectionPatch] of Object.entries(snapshot)) {
    remerged[sectionId] = { fields: { ...sectionPatch.fields } }
  }
  // Layer current on top: newer keystrokes win on per-field collision.
  for (const [sectionId, sectionPatch] of Object.entries(current)) {
    const target = remerged[sectionId]
    if (!target) {
      remerged[sectionId] = { fields: { ...sectionPatch.fields } }
    } else {
      target.fields = { ...target.fields, ...sectionPatch.fields }
    }
  }
  pendingPatchRef.current = remerged
}

export interface EditorialGuidelineEditorProps {
  workspaceId: string
  guidelineId: string
  payload: EditorialGuidelinePayload
  version: number
  onPatch: (
    patch: EditorialGuidelineSectionsPatch,
    source: EditorialGuidelineEditSource
  ) => Promise<EditorialGuidelineSaveResult>
  onError: (err: EditorialGuidelineEditorError) => void
  readOnly?: boolean
  /** Debounce window in ms. Default 1000. Override for tests. */
  debounceMs?: number
}

export function EditorialGuidelineEditor({
  workspaceId,
  guidelineId: _guidelineId,
  payload,
  version,
  onPatch,
  onError,
  readOnly = false,
  debounceMs = 1000,
}: EditorialGuidelineEditorProps) {
  // ─── Local state ───
  // We hold the editor's authoritative view of the payload so typing
  // doesn't round-trip through the parent on every keystroke. Re-sync to
  // the prop when the server-bumped version arrives (parent re-fetch).
  const [localPayload, setLocalPayload] =
    useState<EditorialGuidelinePayload>(payload)
  const [localVersion, setLocalVersion] = useState<number>(version)
  // U16 (R47): entries the LAST successful save reported as dropped. The banner alarms only on
  // the non-read_only classes ("could not be saved"); a later save with none of those clears it.
  // Failed saves (stale/network) leave it untouched — they dropped nothing, they saved nothing.
  const [droppedKeys, setDroppedKeys] = useState<DroppedPatchKey[]>([])
  // ENG-404 U9 (KTD7): the last save was REJECTED because the guideline would not render, and
  // nothing was written. Persists until a save succeeds — the operator's text exists only in this
  // browser until then, so a banner that cleared itself would be worse than none.
  const [renderFailure, setRenderFailure] = useState<{ fieldKey: string; detail: string } | null>(
    null,
  )

  // Patch accumulator + debounce machinery. Refs (not state) so we never
  // close over a stale callback during the debounced fire.
  //
  // C-012: the accumulator is typed as `EditorialGuidelineSectionsPatch`
  // (the canonical wire-shape from `editorial-guideline-types`, post-M6/B6)
  // so inserts here can't drift from what the saver expects. Future
  // contributors: do NOT widen this to `Record<string, unknown>` "for
  // flexibility" — that would let a typo in the per-field shape compile
  // and silently get rejected by the saver as an unknown key (C-010).
  const pendingPatchRef = useRef<EditorialGuidelineSectionsPatch>({})
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onPatchRef = useRef(onPatch)
  const onErrorRef = useRef(onError)
  const localVersionRef = useRef(localVersion)

  // Keep refs aligned with the latest callbacks / version on every render.
  onPatchRef.current = onPatch
  onErrorRef.current = onError
  localVersionRef.current = localVersion

  // Re-sync from props when the server-bumped version arrives. The
  // version comparison avoids clobbering local-only typing if the parent
  // re-renders without a new server fetch.
  useEffect(() => {
    if (version > localVersionRef.current) {
      setLocalPayload(payload)
      setLocalVersion(version)
      pendingPatchRef.current = {}
      // U16 review finding 9: a server re-fetch replaces the payload wholesale, so a banner left
      // standing would describe drops from a save cycle that no longer exists. Reset it with the
      // rest of the save-cycle state.
      setDroppedKeys([])
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
    // The `payload` reference may change without a version bump (parent
    // re-render). In that case, leave local state untouched — the user
    // may be mid-edit.
  }, [version, payload])

  // Flush-on-unmount (rel-006 / B4). If the user navigates while a
  // debounce window is open and a non-empty pendingPatchRef is sitting in
  // memory, fire the save one final time before we tear down. We can't
  // await inside a synchronous cleanup, so `void onPatchRef.current(...)`
  // fire-and-forgets; the browser keeps the in-flight fetch alive briefly
  // (best-effort — see use-debounced-save.ts JSDoc for the same trade-off
  // discussion).
  useEffect(() => {
    return () => {
      // Clear the timer first so the debounced fire doesn't double-send.
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const patch = pendingPatchRef.current
      if (!patch || Object.keys(patch).length === 0) return
      // Snapshot + drain so any later (extremely unlikely post-unmount)
      // mutation cannot retain the same reference.
      const snapshot: EditorialGuidelineSectionsPatch = {}
      for (const [sectionId, sectionPatch] of Object.entries(patch)) {
        snapshot[sectionId] = { fields: { ...sectionPatch.fields } }
      }
      pendingPatchRef.current = {}
      // Fire-and-forget — errors swallowed; the next mount will re-fetch
      // and surface any persisted-or-not divergence.
      try {
        void onPatchRef.current(snapshot, 'am_inline')
      } catch {
        // Defensive: a sync throw here would crash React's unmount path.
      }
    }
  }, [])

  // ─── Save flow ───
  const flushSave = useCallback(async () => {
    const patch = pendingPatchRef.current
    if (!patch || Object.keys(patch).length === 0) return
    // Drain the pending patch BEFORE the await so further keystrokes in
    // flight only re-arm a fresh debounce window. We retain a snapshot
    // for the in-flight call.
    const snapshot: EditorialGuidelineSectionsPatch = {}
    for (const [sectionId, sectionPatch] of Object.entries(patch)) {
      snapshot[sectionId] = { fields: { ...sectionPatch.fields } }
    }
    pendingPatchRef.current = {}

    try {
      const res = await onPatchRef.current(snapshot, 'am_inline')
      if ('stale' in res && res.stale) {
        // adv-02: re-arm the snapshot so the user's typing isn't lost when
        // they resolve the conflict. Newer keystrokes that arrived during
        // the await sit in pendingPatchRef and must win on per-field
        // collision — merge snapshot UNDER current so any field the user
        // re-typed since the save started is preserved as the newer value.
        rearmPendingPatch(pendingPatchRef, snapshot)
        onErrorRef.current({ type: 'stale' })
        return
      }
      if ('renderFailed' in res) {
        // ENG-404 U9 — NOTHING was written. Re-arm the pending patch so the operator's keystrokes
        // are not lost from the accumulator, exactly as the stale and network paths do: the save
        // failed, so the text is still theirs to retry.
        rearmPendingPatch(pendingPatchRef, snapshot)
        setRenderFailure(res.renderFailed)
        return
      }
      // Success path: the server returns the canonical (validated +
      // marker-transitioned) payload + new version. Adopt it wholesale.
      setRenderFailure(null)
      setLocalPayload(res.payload)
      setLocalVersion(res.version)
      // U16 (R47): surface any keys the server discarded; clear the warning
      // once a save comes back fully recognized.
      setDroppedKeys(res.droppedKeys ?? [])
    } catch (err) {
      // adv-02: network failures also lose the snapshot if we don't re-arm.
      // Same merge semantics — newer keystrokes win on collision.
      rearmPendingPatch(pendingPatchRef, snapshot)
      const message =
        err instanceof Error ? err.message : 'Failed to save edits'
      onErrorRef.current({ type: 'network', message })
    }
  }, [])

  const scheduleSave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void flushSave()
    }, debounceMs)
  }, [flushSave, debounceMs])

  // ─── Field-edit handler ───
  // Mutates local payload + accumulates into pendingPatchRef + schedules
  // the debounced save.
  //
  // Patch shape (canonical, matches U3 saver's Partial<EditorialGuidelinePayload>):
  //   pendingPatchRef.current = {
  //     <sectionId>: {
  //       fields: {
  //         <field.key full dot-notation>: { value: <newValue> }
  //       }
  //     }
  //   }
  // The saver applies the marker transition; we don't send a marker on the patch.
  const handleFieldChange = useCallback(
    (sectionId: string, fieldKey: string, newValue: unknown) => {
      setLocalPayload(prev => {
        const prevSection: EditorialGuidelineSectionValue =
          prev.sections[sectionId] ?? { fields: {} }
        const prevField: EditorialGuidelineFieldValueWithMarker = prevSection
          .fields[fieldKey] ?? { value: undefined, marker: 'INFERRED' }
        const nextSection: EditorialGuidelineSectionValue = {
          ...prevSection,
          fields: {
            ...prevSection.fields,
            [fieldKey]: { ...prevField, value: newValue },
          },
        }
        return {
          ...prev,
          sections: { ...prev.sections, [sectionId]: nextSection },
        }
      })

      const sectionPatch = pendingPatchRef.current[sectionId] ?? { fields: {} }
      sectionPatch.fields = {
        ...(sectionPatch.fields ?? {}),
        [fieldKey]: { value: newValue },
      }
      pendingPatchRef.current[sectionId] = sectionPatch

      scheduleSave()
    },
    [scheduleSave]
  )

  // ─── Per-section NEEDS_INTERVIEW counts ───
  const needsInterviewCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
      const sectionValue = localPayload.sections[section.id]
      let count = 0
      for (const field of section.fields) {
        const marker = resolveFieldMarker(field, sectionValue)
        if (marker === 'NEEDS_INTERVIEW') count += 1
      }
      counts[section.id] = count
    }
    return counts
  }, [localPayload])

  // U16 (R47) review finding 10: a recognized read-only echo (`schema_version`) is not data
  // loss — presenting it as "not recognized" would be a false alarm. Only the classes where an
  // edit genuinely failed to persist reach the banner.
  const alarmingDrops = droppedKeys.filter(d => d.reason !== 'read_only')

  return (
    <div className="space-y-3">
      {alarmingDrops.length > 0 && (
        // U16 (R47): the save succeeded for everything the server recognized, but these keys were
        // discarded — the old behavior was a silent 200. Named explicitly so the operator can see
        // WHICH edits never persisted rather than discovering it at the next reload.
        <div
          role="alert"
          className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700"
        >
          <span className="font-semibold">
            {alarmingDrops.length === 1 ? 'One edit' : 'Some edits'} could not be saved.
          </span>{' '}
          The server discarded{' '}
          {alarmingDrops.length === 1 ? 'this field' : 'these fields'}:{' '}
          <span className="font-mono">{alarmingDrops.map(d => d.key).join(', ')}</span>
        </div>
      )}
      {renderFailure && (
        // ENG-404 U9 (KTD7) — PERSISTENT, and in the destructive palette rather than the amber one
        // used above for partially-dropped keys. Those two failures are not the same: a dropped key
        // means most of the save landed, this means NONE of it did. It stays on screen until the
        // next successful save, because the operator's text is still only in their browser.
        <div
          role="alert"
          className="rounded-md border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          <span className="font-semibold">Nothing was saved.</span>{' '}
          {renderFailure.detail}
        </div>
      )}

      {/*
        ENG-404 U9 · KD20 — the TEMPORARY liveness banner.
        Edits now reach the writer immediately, and for the window before the writer-inputs panel
        ships beside this editor there is nothing else on screen saying so. Without it, liveness is
        the mirror image of the bug it fixes: edits going live with nobody able to see that they
        have. U7's panel supersedes this; delete it then.
      */}
      <div className="rounded-md border border-border bg-muted/30 px-4 py-2.5">
        <p className="font-sans text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Saved changes are live.</span>{' '}
          What you save here is what the writer reads on the next piece — approving is a record that
          someone signed it off, not a switch that turns it on.
        </p>
      </div>

      <Accordion type="multiple" className="border rounded-lg bg-card">
      {EDITORIAL_GUIDELINE_SECTION_SPEC.map(section => {
        const sectionValue = localPayload.sections[section.id]
        const needsInterviewCount = needsInterviewCounts[section.id] ?? 0
        return (
          <AccordionItem
            key={section.id}
            value={section.id}
            className="border-b last:border-b-0"
          >
            <AccordionTrigger className="px-4">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold text-foreground">
                  {section.number}. {section.title}
                </span>
                {needsInterviewCount > 0 && (
                  <Badge
                    variant="secondary"
                    className={cn(
                      'border-amber-200 bg-amber-50 text-amber-700',
                      'text-[10px] uppercase tracking-wide'
                    )}
                  >
                    {needsInterviewCount} needs interview
                  </Badge>
                )}
              </div>
            </AccordionTrigger>
            <AccordionContent className="px-4">
              <div className="space-y-5 py-2">
                {section.id === 'section_20' && !readOnly ? (
                  <CompanyFactsResearchAction workspaceId={workspaceId} />
                ) : null}
                {section.fields.map(field => {
                  const fieldValue =
                    sectionValue?.fields[field.key] ?? undefined
                  const marker = resolveFieldMarker(field, sectionValue)
                  return (
                    <EditorialGuidelineFieldControl
                      key={field.key}
                      section={section}
                      field={field}
                      value={fieldValue?.value}
                      marker={marker}
                      disabled={
                        readOnly ||
                        section.kind === 'needs_tech_section' ||
                        section.kind === 'appendix' ||
                        section.kind === 'read_only_metadata' ||
                        field.control === 'read_only_static' ||
                        field.control === 'needs_tech_only'
                      }
                      onChange={newValue =>
                        handleFieldChange(section.id, field.key, newValue)
                      }
                    />
                  )
                })}
              </div>
            </AccordionContent>
          </AccordionItem>
        )
      })}
      </Accordion>
    </div>
  )
}

// ────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────

// `resolveMarker` moved to `@/lib/clients/editorial-guideline-markers` as `resolveFieldMarker`.
// The approve dialog has to count the same effective markers this editor renders as pills, and a
// second copy of the resolution would drift from these pills — do NOT re-inline it here.

/**
 * Helper for callers to build a save handler that POSTs to the
 * editorial-guideline save endpoint. Kept here so the patch / version
 * shape is centralized.
 *
 * The caller (U7/U8 step component) typically wires this in via a small
 * closure that also bumps the parent's version state when it changes.
 */
export async function postEditorialGuidelineSave(
  workspaceId: string,
  guidelineId: string,
  patch: EditorialGuidelineSectionsPatch,
  expectedVersion: number,
  source: EditorialGuidelineEditSource
): Promise<EditorialGuidelineSaveResult> {
  const res = await fetch(
    `/api/clients/${workspaceId}/editorial-guideline/${guidelineId}/save`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        json_payload_patch: { sections: patch },
        expected_version: expectedVersion,
        edit_source: source,
      }),
    }
  )

  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as {
      current_version?: number
    }
    return { stale: true, currentVersion: body.current_version ?? -1 }
  }

  // ENG-404 U9 (KTD7) — the save was REJECTED because the guideline would not render, and NOTHING
  // was written. Surfaced as a persistent banner rather than a thrown generic, because the operator
  // has to know their text did not land: a transient toast can be missed in exactly the way this
  // whole unit is about.
  if (res.status === 422) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; fieldKey?: string; detail?: string }
    if (body.error === 'render_failed') {
      return {
        renderFailed: {
          fieldKey: body.fieldKey ?? '(unknown field)',
          detail: body.detail ?? 'The guideline could not be rendered, so nothing was saved.',
        },
      }
    }
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? `Save failed (${res.status})`)
  }

  const body = (await res.json()) as {
    version: number
    json_payload: EditorialGuidelinePayload
    /** U16 (R47): entries the server discarded ({key, reason}) — surfaced by the editor's banner. */
    dropped_keys?: DroppedPatchKey[]
  }
  return {
    version: body.version,
    payload: body.json_payload,
    droppedKeys: Array.isArray(body.dropped_keys)
      ? body.dropped_keys.filter((d): d is DroppedPatchKey => typeof d?.key === 'string')
      : [],
  }
}


/**
 * ENG-404 U10 — the button that runs the company-facts research.
 *
 * This is the seam whose ABSENCE was the bug: the research engine and the confirm UI both shipped
 * and passed their tests, and nothing called the engine, so every client's fact sheet read
 * "No facts researched yet." forever. Both halves were green; the feature did not exist.
 *
 * It reloads the page on success rather than patching state locally. The route writes a new
 * guideline version through the saver, so the editor's in-memory payload is stale the moment it
 * returns — merging the response into local state would show facts that disagree with the version
 * actually stored, which is the same class of lie the writer-inputs panel exists to prevent.
 */
function CompanyFactsResearchAction({ workspaceId }: { workspaceId: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/company-facts/research`, {
        method: 'POST',
      })
      const body = (await res.json().catch(() => ({}))) as { detail?: string }
      if (!res.ok) {
        setError(body.detail ?? 'The research could not be completed.')
        return
      }
      window.location.reload()
    } catch {
      setError('The research could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-md border border-border bg-muted/40 px-3 py-3">
      <p className="font-sans text-sm text-foreground">
        Research this company&rsquo;s facts
      </p>
      <p className="mt-1 font-sans text-xs text-muted-foreground">
        Searches the web for facts about this client and lists them here with their sources. Nothing
        found is used in their content until you confirm it, one fact at a time.
      </p>
      {error ? (
        <p className="mt-2 font-sans text-xs text-destructive">{error}</p>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        disabled={busy}
        onClick={() => void run()}
      >
        {busy ? 'Researching\u2026' : 'Research company facts'}
      </Button>
    </div>
  )
}
