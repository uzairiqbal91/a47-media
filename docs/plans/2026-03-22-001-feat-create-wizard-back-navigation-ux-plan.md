---
title: "feat: /create wizard back-navigation UX redesign"
type: feat
status: completed
date: 2026-03-22
origin: docs/brainstorms/2026-03-22-create-page-back-navigation-ux-requirements.md
---

# feat: /create Wizard Back-Navigation UX Redesign

## Overview

The `/create` wizard currently has two back-navigation code paths that behave inconsistently: the Back button preserves all data, while clicking a step header silently clears all downstream generated content. This causes unpredictable data loss. Additionally, the `isGenerationInProgress` guard only protects the first backward hop from Step 6 (content), creating a multi-hop gap that can trigger duplicate AI generation calls and double credit deductions.

This plan redesigns navigation so that **all backward navigation is read-only browse** and introduces a single explicit "Change" mechanism per step for intentional restarts.

## Problem Statement

*(see origin: docs/brainstorms/2026-03-22-create-page-back-navigation-ux-requirements.md)*

**Two navigation modes behave differently:**
- `prevStep` (Back button): moves to previous step, no state clearing
- `handleStepClick` (step header): clears all downstream `wizardData` fields when going backward

**Guard gaps:**
- `isGenerationInProgress` only fires when `currentStep.id === 'content'`
- Multi-hop back: Step 6 → Step 5 is protected; Step 5 → Step 4 is NOT — clearing runs mid-generation
- Multi-hop during content generation can trigger a second concurrent AI call + double credit deduction

**No explicit restart mechanism:** Users have no clear way to intentionally go back and change an earlier step without potentially losing everything downstream by accident.

## Proposed Solution

Four coordinated changes:

1. **Strip clearing logic from `handleStepClick`** — backward navigation always just changes `currentStepIndex`; `maxStepReached` is never reset on backward nav
2. **Lift generation state from Steps 4/5/6 to `ContentWizard`** via `onGenerationStateChange` callback prop, combined with adding Steps 4 and 5 to `keepAliveStepIds` so their state survives unmount
3. **Refactor `WizardAccordion` header** from a single `<button>` to a `<div>` row with a navigation `<button>` + a "Change" sibling button (fixes invalid nested button HTML)
4. **Add `ChangeStepDialog`** — confirmation modal that runs the old downstream-clearing logic only on explicit user confirmation

## Technical Considerations

### HTML Nesting Constraint
`wizard-accordion.tsx` wraps the entire step header row in a single `<button>`. A nested interactive element (the Change button) inside a `<button>` is invalid HTML and will cause browser focus/click issues. The fix is to convert the outer `<button>` to a `<div>` and make the navigation area (circle + title + chevron) its own inner `<button>`.

### Generation State Propagation
Steps 4 and 5 have entirely local `isGenerating` state — ContentWizard cannot see it. Two mechanisms combine to solve this:
- **Callback prop `onGenerationStateChange(isGenerating: boolean)`** — called from each step's generate function (in `finally` block for correctness, and on unmount cleanup)
- **`keepAliveStepIds` for Steps 4 and 5** — components stay mounted when user browses earlier steps; local state survives. The `isActive` + `syncRightPanel()` pattern (documented in `docs/solutions/`) must be applied to any newly keepAlive steps

### Confirmation Dialog
No `AlertDialog` exists in the codebase. Use the `Dialog` + `DialogContent` pattern from `src/components/wizard/RejectDialog.tsx`. Dialog content is non-dismissable on outside click (`onInteractOutside={(e) => e.preventDefault()}`) since the confirm/cancel choice is load-bearing.

### Tooltip on Disabled Change Button
`@radix-ui/react-tooltip` is installed but no `src/components/ui/tooltip.tsx` wrapper exists. Create a thin wrapper. Disabled `<button>` elements suppress pointer events; wrap in a `<span>` to capture hover for the tooltip.

### `prevStep` and `isGenerationInProgress`
`prevStep` already just decrements `currentStepIndex` with no clearing — correct as-is, no changes needed. The `isGenerationInProgress` derived value in ContentWizard can be fully replaced by `isAnyGenerating` (derived from the lifted generation state).

## System-Wide Impact

**State lifecycle:** Removing downstream clearing from `handleStepClick` means `maxStepReached` is no longer reset on backward navigation. This is correct — the user's progress ceiling should only advance forward (on `nextStep`) or reset via the Change flow. Verify that forward-navigation guards in `handleStepClick` (`targetIndex > maxStepReached`) still prevent skipping ahead past unvisited steps.

