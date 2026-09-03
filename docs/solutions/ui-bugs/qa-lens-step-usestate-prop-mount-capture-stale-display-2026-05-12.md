---
title: QaLensStep "No Q&A Lens yet" empty state never clears because `useState(prop)` captures mount-time value
date: 2026-05-12
category: ui-bugs
module: src/components/clients/QaLensStep.tsx
problem_type: ui_bug
component:
  - src/components/clients/QaLensStep.tsx
  - src/components/clients/SampleStep.tsx
  - src/components/clients/MasterLensStep.tsx
  - src/components/clients/PipelineStepper.tsx
related_features:
  - clients-section
  - pipeline-stepper
last_refreshed: 2026-07-25
related_solutions:
  - ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md
  - integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md
  - logic-errors/use-callback-stale-closure-video-autosave-failure.md
symptoms:
  - "Step 3 (Q&A Lens) keeps rendering `No Q&A Lens yet. Finish the interview answers in the previous step, then click Generate House Lens by Q&A.` even after the user successfully generated the Q&A lens from Step 2"
  - "The `LensVersionHistoryList` panel in the same step correctly shows `Version 1 · pengu · 2 seconds ago` with a working Download link — making the empty-state copy obviously inconsistent with the visible version history"
  - "The DB row exists (`SELECT … FROM lens_versions WHERE lens_id = … AND is_current = true` returns the row), the API returns the row, but the empty-state branch keeps firing in the UI"
  - "Hard-refreshing the page makes the lens appear — SSR seeds the prop with the existing version, so `useState(prop)` captures the non-null value at mount"
  - "The 'Re-generate' button inside Step 3 works correctly — it bypasses the prop entirely and uses `setDisplayed(...)` directly"
root_cause: logic_error
resolution_type: code_fix
severity: medium
tags:
  - react
  - usestate-lazy-initializer
  - prop-sync
  - stale-state
  - clients-section
  - pipeline-stepper
  - cross-component-data-flow
---

# QaLensStep "No Q&A Lens yet" empty state never clears

## Problem

After generating the Q&A Lens from the Interview step (Step 2 → "Generate House Lens by Q&A"), the Q&A Lens step (Step 3) keeps showing its empty state — even though the lens was created successfully, `router.refresh()` ran, the new prop flowed in, and `LensVersionHistoryList` correctly displays the new version. The component reads `qaLens` once at mount and never re-reads it.

## Symptoms

- Empty-state copy ("No Q&A Lens yet. Finish the interview answers in the previous step…") renders in Step 3 immediately after a successful Step 2 generation.
- The same step's `LensVersionHistoryList` correctly shows `Version 1 · <user> · 2 seconds ago` with a working Download link — visible contradiction between the empty state and the version list.
- Backend is healthy: `getCurrentLensVersion(service, { workspaceId, lensType: 'qa' })` returns the row; `GET /api/clients/[workspaceId]/lens-versions` returns v1; the underlying `lens_versions` row has `is_current = true` and a non-empty `qa_lens_md` payload.
- Hard-refresh fixes the symptom temporarily — until the user navigates between steps and triggers another prop-update cycle.
- "Re-generate" inside Step 3 works (it calls `setDisplayed(...)` directly on the success path).

## What Didn't Work

- **Re-reading `qaLens` lazily in render** — would work, but breaks the R24 atomic-replace contract ("failed re-gen must not blank the preview") that motivated the local `displayed` state in the first place.
- **Replacing the local state with the prop directly** — same R24 problem: a failed re-gen would set the prop to a stale value or `null` and blank the preview mid-recovery.
- **`router.refresh()` from `PipelineStepper`** — already happens. The prop *does* update on the parent. The bug is downstream: the child captures the prop only at mount.
- **Adding a `key` reset on `QaLensStep`** — would force a fresh mount and pick up the new prop, but throws away the local state intentionally cached for re-gen recovery. Tradeoff: solves the empty-state bug but reintroduces the R24 regression.

## Solution

Add a `useEffect` that syncs the prop into the local state when the prop's `versionId` is newer than what's displayed:

```tsx
// src/components/clients/QaLensStep.tsx
import { useEffect, useState } from 'react'

export function QaLensStep({ qaLens, /* ... */ }: QaLensStepProps) {
  // Hold the last successfully rendered lens so re-gen failure doesn't blank
  // the preview (R24 atomic-replace contract).
  const [displayed, setDisplayed] = useState<LensVersionLite | null>(qaLens)

  // Sync prop → local state when the server-fetched lens points at a newer
  // versionId. Without this, `useState(qaLens)` captures only the mount-time
  // value, so a Q&A Lens generated from the previous step (Interview →
  // "Generate House Lens by Q&A" → router.refresh()) is invisible here even
  // though `LensVersionHistoryList` shows the new row.
  useEffect(() => {
    if (qaLens && qaLens.versionId !== displayed?.versionId) {
      setDisplayed(qaLens)
    }
  }, [qaLens, displayed?.versionId])

  // ... rest unchanged
}
```

Commit: `8c2f842b`.

## Why This Works

