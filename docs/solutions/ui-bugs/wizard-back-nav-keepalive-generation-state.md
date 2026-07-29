---
title: "ContentWizard Back-Navigation State Preservation & Change Confirmation"
date: 2026-03-22
category: ui-bugs
tags:
  - wizard
  - navigation
  - back-nav
  - keepAlive
  - generation-state
  - react
  - ux
  - state-management
  - confirmation-dialog
  - ai-generation
  - abort-prevention
  - accordion
  - content-wizard
problem_type: state-destruction-on-navigation
severity: high
pr: 136
components:
  - ContentWizard
  - WizardAccordion
  - ChangeStepDialog
  - Step4GenerateAngles
  - Step5ReviewStoryboard
  - Step6GenerateContent
---

# ContentWizard: Back-Navigation Destroys Generated Content

## Problem Description

The `/create` wizard destroyed AI-generated content whenever a user navigated backward through steps. Two independent bugs combined: a state-clearing side effect in `handleStepClick` fired on every backward click (not just intentional restarts), and generation steps 4/5/6 were excluded from `keepAliveStepIds`, causing their components to unmount and abort in-flight AI calls the moment the user navigated away.

## Root Cause Analysis

**Bug 1 — `handleStepClick` had destructive side effects on backward navigation.**

The handler treated every backward click as "restart from this step", nulling all downstream `WizardData` fields via `STEP_DOWNSTREAM_FIELDS`. This was appropriate for an explicit "Change" action but catastrophic for read-only browsing. A user clicking Back to re-read their article selection while generation was in progress or had already completed would silently wipe storyboard, angles, and generated content.

**Bug 2 — Generation steps were not keepAlive.**

`keepAliveStepIds` only included `['article', 'content']`. Steps 4 (`angles`) and 5 (`storyboard`) were standard mount/unmount steps. Navigating away from them still caused React to unmount the component, cancelling the `useEffect`-driven AI fetch mid-request.

The two bugs interacted: fixing Bug 1 alone would preserve `WizardData` but the component unmount still aborted generation. Both needed to be fixed together.

**Bug 3 — `selectedAngle` missing from `STEP_DOWNSTREAM_FIELDS.angles`.**

The index recording which angle the user selected was not cleared when the angles step was intentionally restarted. If regeneration produced fewer angles, the stale index silently pointed to the wrong angle or out of bounds.

## Solution

### Fix 1: `handleStepClick` → pure index setter

Remove all downstream-clearing logic from `handleStepClick`. Backward navigation is now read-only browsing with zero side effects. The Change button (see Fix 3) is the sole mechanism for intentional restarts.

**Before:**
```tsx
const handleStepClick = useCallback((targetIndex: number) => {
  if (targetIndex < 0 || targetIndex >= steps.length) return
  if (targetIndex === currentStepIndex) return
  if (targetIndex > maxStepReached) return
  if (targetIndex < currentStepIndex) {
    const step = steps[targetIndex]
    const fieldsToNull = STEP_DOWNSTREAM_FIELDS[step.id] ?? []
    // ... cleared all downstream WizardData fields
  }
  setCurrentStepIndex(targetIndex)
}, [...])
```

**After:**
```tsx
// Read-only browse — never clears downstream state.
// The Change button (per step) is the sole mechanism for intentional restarts.
const handleStepClick = useCallback((targetIndex: number) => {
  if (targetIndex < 0 || targetIndex >= steps.length) return
  if (targetIndex === currentStepIndex) return
  if (targetIndex > maxStepReached) return
  setCurrentStepIndex(targetIndex)
}, [steps.length, currentStepIndex, maxStepReached])
```

### Fix 2: Extend `keepAliveStepIds` + `isActive` guards

Add all generation steps to `keepAliveStepIds`:

```tsx
// Before:
keepAliveStepIds={['article', 'content']}

// After: Steps 4 and 5 generate AI content; they must stay mounted
keepAliveStepIds={['article', 'angles', 'storyboard', 'content']}
```

**`keepAlive` alone is not enough — every `useEffect` touching the right panel must be guarded.**

When a step is kept alive but not active, its effects still run in response to state changes. Without `if (!isActive) return`, a background step completing generation would overwrite the currently-visible step's right-panel content.