**Credit accounting:** The multi-hop duplicate-generation risk (where navigating back during content generation and then returning to Step 6 triggers a second AI call) is eliminated because clearing never happens without explicit user confirmation. No server-side changes required.

**keepAlive side effects:** Adding Steps 4 and 5 to `keepAliveStepIds` means they are always mounted after first visit. The right panel `useEffect` that clears `rightPanelContent` on step change (ContentWizard line 197-200) will fire for these steps — each step needs the `isActive` → `syncRightPanel()` pattern or the right panel will go blank on back-navigation.

**R7 (content auto-trigger):** Step 6's `generateContent()` auto-trigger condition (`!content && !isGenerating && wizardData.runId && discoveryReady`) is already correct and will work as intended once the Change flow clears `content` and navigates to the target step. No changes needed.

## Acceptance Criteria

- [ ] Clicking Back button at any step, at any generation stage, never clears `wizardData` state
- [ ] Clicking a completed step header navigates to it without clearing downstream state
- [ ] Each completed step (except Step 6 content) shows a "Change" button in its collapsed header
- [ ] Clicking Change opens a confirmation dialog listing what will be discarded
- [ ] Confirming the dialog clears downstream `wizardData` fields, resets `maxStepReached` to target, and navigates to that step
- [ ] Cancelling the dialog does nothing
- [ ] Change buttons are disabled (with tooltip) while any AI generation is in progress across Steps 4, 5, or 6
- [ ] No duplicate AI calls are triggered by any combination of Back button presses or step header clicks during active generation
- [ ] Right panel content is correctly restored when navigating back to a completed step (keepAlive + `isActive` pattern)
- [ ] No invalid HTML nesting (button-in-button) in `WizardAccordion`

## Implementation Phases

### Phase 1 — Simplify `handleStepClick` (5 min)

**File:** `src/components/wizard/ContentWizard.tsx`

Remove the backward-clearing block from `handleStepClick`. The new logic:

```typescript
const handleStepClick = useCallback((targetIndex: number) => {
  if (targetIndex < 0 || targetIndex >= steps.length) return
  if (targetIndex === currentStepIndex) return
  if (targetIndex > maxStepReached) return  // can't jump past progress
  setCurrentStepIndex(targetIndex)           // all navigation = just move index
}, [steps, currentStepIndex, maxStepReached])
```

Remove `isGenerationInProgress` from this function's dependency array (it's no longer used here). The `isGenerationInProgress` derived value can be left in place for now — Phase 2 will replace it with `isAnyGenerating`.

**What NOT to change:** `prevStep`, `nextStep`, `maxStepReached` update on `nextStep`, or any of the `updateWizardData` logic.

---

### Phase 2 — Lift generation state + keepAlive Steps 4 and 5

**Files:**
- `src/components/wizard/ContentWizard.tsx`
- `src/components/wizard/Step4GenerateAngles.tsx`
- `src/components/wizard/Step5ReviewStoryboard.tsx`
- `src/components/wizard/Step6GenerateContent.tsx`

#### 2a. ContentWizard: add generation state tracking

```typescript
// New state (alongside existing)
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

Replace the `isGenerationInProgress` guard in `handleStepClick` (already removed in Phase 1) with `isAnyGenerating` passed to `WizardAccordion` as `isAnyGenerating={isAnyGenerating}`.

#### 2b. Add Steps 4 and 5 to `keepAliveStepIds`

```typescript
// Existing: keepAliveStepIds={['content']}
// Update to:
keepAliveStepIds={['angles', 'storyboard', 'content']}
```

Add `isActive` prop to Step4Props and Step5Props (already present on Step6). Each keepAlive step must call `syncRightPanel()` from a `useEffect` keyed on `isActive` — see `docs/solutions/architecture-decisions/wizard-step1-ux-redesign-tile-consolidation-state-persistence.md` for the required pattern.

#### 2c. Add `onGenerationStateChange` prop to Step4, Step5, Step6

```typescript
// In each step's Props interface:
onGenerationStateChange?: (isGenerating: boolean) => void

// In generateAngles() / generateStoryboard() / generateContent():
try {
  setIsGenerating(true)
  onGenerationStateChange?.(true)
  // ...existing generation logic...
} finally {
  setIsGenerating(false)
  onGenerationStateChange?.(false)
}