`useState(initial)` only consults `initial` at mount. The prop is read once, captured in component state, then ignored. When the parent later passes a new `qaLens` value (because `router.refresh()` re-fetched the Server Component), the prop changes but `displayed` doesn't.

The `useEffect` synchronizes prop → state, but **only when the versionId differs** — which means:

- **Successful cross-step generation** (the bug case): prop's versionId is non-null and differs from the previous (null or older) → sync runs → empty-state branch goes away.
- **Failed re-gen** (the R24 case we want to preserve): the prop doesn't change because no new version was inserted → versionId is identical → sync skipped → `displayed` retains the last good lens → preview stays intact.

The contract holds because *successful generation always produces a new versionId*; failure paths never do.

## Prevention

- **Treat `useState(prop)` as a code smell.** It's the React "derived state" anti-pattern in disguise. Acceptable only when the prop is genuinely a *seed* (immutable after mount). When the prop tracks server state that can update mid-session, you need either (a) a `useEffect` to sync, (b) a `key` to remount on identity change, or (c) read the prop in render and use local state only for transient overrides.
- **All three of those remedies presuppose the server actually returns the field you are syncing.** They fix *when* a value arrives, never *whether* it exists. Before reaching for any of them, confirm the query that builds the prop selects the field you care about — if it does not, every one of these fixes is inert, and the bug is a data-model mismatch wearing a lifecycle bug's symptoms. See the `MasterLensStep` case below.
- **All three remedies are display-side, and none of them closes a write path.** They decide *when* a component re-renders with a newer value; they do not stop it POSTing the older one. If the stale copy is ever sent back into a wholesale write, a sync effect is a race the user can beat — the sibling may never re-render before Save. `VideoConfigSection` had exactly this shape and reverted a client's brand voice with no error. Only server-side field ownership removes it. Ask: does this component only *show* the field, or does it also *send* it?
- **Audit sibling components that hold their own copy — the prediction landed twice, and the family moved.** This bullet originally scoped a sweep to the lens step components; `MasterLensStep` reproduced the class on 2026-07-25 as ENG-122 (see Related Issues), via a deeper cause than predicted here.

  > **2026-08-26 (U10, commit `6b0075f2`):** `QaLensStep.tsx`, `SampleStep.tsx`, `MasterLensStep.tsx` and `PipelineStepper.tsx` were deleted with the onboarding wizard. Do not read this sweep as closed — it retired with its subjects, it did not complete.

  The live instance of the same shape is now the Brand Setup panels. Five components each fetch and POST `/api/w/${workspaceId}/brand-kit`, each parking its own mount-time copy: `src/components/workspace/BrandSources.tsx`, `src/components/workspace/BrandColors.tsx`, `src/components/workspace/brand/WatermarkSection.tsx`, `src/components/workspace/brand/VideoConfigSection.tsx`, `src/components/workspace/brand/BrandVoiceSection.tsx`. Two of them render one line apart (`src/components/workspace/brand/BrandScreen.tsx:214-215`), and that pair caused silent data loss — see the write-path bullet below. When sweeping this pattern, scope the sweep to "components holding an independently loaded copy of one server object", not to a named stepper.
- **Reach for `key` when the data identity, not just the value, changes.** If the parent's prop represents "which thing am I editing," a `key={thing.id}` on the child is more robust than a sync effect — it forces a clean mount whenever identity flips. Use sync effects only when local state needs to survive identity changes (e.g., optimistic-update overrides).
- **Watch for "empty state shown alongside populated list" as a UI tell.** The empty-state branch and `LensVersionHistoryList` both rendered simultaneously — the contradiction was visible to the user before any logs were checked. Build that pattern into design-review checklists; it's a high-signal indicator of cross-component data-flow staleness.

## Related Issues

- [master-lens-definitive-flag-reads-stale-json-payload-not-column.md](master-lens-definitive-flag-reads-stale-json-payload-not-column.md) — **the sibling-step prediction in Prevention, landing.** `MasterLensStep` did reproduce a stale-display bug, but the cause was one layer below React: the UI read a `json_payload` copy of a column that only the column's writer ever updates, so the value it was syncing was `false` on every row in the database. All three remedies this doc prescribes are inert against that, which is why the fix moved the state up to the non-unmounting parent instead. Read that doc when a stale-display fix in this family does not take.
- [schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md](../integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — same React anti-pattern (lazy initializer not re-running on prop change) in `VideoCommandBuilder.tsx`. That doc uses the `key`-reset solution; this one uses the `useEffect` sync. Both are valid; the choice depends on whether you want to keep local overrides across identity changes.
- [use-callback-stale-closure-video-autosave-failure.md](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — adjacent "captured-at-mount" hook bug, `useCallback` flavor.
- `docs/solutions/ui-bugs/wizard-back-nav-keepalive-generation-state.md` — wizard/multi-step state preservation, related cross-step concern.
- [A stale copy of a wholesale-written JSONB column reverts the field another control just set](../logic-errors/a-stale-copy-of-a-wholesale-written-jsonb-column-reverts-the-field-another-control-just-set.md) — the same mount capture, one severity level up: there the stale copy was POSTed into a wholesale JSONB write and silently destroyed data. This doc's three remedies are the right fix for the display symptom and are best-effort races against the write.
