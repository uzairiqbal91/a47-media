---
title: "WizardAccordion unmounts inactive steps: in-flight generation dies with them"
date: 2026-08-06
category: ui-bugs
module: "src/components/ui/wizard-accordion.tsx"
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "Navigating away from a wizard step mid-generation unmounts it, and the in-flight POST's result never reaches the UI"
  - "Navigating back re-fires the same paid generation, because the component's `useRef` fire-once guard was destroyed with the component"
  - "A completed Master Lens generation is discarded silently: `isMounted` is false, so `setDisplayed`, the toast and `onMasterUpdated()` are all suppressed"
  - "Optimistic state written in a success callback that also triggers a step change is gone in the same render pass"
root_cause: async_timing
resolution_type: code_fix
severity: high
related_components:
  - "src/components/ui/wizard-accordion.tsx"
  - "src/components/clients/PipelineStepper.tsx"
  - "src/components/clients/MasterLensStep.tsx"
  - "src/components/story-studio/StoryWizard.tsx"
  - "src/components/story-studio/StepBrief.tsx"
tags:
  - react-lifecycle
  - component-unmount
  - wizard-accordion
  - keep-alive
  - async-abort
  - lift-state
  - ref-guard
  - story-studio
---

# WizardAccordion unmounts inactive steps: in-flight generation dies with them

## Problem

`WizardAccordion` renders each step's content through one of two branches, and the branch every
live consumer takes destroys the content when the step stops being active
(`src/components/ui/wizard-accordion.tsx:185-202`):

```tsx
<AnimatePresence initial={false}>
  {isActive && (
    <motion.div …>
      <div className="border-t border-border">{renderContent(step.id)}</div>
    </motion.div>
  )}
</AnimatePresence>
```

So any step component that starts async work on mount is making a promise it cannot keep. Clicking
a different step unmounts it, and whatever it had in flight — a fetch, an `AbortController`
cleanup, a `useRef` "already fired" flag, an optimistic state write — goes with it. The user sees
nothing; the server call completes and its result is thrown away.