Render wiring in `ContentWizard` — pass both `isActive` and `onGenerationStateChange`:
```tsx
case 'angles':
  return (
    <Step4GenerateAngles
      ...
      isActive={currentStep?.id === 'angles'}
      onGenerationStateChange={(generating) =>
        handleGenerationStateChange('angles', generating)
      }
    />
  )
```

Guard pattern inside each generation step:
```tsx
useEffect(() => {
  if (!isActive) return  // ← required: don't overwrite active step's right panel
  if (isGenerating) {
    onRightPanelUpdate(<LoadingSkeleton />, 'step-generating')
  }
}, [isActive, isGenerating, onRightPanelUpdate])
```

Unmount cleanup — must report `false` on **all** exit paths (success, error, and unmount):
```tsx
useEffect(() => {
  return () => {
    onGenerationStateChange?.(false)
  }
// eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: cleanup-only effect, fires once on unmount
}, [])
```

> The empty dep array is intentional. Adding `onGenerationStateChange` would cause the cleanup to re-register on every render, which is wrong. The comment explaining this is required to prevent future "fixes" that break it.

### Fix 3: Generation state lifting + Change button UX

To track whether any step is generating (needed to disable Change buttons and warn before destructive operations):

```tsx
// ContentWizard
const [generatingSteps, setGeneratingSteps] = useState<Set<string>>(new Set())
const isAnyGenerating = generatingSteps.size > 0

const handleGenerationStateChange = useCallback((stepId: string, generating: boolean) => {
  setGeneratingSteps(prev => {
    const next = new Set(prev)
    if (generating) next.add(stepId)
    else next.delete(stepId)
    return next
  })
}, [])
```

Using `Set<string>` (not a boolean) handles the edge case where two steps could theoretically be generating concurrently — `isAnyGenerating` stays `true` until all clear.

`WizardAccordion` receives new props for the Change flow:
```tsx
onChangeClick?: (stepId: string) => void
isAnyGenerating?: boolean
changeableStepIds?: string[]  // steps that show a Change button when completed
```

The accordion header is refactored from a `<button>` (outer) wrapping another `<button>` (inner) to a `<div>` outer with two sibling `<button>` elements. **`<button>` inside `<button>` is invalid HTML** — browsers silently drop the inner element.

```tsx
{/* Fix: <div> outer + sibling <button> elements */}
<div className="flex items-center gap-4 ...">
  <button onClick={() => isClickable && onStepClick(index)}>
    {/* circle + title + description */}
  </button>
  {showChangeBtn && (
    <button
      onClick={() => onChangeClick?.(step.id)}
      disabled={isAnyGenerating}
      title={isAnyGenerating ? 'Cannot change while generating' : `Change ${step.title}`}
    >
      <Pencil /> Change
    </button>
  )}
</div>
```

`ContentWizard` wires the Change confirmation:
```tsx
const [changeDialog, setChangeDialog] = useState<{ stepId: string } | null>(null)

const handleChangeConfirm = useCallback(() => {
  if (!changeDialog) return
  const targetIndex = steps.findIndex(s => s.id === changeDialog.stepId)
  if (targetIndex === -1) return
  const fieldsToNull = STEP_DOWNSTREAM_FIELDS[changeDialog.stepId] ?? []
  const cleared = Object.fromEntries(
    fieldsToNull.map(f => [f, null])
  ) as Partial<WizardData>
  setWizardData(prev => ({ ...prev, ...cleared }))
  setCurrentStepIndex(targetIndex)
  setMaxStepReached(targetIndex)
  setChangeDialog(null)
}, [changeDialog, steps])
```

`maxStepReached` is reset to `targetIndex` so the user cannot jump forward past the now-invalidated steps.

### Fix 4: `selectedAngle` added to `STEP_DOWNSTREAM_FIELDS.angles`

```ts
// src/types/wizard.ts
// Before:
angles: ['storyboard', 'content', 'generatedImages'],
// After:
angles: ['selectedAngle', 'storyboard', 'content', 'generatedImages'],
```

**Rule:** any user selection derived from generated output (chosen index, picked variant) belongs in `STEP_DOWNSTREAM_FIELDS` for the step that produced the list. Output field + selection field, both.

## Key Gotchas

- **`keepAlive` alone is not enough.** Every `useEffect` touching the right panel, scroll position, or any external side effect in a keepAlive step must be guarded with `if (!isActive) return`. Without this guard, the mounted-but-hidden step will overwrite the active step's UI on any state change.

