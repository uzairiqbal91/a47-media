---
date: 2026-03-22
topic: create-page-back-navigation-ux
---

# /create Page: Back-Navigation UX Redesign

## Problem Frame

The `/create` wizard has two back-navigation code paths (`prevStep` Back button and `handleStepClick` accordion header) that behave inconsistently — one clears downstream data silently, the other doesn't. Users have no mental model for which action destroys their generated work. Additional bugs compound the problem: the `isGenerationInProgress` guard only covers the first backward hop from Step 6, allowing multi-hop navigation to wipe data or trigger duplicate AI calls mid-generation.

**Affected users**: All operators using the content creation wizard.

---

## Current Behaviour (Audit)

### Two navigation modes behave differently
- **Back button** (`prevStep`): moves to previous step, **no state clearing**
- **Step header click** (`handleStepClick`): clears all downstream `wizardData` fields for the target step on backward navigation

### `isGenerationInProgress` guard gaps
- Guard only activates when `currentStep.id === 'content'` — Steps 4 (angles) and 5 (storyboard) have no protection
- Multi-hop back from Step 6 loses protection after the first hop: Step 6 → Step 5 is safe; Step 5 → Step 4 triggers downstream clear while content is still generating on the server
- Multi-hop during content generation can trigger a second concurrent AI call (double credit deduction risk)

### No API-level cancellation for angles
- The angles API fetch has no `AbortController` — server-side generation continues and saves to `artifacts` table even after the wizard navigates away
- Orphaned artifacts accumulate for runs the wizard no longer tracks

### Stale content not flagged
- User can complete content, go back and edit the storyboard, return to Step 6 — old content is displayed with no staleness indicator

---

## Requirements

- **R1.** The Back button shall navigate to the previous step without clearing any `wizardData` state (read-only browse). This replaces the current `prevStep` + `handleStepClick` inconsistency for backward navigation.

- **R2.** Clicking a step header in the accordion shall also navigate to that step without clearing downstream state (all backward navigation is read-only browse).

- **R3.** Each completed step (one that has generated or confirmed data) shall display a **"Change" button** or equivalent affordance in its collapsed/summary view. The Change button is the sole mechanism for intentionally restarting from that step.

- **R4.** Clicking "Change" on a step that has generated downstream data shall show a confirmation dialog naming what will be discarded (e.g., "Changing your story angle will discard your storyboard and content. This cannot be undone."). On confirm, downstream `wizardData` fields are cleared and the user is placed in that step's edit mode.

- **R5.** The Change button shall be disabled (not hidden) while any AI generation is in progress, across all steps — not only Step 6. A tooltip shall explain why it is disabled ("Generation in progress — please wait").

- **R6.** The `isGenerationInProgress` flag shall be extended to cover Steps 4 (angles) and 5 (storyboard) generation states, not just Step 6.

- **R7.** When a user reaches Step 6 (content) after having changed an upstream step (angle, storyboard, or format), the step shall detect that `wizardData.content` is null (cleared by the Change flow) and auto-trigger generation — no change needed here, this already works correctly once R1–R4 are implemented.

---

## Success Criteria

- A user who clicks Back multiple times at any stage of generation never loses generated data unintentionally
- A user who wants to change an earlier choice has a single, clearly labelled action to do so
- No duplicate AI calls are triggered by navigation during active generation
- The Change button is consistently available when generation is idle and locked when it is not

---

## Scope Boundaries

- **Out of scope**: Cancelling in-flight angles/storyboard API calls on the server side (no `AbortController` for angles today — leave for a separate performance improvement)
- **Out of scope**: Orphaned artifact cleanup in the database (existing orphans are harmless; a cleanup job is a separate concern)
- **Out of scope**: Persisting wizard state across page reloads / browser refresh

---

## Key Decisions

- **Back button = read-only browse always**: Rationale — users click Back to review earlier choices, not to restart. Intentional restarts need an explicit action.
- **Change button = single restart mechanism**: Rationale — makes intent unambiguous; no accidental data loss.
- **Auto-clear on Change confirm (not stale marking)**: Rationale — stale content creates a confusing state where old output is shown but may no longer reflect current inputs. A clean slate on Change is simpler and avoids inconsistency.
- **Change disabled during generation (not cancel-and-restart)**: Rationale — interrupting mid-generation is a complex edge case; locking until idle is safer and keeps credit accounting clean.

---

## Dependencies / Assumptions

- The `isGenerationInProgress` state for Steps 4 and 5 can be derived from existing local `isGenerating` state in `Step4GenerateAngles` and `Step5ReviewStoryboard` — this needs to be lifted or signalled to `ContentWizard` (e.g., via a new `wizardData` field or callback prop).
- The Change button placement (collapsed step summary vs. step header) depends on the wizard's accordion layout — deferred to planning to determine the right component to modify.

---

## Outstanding Questions

### Deferred to Planning

- **[Affects R3][Technical]** Where in the accordion/step header UI should the Change button render? Does the existing `WizardStepHeader` component support this, or does a new variant need to be built?
- **[Affects R6][Technical]** What is the cleanest way to surface Steps 4 and 5 generation state to `ContentWizard`? Options: lift `isGenerating` into `wizardData`, add a callback prop, or use the Zustand `background-jobs` store.
- **[Affects R4][Needs research]** Are there existing confirmation modal patterns in the codebase (e.g., `AlertDialog` from shadcn) that can be reused, or does a new component need to be built?

---

## Next Steps

→ `/ce:plan` for structured implementation planning