// In unmount cleanup useEffect:
useEffect(() => {
  return () => {
    onGenerationStateChange?.(false)  // ensure parent cleans up if unmounted mid-gen
  }
}, [])  // empty deps — runs once on unmount
```

Pass `onGenerationStateChange={(generating) => handleGenerationStateChange('angles', generating)}` etc. from ContentWizard when rendering each step.

**Stale closure warning:** If `onGenerationStateChange` is used inside a `setTimeout` or polling loop, use the ref pattern (`const callbackRef = useRef(onGenerationStateChange); useEffect(() => { callbackRef.current = onGenerationStateChange }, [onGenerationStateChange])`) — see `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`.

---

### Phase 3 — Refactor `WizardAccordion` header + add Change button

**File:** `src/components/ui/wizard-accordion.tsx`

#### 3a. New props

```typescript
interface WizardAccordionProps {
  // ...existing props...
  onChangeClick?: (stepId: string) => void
  isAnyGenerating?: boolean
  /** Step IDs that should show a Change button when completed */
  changeableStepIds?: string[]
}
```

#### 3b. Header structure change

Replace the single outer `<button>` with a `<div>` containing:
- An inner `<button>` for navigation (step circle + title/summary + chevron)
- A sibling `<button>` for Change (conditionally rendered)

```tsx
{/* Header — outer div replaces outer button */}
<div className="w-full flex items-center gap-2 px-5 py-4">

  {/* Navigation trigger */}
  <button
    onClick={() => isClickable && onStepClick(index)}
    disabled={isPending}
    className={`flex items-center gap-4 flex-1 min-w-0 text-left transition-colors rounded-xl ${
      isClickable ? 'cursor-pointer hover:bg-muted/50' :
      isPending ? 'cursor-not-allowed opacity-60' : ''
    }`}
  >
    {/* Step Circle — unchanged */}
    {/* Title & Description — unchanged */}
    {/* ChevronDown — unchanged */}
  </button>

  {/* Change button — only when completed and step is in changeableStepIds */}
  {isCompleted && changeableStepIds?.includes(step.id) && onChangeClick && (
    <TooltipWrapper
      content={isAnyGenerating ? 'Generation in progress — please wait' : undefined}
    >
      <span>  {/* span needed: disabled buttons don't receive pointer events for tooltip */}
        <button
          disabled={isAnyGenerating}
          onClick={() => onChangeClick(step.id)}
          className="text-xs text-muted-foreground hover:text-foreground border border-border rounded-md px-2 py-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed font-['Montserrat',sans-serif] flex-shrink-0"
        >
          Change
        </button>
      </span>
    </TooltipWrapper>
  )}
</div>
```

---

### Phase 4 — `ChangeStepDialog` confirmation modal (new file)

**File:** `src/components/wizard/ChangeStepDialog.tsx`

Uses the `Dialog` + `DialogContent` pattern from `src/components/wizard/RejectDialog.tsx`.

Hardcoded discard copy per step (human-readable):

| Step | Items discarded |
|---|---|
| `article` | your House Lens, format, story angles, storyboard, and generated content |
| `lens` | your format, story angles, storyboard, and generated content |
| `format` | your story angles, storyboard, and generated content |
| `angles` | your storyboard and generated content |
| `storyboard` | your generated content |

Props:
```typescript
interface ChangeStepDialogProps {
  open: boolean
  stepTitle: string           // e.g. "Story Angle"
  discardDescription: string  // e.g. "your storyboard and generated content"
  onConfirm: () => void
  onCancel: () => void
}
```

Key details:
- `onInteractOutside={(e) => e.preventDefault()}` — no accidental dismiss
- Confirm button uses `variant="destructive"`
- Cancel button closes without action

#### Wire into ContentWizard

```typescript
// New state
const [changeDialog, setChangeDialog] = useState<{
  open: boolean
  targetStepId: string | null
}>({ open: false, targetStepId: null })

// Called by WizardAccordion's onChangeClick
const handleChangeClick = useCallback((targetStepId: string) => {
  setChangeDialog({ open: true, targetStepId })
}, [])

// Called on dialog confirm
const handleChangeConfirm = useCallback(() => {
  const { targetStepId } = changeDialog
  if (!targetStepId) return
  const targetIndex = steps.findIndex(s => s.id === targetStepId)
  if (targetIndex === -1) return
  const fieldsToClear = STEP_DOWNSTREAM_FIELDS[targetStepId]
  if (fieldsToClear) {
    setWizardData(prev => ({
      ...prev,
      ...Object.fromEntries(fieldsToClear.map(f => [f, null]))
    }))
  }
  setMaxStepReached(targetIndex)
  setCurrentStepIndex(targetIndex)
  setChangeDialog({ open: false, targetStepId: null })
}, [changeDialog, steps])
```

Pass to `WizardAccordion`:
```tsx
<WizardAccordion
  // ...existing props...
  onChangeClick={handleChangeClick}
  isAnyGenerating={isAnyGenerating}
  changeableStepIds={['article', 'lens', 'format', 'angles', 'storyboard']}
