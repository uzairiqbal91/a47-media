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
related_solutions:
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
- **Audit sibling step components.** `SampleStep.tsx` (`useState(currentLens)`) and `MasterLensStep.tsx` (`useState(masterLens)`) have the same anti-pattern. They don't hit the bug today because their lenses are generated *from within their own step* (so `setDisplayed(...)` fires explicitly on success), but any future flow that generates them from a sibling step — agent-driven generation, async cron, "Re-generate all" affordance — will reproduce this bug class. Worth a proactive sweep.
- **Reach for `key` when the data identity, not just the value, changes.** If the parent's prop represents "which thing am I editing," a `key={thing.id}` on the child is more robust than a sync effect — it forces a clean mount whenever identity flips. Use sync effects only when local state needs to survive identity changes (e.g., optimistic-update overrides).
- **Watch for "empty state shown alongside populated list" as a UI tell.** The empty-state branch and `LensVersionHistoryList` both rendered simultaneously — the contradiction was visible to the user before any logs were checked. Build that pattern into design-review checklists; it's a high-signal indicator of cross-component data-flow staleness.

## Related Issues

- [schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md](../integration-issues/schema-driven-ui-stale-state-on-data-switch-and-warn-only-validators.md) — same React anti-pattern (lazy initializer not re-running on prop change) in `VideoCommandBuilder.tsx`. That doc uses the `key`-reset solution; this one uses the `useEffect` sync. Both are valid; the choice depends on whether you want to keep local overrides across identity changes.
- [use-callback-stale-closure-video-autosave-failure.md](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — adjacent "captured-at-mount" hook bug, `useCallback` flavor.
- `docs/solutions/ui-bugs/wizard-back-nav-keepalive-generation-state.md` — wizard/multi-step state preservation, related cross-step concern.