- **`onGenerationStateChange(false)` must fire on all exit paths.** If an error path skips the `false` call, `generatingSteps` in the parent retains the step ID indefinitely and `isAnyGenerating` stays `true` forever. The empty-deps cleanup effect is the safety net.

- **`<button>` inside `<button>` is invalid HTML.** Browsers silently parse this as two sibling buttons, dropping the inner one. The outer container must be a non-interactive element (`<div>`) when it contains multiple interactive children.

- **Selection fields must be in `STEP_DOWNSTREAM_FIELDS`.** It is easy to remember to add the generated *output* field but forget the user's *selection* from that output. Stale selection indexes cause silent wrong-angle-selected bugs downstream.

## Prevention Checklist

For every new wizard step that performs AI generation:

- [ ] Step ID added to `keepAliveStepIds`
- [ ] All generated output written to named `WizardData` fields (not only local state)
- [ ] All user selections derived from that output also in `WizardData`
- [ ] Generation guarded: `if (wizardData.<field>) return` before triggering
- [ ] `AbortController` created and cancelled in `useEffect` cleanup
- [ ] `isActive` guard on every right-panel `useEffect`
- [ ] `onGenerationStateChange?.(false)` on all exit paths (success + error + unmount cleanup)
- [ ] Output field + selection field both added to `STEP_DOWNSTREAM_FIELDS[N-1]`
- [ ] Backward-navigation path tested manually (see test cases below)

## Detection Patterns (Code Review)

| Red flag | What to look for |
|---|---|
| Generation step not in keepAlive | Component calls AI endpoint but its step ID is absent from `keepAliveStepIds` |
| Output stored only in local state | `useState(null)` for generated output without a matching `updateWizardData` call |
| Selection missing from downstream clear | A step renders a list + selection; selection field not in `STEP_DOWNSTREAM_FIELDS` for the generating step |
| Unconditional generation in useEffect | `generateContent()` with no `if (wizardData.content) return` guard |
| New navigation entry point | `setCurrentStepIndex(` called outside `handleStepClick` — bypasses keepAlive and clearing logic |

## Test Cases

**Test 1 — Back navigation preserves AI-generated content**
Complete step 4 (generation finishes). Navigate back to step 2. Navigate forward to step 4. Expected: previously generated content shows without re-triggering generation. Failure indicates step not in `keepAliveStepIds` or missing generation guard.

**Test 2 — Selection index coherent after upstream regeneration**
Reach step 5 (angle selected, e.g. index 2). Navigate back to step 3. Trigger regeneration (fewer angles returned). Navigate forward to step 5. Expected: no angle is pre-selected — stale index was cleared. Failure indicates selection field missing from `STEP_DOWNSTREAM_FIELDS`.

**Test 3 — Slow generation survives navigation away and back**
Enter step 6 (spinner visible). Before completion, navigate back to step 4. Navigate immediately forward to step 6. Expected: generation completes and output appears — not aborted and restarted, no duplicate API call. Failure indicates step not in `keepAliveStepIds`.

## Related Documentation

- [`react-accordion-unmount-aborting-async-content-generation.md`](./react-accordion-unmount-aborting-async-content-generation.md) — **Precursor fix** that first introduced `keepAliveStepIds` for Step 6. PR #136 supersedes its `handleStepClick` guard approach and extends keepAlive to Steps 4/5. (Was under `_archived/` until 2026-07-27; restored because its component still exists and eight docs cite it.)
- [`architecture-decisions/wizard-step1-ux-redesign-tile-consolidation-state-persistence.md`](../architecture-decisions/wizard-step1-ux-redesign-tile-consolidation-state-persistence.md) — **Established the `isActive` + `syncRightPanel` pattern** for keepAlive steps. PR #136 extends this pattern to generation steps.
- [`architecture-decisions/wizard-right-panel-context-redesign.md`](../architecture-decisions/wizard-right-panel-context-redesign.md) — **Established the `onRightPanelUpdate` callback architecture** that `isActive` guards protect.
- [`logic-errors/use-callback-stale-closure-video-autosave-failure.md`](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — **Same problem class**: async work broken by component lifecycle; solved by lifting state and guarding closures.