/>
```

Render dialog below the accordion in ContentWizard's JSX:
```tsx
<ChangeStepDialog
  open={changeDialog.open}
  stepTitle={...}       // derive from steps array by targetStepId
  discardDescription={...}  // hardcoded map by stepId
  onConfirm={handleChangeConfirm}
  onCancel={() => setChangeDialog({ open: false, targetStepId: null })}
/>
```

---

### Phase 5 — Tooltip component (new file)

**File:** `src/components/ui/tooltip.tsx`

Thin wrapper around `@radix-ui/react-tooltip` (already installed). Only create this for the Change button disabled state. Pattern:

```tsx
'use client'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'

export function TooltipWrapper({
  children,
  content,
}: {
  children: React.ReactNode
  content?: string
}) {
  if (!content) return <>{children}</>
  return (
    <TooltipPrimitive.Provider delayDuration={300}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Content
          className="z-50 rounded-md bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md"
          sideOffset={4}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-popover" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}
```

## Files Changed

| File | Change type | Phase |
|---|---|---|
| `src/components/wizard/ContentWizard.tsx` | Modify | 1, 2a, 2b, 4 |
| `src/components/wizard/Step4GenerateAngles.tsx` | Modify | 2b, 2c |
| `src/components/wizard/Step5ReviewStoryboard.tsx` | Modify | 2b, 2c |
| `src/components/wizard/Step6GenerateContent.tsx` | Modify | 2c |
| `src/components/ui/wizard-accordion.tsx` | Modify | 3 |
| `src/components/wizard/ChangeStepDialog.tsx` | New | 4 |
| `src/components/ui/tooltip.tsx` | New | 5 |

## Dependencies & Risks

**Risk: keepAlive right panel regression.** Adding Steps 4 and 5 to `keepAliveStepIds` without the `isActive`-triggered `syncRightPanel()` pattern will cause the right panel to go blank when the user navigates back to those steps. This is a known pitfall documented in `docs/solutions/architecture-decisions/wizard-step1-ux-redesign-tile-consolidation-state-persistence.md`. Must be implemented in Phase 2b.

**Risk: stale `onGenerationStateChange` reference.** If called inside a `finally` block of an `async` function that was initiated at render time, the callback ref will be fresh. If it's called inside a `setInterval` or polling loop, it must use the ref pattern. Step 4 uses `setInterval` for fake progress — verify the `onGenerationStateChange` calls are in the `finally` block (not inside the interval).

**Risk: `handleChangeConfirm` closure.** The `handleChangeConfirm` callback captures `changeDialog` state. If `changeDialog.targetStepId` changes between dialog open and confirm click (shouldn't happen, but defensive coding matters), verify the confirm action uses the dialog state frozen at click time. Using `useCallback` with `[changeDialog, steps]` deps is correct.

**Out of scope per requirements doc:**
- Server-side AbortController for angles API fetch
- Orphaned artifact DB cleanup
- Wizard state persistence across page reload

## Sources & References

### Origin
- **Origin document:** [docs/brainstorms/2026-03-22-create-page-back-navigation-ux-requirements.md](docs/brainstorms/2026-03-22-create-page-back-navigation-ux-requirements.md)
  — Key decisions carried forward: (1) back nav = read-only browse always, (2) Change button = sole restart mechanism, (3) auto-clear downstream on Change confirm, (4) Change disabled during any generation

### Internal References
- `src/components/wizard/ContentWizard.tsx:147-176` — current `handleStepClick` with clearing logic (to be replaced)
- `src/components/wizard/ContentWizard.tsx:143-145` — `isGenerationInProgress` (to be superseded by `isAnyGenerating`)
- `src/components/ui/wizard-accordion.tsx:62-120` — step header button structure (to be refactored)
- `src/types/wizard.ts:123-129` — `STEP_DOWNSTREAM_FIELDS` (unchanged; used by Change confirm handler)
- `src/components/wizard/RejectDialog.tsx` — reference Dialog pattern for ChangeStepDialog
- `docs/solutions/architecture-decisions/wizard-step1-ux-redesign-tile-consolidation-state-persistence.md` — required `isActive` + `syncRightPanel()` pattern for keepAlive steps
- `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md` — ref pattern for stale closures in async callbacks