**History.** This was first written up against the `/dashboard/create` `ContentWizard` (PR #136),
which fixed it by adding generation steps to `keepAliveStepIds`. That wizard was retired by PR
#408: `ContentWizard.tsx`, `ChangeStepDialog` and the `Step4/5/6` components no longer exist in the
tree, and `keepAliveStepIds` lost its only caller with them. The hazard did not go with the wizard —
`WizardAccordion` survived, and so did the branch. This doc is re-homed onto the surviving component,
and **the recommendation has changed**: the codebase now mitigates this by lifting state out of the
unmounting child, not by re-enabling keep-alive. See *What Didn't Work* before reaching for the prop.

## Symptoms

- A generation started on a step never lands, because the step was unmounted before the promise
  resolved.
- Returning to the step starts the same generation over — a second paid call for the same work.
- Optimistic UI written in a success callback that also advances the wizard has no visible effect.
- Nothing logs. Every one of these is a silent no-op; the fetch succeeded and the row was written.

Two live instances today. Neither is guarded.

### `MasterLensStep` — a ~300s generation with a per-mount fire-once ref

`src/components/clients/MasterLensStep.tsx:210-275` fires `POST
/api/clients/{workspaceId}/master-lens/generate` from a mount effect. Its own comment at `:220-222`
explains the unmount handling:

```tsx
// Track unmount so the post-fetch setState / toast doesn't fire on an
// unmounted component during the 300s generation window.
let isMounted = true
```

That guard is correct about React and wrong about the product. On unmount, `isMounted = false`
suppresses `setDisplayed`, the success toast **and `onMasterUpdated()`** (`:242-252`) — so a Master
Lens that generated successfully never reaches the UI at all, and the parent never refetches. The
retry guard `autoTriggeredRef` (`:180`) is a plain `useRef`, allocated per mount, so coming back to
the step re-fires the whole generation. `PipelineStepper` passes `onStepClick={setCurrentStepIndex}`
with no guard at all (`PipelineStepper.tsx:362`), so one click on Step 1 or 2 is enough. The
component states the hazard outright at `MasterLensStep.tsx:604-611`, in the comment explaining why
the ENG-122 optimistic flip is *not* held locally.

### `StepBrief` — a mount-fired `/clarify` with no cleanup at all

`src/components/story-studio/StepBrief.tsx:66-75` fires `POST
/api/story-studio/episodes/{episodeId}/clarify` on mount. There is no `AbortController`, no
`isMounted` flag and no cleanup return anywhere in the file. `clarifyTried` (`:65`) is per-mount, so
away-and-back re-runs it. And `clarifyState` (`:62`) is local to the step, so it is absent from
`StoryWizard.tsx:150`'s `isAnyGenerating` — which means the navigation guard described below does
not cover this call. `StepBrief` is rendered inside `renderContent` at `StoryWizard.tsx:869-881`,
i.e. on the unmounting branch.

## What Didn't Work

**`keepAliveStepIds` — the prop this doc used to recommend.** It is still declared
(`wizard-accordion.tsx:22`), still defaults to `[]` (`:38`), still consumed (`:53`), and its branch
still exists (`:162-184`). It has **zero callers**. Both live consumers omit it
(`PipelineStepper.tsx:358-364`, `StoryWizard.tsx:997-1005`), a repo-wide search for the JSX form
`keepAliveStepIds=` finds only documentation, and the only other mention in `src/` is prose inside a
comment (`src/lib/clients/use-editorial-guideline-actions.ts:166`). So `isKeepAlive` is `false` for
every step in the tree, and the branch has not run in production since PR #408.

That is not an argument that it is broken — it is an argument that turning it on is a change nobody
has exercised. Four costs, **all unverified, none of them measured**, that a re-enabling PR would
have to answer:

1. **No consumer has ever driven this branch.** Whatever it does on first render, under React 19,
   with the current `motion/react`, is untested.
2. **`renderContent` is `(stepId: string) => React.ReactNode`** (`wizard-accordion.tsx:20`). It
   passes no `isActive`, so a kept-alive step cannot tell whether it is the visible one — the
   consumer would have to derive that itself and thread it through. Every side-effecting `useEffect`
   in a kept-alive step needs that guard, or a hidden step's completion overwrites the visible
   step's UI.
3. **The branch mutates a ref during render** (`:60-62`): `renderedKeepAliveRef.current.add(step.id)`
   runs inside the `map` callback, not in an effect. Render-impure, and unproven under React 19
   StrictMode's double-render.
4. **Kept-alive steps get no expand animation.** The `AnimatePresence` in that branch (`:165-179`)
   animates an *empty* wrapper; the actual content sits in a plain `hidden`-toggled div (`:181-183`).

Prefer the lift below. If keep-alive is genuinely the right tool for a future step, treat it as new
work with a test, not as a prop that already works.

## Solution

**Move the state that must survive onto a component that the accordion does not unmount.** Anything
rendered from `renderContent` is inside the accordion's lifecycle; the consumer that renders
`<WizardAccordion>` is not. That is the seam.

**Instance 1 — the chained generation's `AbortController`.** `PipelineStepper` owns it at
`src/components/clients/PipelineStepper.tsx:188-193`:

```tsx
const chainAbortRef = useRef<AbortController | null>(null)
useEffect(() => {
  return () => {
    chainAbortRef.current?.abort()
  }
}, [])
```

`PipelineStepper` renders the accordion (`:358-364`) rather than living inside it, so this cleanup
fires when the operator leaves the *page* — not when they click another step. The two-phase chain at
`:210-284` threads the same `signal` through both fetches and treats `AbortError` as a silent reset
to `idle` rather than an error toast, precisely because the only way to reach it is the user leaving.

**Instance 2 — the ENG-122 optimistic-Definitive latch, lifted twice.** It started inside
`MasterLensStep`, where it was inert: the success callback that wrote it also triggered a step
change, so it died in the same tick (`MasterLensStep.tsx:604-611`). It moved up to
`PipelineStepper`. R36 then moved it up again to `OnboardingFlow`
(`src/components/mission-control/OnboardingFlow.tsx:118-141`) when a second consumer appeared
outside the stepper, with the single derived predicate at `:149-154` and the stepper rendered from
`:215-219`. `PipelineStepper` now holds neither the state nor the rule and reads the resolved answer
back down as a prop — the reasoning is written out at `PipelineStepper.tsx:159-169`.

The pattern to copy: **name the component that will still be mounted when the async result arrives,
and put the state there.** Each time a second surface needed the same fact, the answer was to lift
further, never to duplicate.

**Weaker mitigation, also shipped — block navigation while busy.** `StoryWizard` gates its
`onStepClick` on a generation flag (`src/components/story-studio/StoryWizard.tsx:1002`):

```tsx
onStepClick={i => { if (!isAnyGenerating) setCurrentStepIndex(i) }}
```

`isAnyGenerating` (`:150`) ORs six generation flags the wizard itself owns. This is cheap and
correct as far as it goes, but it is a denylist: it only covers state the *parent* knows about. The
`/clarify` call lives entirely inside `StepBrief` and is invisible to it, which is exactly why that
call is still exposed. If you use this approach, the flag has to be lifted alongside every
side-effecting call it is meant to protect.

## Why This Works

Mounting is a rendering decision owned by `WizardAccordion`, not by the step. A step component
cannot make a durability guarantee about its own state, because the thing that decides whether it
exists is two levels up and answers to a different question ("which step is expanded?"). Lifting
moves the state to a component whose lifetime is governed by the thing the work actually depends on
— the page, or the workspace — instead of by a UI toggle.

The corollary is the rule worth carrying:

> **A per-mount `useRef` "fire once" guard is not an idempotency guard.** It resets with the
> component the unmount destroyed. Ref-guard plus unmounting host equals one paid call per visit.

`autoTriggeredRef` (`MasterLensStep.tsx:180`) and `clarifyTried` (`StepBrief.tsx:65`) are both this
shape. A ref only bounds re-*renders*; bounding re-*runs* needs either a server-side idempotency key
or state held above the unmount boundary.

## Prevention

For any new step component that starts async work:

- [ ] Name the component that will still be mounted when the response lands. If it is the step
      itself, the design is wrong — lift.
- [ ] `AbortController` and any fire-once flag live with the owner, not the step.
- [ ] Fire-once guards that gate a **paid** call are server-side idempotent, or held above the
      unmount boundary. A `useRef` alone is neither.
- [ ] An unmount guard (`isMounted`) suppresses *rendering* only. Check what else is behind it — a
      parent refetch callback behind `if (!isMounted) return` throws away completed work.
- [ ] If the parent gates navigation on a busy flag, every side-effecting call in every step is
      represented in that flag.

Two rules carried forward verbatim from the ContentWizard era, both still live:

- **`<button>` inside `<button>` is invalid HTML** — browsers silently reparse it as siblings and
  drop the inner element. The accordion header still embodies the fix: a non-interactive `<div>`
  container (`wizard-accordion.tsx:75-79`) with two sibling `<button>` elements at `:81` and `:137`.
  Any future header affordance goes in as a third sibling, never nested.
- **A selection derived from generated output belongs with the output.** When a step renders a list
  and the user picks from it, the picked index is invalidated by the same regeneration that
  invalidates the list — output field and selection field, both. Still written down literally at
  `src/types/wizard.ts:242` (`angles: ['selectedAngle', 'storyboard', 'content', 'generatedImages']`).
  **Caveat:** `STEP_DOWNSTREAM_FIELDS` (`src/types/wizard.ts:238`) is now an orphan — a repo-wide
  search finds no reference outside its own declaration, in `src/` or in tests. So is
  `onRightPanelUpdate` (`:233`), and the file header at `:3` still names the deleted `ContentWizard`.
  The *rule* is worth keeping; the *constant* is dead code and should not be treated as wiring.

### Tests worth having

Both name live surfaces, and neither exists today:

1. **Master Lens step, navigate away mid-generation and back.** Mount `OnboardingFlow` with a
   `qaLens` and no `masterLens` so the auto-trigger fires, click Step 1 before the fetch resolves,
   then click Step 3. Assert the generate endpoint was called **once**, and that resolving the
   original promise still reaches `onMasterUpdated`.
2. **Story Studio brief, navigate away during `/clarify` and back.** Same shape against
   `StoryWizard`: assert `/clarify` is called once across the round trip. This one also pins the gap
   in `isAnyGenerating` — the navigation away is only possible because `clarifyState` is not in it.

Assert on something other than presence. Content inside `AnimatePresence` stays queryable through
its exit transition, so `toBeInTheDocument()` cannot tell an active panel from one animating out —
see [`../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md`](../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md).

## Related Issues

- [`react-accordion-unmount-aborting-async-content-generation.md`](./react-accordion-unmount-aborting-async-content-generation.md)
  — the precursor, where `keepAliveStepIds` was introduced for the old Step 6. Archived and
  superseded; its `ContentWizard` snippets describe deleted code, but its diagnosis of the
  `{isActive && <Component />}` branch is the same one above.
- [`master-lens-definitive-flag-reads-stale-json-payload-not-column.md`](./master-lens-definitive-flag-reads-stale-json-payload-not-column.md)
  — cites this doc as mechanism (1) of three that made an optimistic write inert. Its Prevention
  states the general form: *optimistic state belongs on a component that outlives the transition it
  optimistically triggers.* Read it for the case where the lift is the fix.
- [`qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md`](./qa-lens-step-usestate-prop-mount-capture-stale-display-2026-05-12.md)
  — the prop-sync family in the same step components. Its `:114` note records the outcome relevant
  here: none of the React-lifecycle remedies took, "which is why the fix moved the state up to the
  non-unmounting parent instead."
- [`../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md`](../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md)
  — the testing consequence of the same two branches, and the reason a keep-alive step would turn
  existing presence assertions permanently vacuous. Read it before adding an id to
  `keepAliveStepIds`.
