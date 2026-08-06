---
title: "A presence assertion cannot tell an active accordion panel from one still animating out"
date: "2026-08-06"
category: "best-practices"
module: "src/components/ui/wizard-accordion.tsx, __tests__/components/mission-control/OnboardingFlow.test.tsx"
problem_type: "best_practice"
component: "testing_framework"
severity: "high"
applies_when:
  - "asserting a step, tab, or panel is `active` via `toBeInTheDocument()` on its content, where that content is rendered inside `AnimatePresence`"
  - "the same component also has a keep-alive branch that stays permanently mounted behind a CSS class instead of mounting/unmounting"
  - "writing a positive or negative control for an accordion, tab, or wizard-step transition test"
symptoms:
  - "a presence assertion made immediately after a state change passes both before and after the regression it names, because the outgoing element is still mounted mid-exit-transition"
  - "a mutation probe attributes a RED result to the intended test, when a sibling test in the same file is what actually failed"
  - "the same presence-assertion pattern would be permanently true, not just transiently true, if the content were ever rendered through the component's keep-alive branch instead of its mount/unmount branch"
tags:
  - "vacuous-guard"
  - "animatepresence"
  - "framer-motion"
  - "react-testing-library"
  - "accordion"
  - "mutation-testing"
  - "presence-assertion"
  - "positive-control"
related_components:
  - "development_workflow"
---

# An assertion must be able to fail: `toBeInTheDocument()` cannot discriminate inside an animated accordion

## Context

R36 (PR [#519](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/519), merged as `87e1562d`)
removed the Editorial Guideline from `PIPELINE_STEPS`, so promoting a Master Lens to Definitive no
longer advances the wizard to a fourth step. That is the headline behavioural change of the branch,
and one test was written to pin it:

```js
it('leaves the Master step rendered and navigable afterwards — promotion advances nothing', () => {
  render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
  promoteFromMasterStep()
  expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
  …
})
```

The mutation that puts the regression back is one line: re-add
`setCurrentStepIndex(stepIndexById('guideline'))` to the promotion handler. `stepIndexById` is a
plain `findIndex` over the three-entry array
(`src/components/clients/PipelineStepper.tsx:199-200`), so with the fourth entry gone it returns
`-1` — an index that selects *no* step, blanking the card. That is exactly the failure the test
names.

Run in isolation, the test passed under it:

```
=== M6, targeted at the navigable test ONLY ===
 Tests  1 passed | 13 skipped (14)      <- the test PASSES under the regression it names
--- and the sibling master-card test under the same mutation ---
 × promotion unlocks the Master card too — not just the guideline
 Tests  1 failed | 13 skipped (14)      <- a DIFFERENT test caught it
```

The file went red, so the mutation looked caught. It was caught by the sibling at
`__tests__/components/mission-control/OnboardingFlow.test.tsx:224`, not by the test written for it.
(How a file-level exit code disguised that is a separate lesson, written up in
[`a-mutation-probe-must-vouch-for-the-tree-it-measured.md`](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md).
This one is about why the assertion could not bite in the first place.)

The reason is structural, not incidental. `src/components/ui/wizard-accordion.tsx` renders every
step's expandable content through one of two branches, and **both of them decouple "in the DOM"
from "currently the active step"** — the exact distinction the assertion was reaching for.

## Guidance

### The two branches, and how each defeats a presence assertion

**Normal branch — `wizard-accordion.tsx:187-201`.** Content is conditionally rendered inside
`AnimatePresence`:

```tsx
<AnimatePresence initial={false}>
  {isActive && (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }} transition={accordionTransition}
                className="overflow-hidden">
      <div className="border-t border-border">{renderContent(step.id)}</div>
    </motion.div>
  )}
</AnimatePresence>
```

`AnimatePresence`'s whole job is to defer the unmount until the `exit` transition at `:192` has
finished. So a step that just became inactive is still queryable, by design. `getByTestId(…)` finds
it; `toBeInTheDocument()` is true. The assertion is not wrong about the DOM — it is answering a
different question than the one the test asks. Under jsdom this is worse than in a browser: motion
is not mocked anywhere in this suite (`vitest.setup.ts` stubs `matchMedia`, `IntersectionObserver`,
`ResizeObserver` and jsdom's missing `getClientRects` — nothing for motion), so whether the exit
clock advances at all before the next synchronous assertion is not something the test controls.

**Keep-alive branch — `wizard-accordion.tsx:162-184.`** When a step id appears in
`keepAliveStepIds`, the content is not conditional at all:

```tsx
{/* Always-mounted content: visible when active, hidden when not */}
<div className={isActive ? 'border-t border-border' : 'hidden'}>
  {renderContent(step.id)}
</div>
```

Here a presence assertion is not merely early — it is **unconditionally true**, forever, for any
step that has rendered once. The `AnimatePresence` above it at `:165-179` animates an empty
wrapper; the content at `:181-183` never unmounts. No mutation to any state can make
`toBeInTheDocument()` false on that subtree.

`keepAliveStepIds` is declared at `:22`, defaults to `[]` at `:38`, and is consumed at `:53`. It has
**zero callers in the tree today** — the wizard that used it (`ContentWizard`) has been removed, and
both live consumers omit the prop: `PipelineStepper.tsx:358-364` and
`StoryWizard.tsx:997-1005`. So every current step takes the normal branch, and the keep-alive branch
is a loaded gun rather than an active hazard. That is the part worth writing down: a presence
assertion authored today against the normal branch **silently becomes permanently-true** the day
someone adds that step's id to `keepAliveStepIds` — a one-line prop change, in a different file,
made for a state-persistence reason that has nothing to do with tests, with no failing test to
announce what it just did.

### The fix: assert on a signal the animation does not own

The header is rendered as a *sibling* of the animated block — `:75-159` for the header, `:161-202`
for the expandable content. Nothing wraps it in `AnimatePresence`, so it re-renders synchronously
with `isActive` and has no exit lifetime of its own. That structural fact is what makes the fix
work.

And the header carries a signal that is a direct function of the state being pinned
(`wizard-accordion.tsx:123-131`):

```tsx
{!isActive && isCompleted && selectionSummaries[step.id] ? (
  <p …>{selectionSummaries[step.id]}</p>
) : !isActive ? (
  <p …>{step.description}</p>
) : null}
```

Both arms are gated on `!isActive`; the active arm is `null`. A step's description (or its summary)
renders **only while that step is inactive**. So the Master description being *absent* is
synchronous, semantic proof that Master is the active step — and an out-of-range index makes every
step inactive, which brings all three descriptions back.

The shipped assertion set
(`__tests__/components/mission-control/OnboardingFlow.test.tsx:266-272`) is three parts, and each
one closes a hole the other two leave open:

```js
// 1. The discriminating signal: absent iff Master is active.
expect(screen.queryByText(/Sample \+ interview .* Definitive lens/)).not.toBeInTheDocument()
// 2. Positive control from the same rendering path, so (1) cannot go unfalsifiable.
expect(screen.getByText(/Generate from 3\+ writing samples/)).toBeInTheDocument()
// 3. Content still rendered, and exactly once — no lingering duplicate.
expect(screen.getAllByTestId('master-step-stub')).toHaveLength(1)
```

The positive control is not decoration. A `not.toBeInTheDocument()` on a string that never renders
anywhere passes forever — the description text lives in `PIPELINE_STEPS`
(`PipelineStepper.tsx:43,53`), so a copy edit, a regex typo, or a future `selectionSummaries` prop
would each turn assertion 1 into a tautology with nothing on the line to show it. Pairing it with a
sibling description that **must** be present means the pair only holds when the header is really
rendering descriptions and really omitting Master's.

Assertion 3 covers the direction the other two cannot see. A wrongful advance blanks the card, but a
different regression — a duplicated render, an exiting clone that never leaves — adds a node rather
than removing one, and both `getByText` assertions stay green through it. `getAllByTestId(…)
.toHaveLength(1)` is the count that notices.

Verified after the fix: the same M6 mutation now reddens this exact test under `-t` isolation.

### How to choose a discriminating signal

This is the reusable part. Presence is a *bad default* observable, and the substitution is
mechanical:

1. **Name the state, not the artifact.** Write down the proposition the test exists to pin — here,
   "Master is the active step" — before choosing anything to query. "The stub is rendered" is an
   artifact; it is downstream of the proposition and, as this case shows, not uniquely downstream of
   it.
2. **Ask who owns the observable's lifetime.** If anything other than the state under test can keep
   the node alive or kill it — an exit transition, a virtualizer's overscan window, a cache, a
   portal host, a `hidden` class — presence is not a function of your state and cannot report on it.
   Read the component and find out; do not infer it from a green run.
3. **Prefer an observable rendered outside the animated subtree.** In `wizard-accordion.tsx` the
   header is that place, and it is not a lucky accident: headers, badges, `aria-*` attributes,
   `data-*` attributes and container class names are typically computed straight from state and
   mounted unconditionally. `data-definitive-set` on the Master stub
   (`OnboardingFlow.test.tsx:52`) is the same shape and is what the sibling tests at `:231`/`:236`
   use.
4. **Check the signal's domain.** It must have at least two values reachable in this test, and you
   must be able to say which input produces each. Presence in a keep-alive tree has one value. An
   assertion whose observable has a one-element domain is not weak — it is not an assertion.
5. **Prefer semantic to incidental.** A rendered string whose conditional *is* the state (the
   inactive-only description) beats a class name, which beats presence. Class names change under
   restyling; the conditional will not change without the behaviour changing.
6. **Pair every negative with a positive control from the same path**, so the absence half cannot
   quietly become unfalsifiable.
7. **Count when the wrong state adds rather than removes.**
8. **Prove it.** Mutate the single line that sets the state and confirm *this* test reddens, in
   isolation (`npx vitest run <file> -t "<test name>"`). A file-level red proves only that the file
   contains some test that binds.

Two near-miss fixes are worth ruling out explicitly, because both look like the right idea:

- **`toBeVisible()` instead of `toBeInTheDocument()`.** It fixes the keep-alive branch — jest-dom's
  visibility check sees `display: none` from the `hidden` class. It does **not** fix the normal
  branch: an exiting node is fully visible when the exit begins, and whether the transition has
  progressed far enough to trip any visibility-sensitive property by the time the next line runs is
  a race with the animation clock. That converts a silent false pass into a nondeterministic one,
  which is an improvement in kind and a defect in its own right. Note the related asymmetry in the
  queries themselves: `getByRole` filters on the accessibility tree, so it excludes
  `display: none` content by default, while `getByTestId` and `getByText` do not.
- **`waitForElementToBeRemoved` / `await waitFor(() => expect(…).not.toBeInTheDocument())`.** This
  couples the test to animation timing, and in the keep-alive branch it can never pass — it becomes
  a five-second timeout in a suite of 5,000-odd tests.

Neither substitutes for the real move, which is to stop asking the animated subtree a question it
is built not to answer.

### One caveat on this specific signal

The description arm at `:127-131` is the *fallback*. A completed, inactive step whose id has an
entry in `selectionSummaries` renders the summary instead (`:123-126`). `PipelineStepper` passes no
`selectionSummaries` at `:358-364`, so the summary arm is unreachable from `OnboardingFlow` and
every inactive step shows its description — but `StoryWizard` **does** pass it (`:1001`). Anyone
reusing this signal in a `StoryWizard` test is choosing a string that changes meaning depending on
completion state. The generalizable half is "assert on the header"; the specific string is
consumer-dependent, and assertion 2 above is what would catch the drift.

## Why This Matters

A test that cannot fail is worse than no test. It occupies the slot where coverage would go, it
reads as coverage in review, and it is quoted as coverage in a PR body — so the next person to touch
the behaviour is told it is protected. This one had a name that stated the exact regression
(`promotion advances nothing`), which is the strongest possible signal to a reader that the case is
handled.

What makes this class hard to spot by reading is that nothing on the line is wrong. The query is
correct, the matcher is correct, the element genuinely is in the document, and the test is green for
a true reason. The defect is a *relationship* — between the observable and the state — and it lives
in a different file from the assertion. No amount of careful reading of the test finds it; you have
to go read what the component does with `isActive`.

It also decays in the wrong direction. The keep-alive branch means a correct-today presence
assertion becomes permanently vacuous through an edit nobody would think to review as a test change.
That is the same hazard shape this repo keeps paying for — a guard whose evidence the system itself
erases — arriving through a props default rather than through a data flow.

Against `CONCEPTS.md` **Vacuous guard**: this is an instance of enumerated cause #8 ("a check whose
expected value coincides with what the broken code also returns"), not a tenth cause — **do not bump
the count**. But #8's stated mechanism does not describe it. #8 continues "…so the input never
enters the path the check claims to exercise", which is a story about the input being rejected
upstream. Here the input enters the path, the wrongful advance runs, and the state genuinely
changes; the coincidence is that the *observable* is not a function of the state. That difference is
worth carrying, because the two have different fixes: #8-as-written is repaired by choosing an input
that reaches the path, whereas no input choice repairs this one — the observable itself has to
change. Read #8's first clause as the cause and this document as one of its mechanisms.

## When to Apply

- Writing any assertion about presence, absence, or count immediately after a state change in a tree
  that uses `AnimatePresence`, `motion/react`, React Transition Group, or any exit animation.
- Testing a component that keeps children mounted while hiding them — a `hidden`/`display:none`
  class, `aria-hidden`, `inert`, `<details>`, a closed `<dialog>`, or a Suspense boundary holding
  previous children through a transition.
- Testing anything virtualized (`react-window`, TanStack Virtual): presence there is a function of
  scroll position and overscan, not of your data.
- Testing anything portalled: the inverse error — `within(container)` finds nothing while the user
  plainly sees it.
- Reviewing a test whose name states a specific regression but whose assertion is a bare
  `toBeInTheDocument()`.
- Before adding a step id to `keepAliveStepIds`: grep the affected component's tests for presence
  assertions first, because that one-line prop change is what turns them vacuous.

## Examples

### Before — passes under the mutation it names

```js
render(<OnboardingFlow {...flowProps({ masterLensDefinitiveSet: false })} />)
promoteFromMasterStep()
expect(screen.getByTestId('master-step-stub')).toBeInTheDocument()
```

Mutation: re-add `setCurrentStepIndex(stepIndexById('guideline'))` to the promotion handler at
`PipelineStepper.tsx:338-346`. `findIndex` returns `-1`, every step goes inactive, the card blanks —
and this assertion stays green, because `AnimatePresence` (`wizard-accordion.tsx:187-201`) has not
finished unmounting the panel the moment the assertion runs.

### After — `OnboardingFlow.test.tsx:266-272`

```js
expect(screen.queryByText(/Sample \+ interview .* Definitive lens/)).not.toBeInTheDocument()
expect(screen.getByText(/Generate from 3\+ writing samples/)).toBeInTheDocument()
expect(screen.getAllByTestId('master-step-stub')).toHaveLength(1)
```

Under the same mutation **assertion 1 fires**: every step becomes inactive, so Master's description
comes back. That is the one that pins the regression, and it is the one the old assertion could not
express. The other two are not redundant and are not expected to fire here — they cover directions
assertion 1 is blind to. Assertion 2 fails if the header stops rendering descriptions at all, which
is what would silently turn assertion 1 into a tautology; assertion 3 fails if a duplicate or a
lingering exiting clone appears, which adds a node rather than removing one. Each of the three has a
reachable failing state; they just do not share one.

### The general substitution

| Question you are really asking | Bad observable | Good observable |
|---|---|---|
| Is this panel the active one? | panel content is in the DOM | a header element rendered only when inactive; a `data-*`/`aria-expanded` attribute on the container |
| Did this row leave the list? | row is absent | list length, or an id-keyed assertion on the rendered set |
| Is the dialog open? | dialog content is in the DOM | `getByRole('dialog')`, or `toBeVisible()` — both read the accessibility tree |
| Did the selection change? | new item is present | the attribute or class the selection drives, asserted on both the new and the old item |

The rule underneath all four rows: **assert on a signal that changes synchronously with the state you
are pinning, and prove the assertion has a reachable failing state.**

## Related

- [`a-mutation-probe-must-vouch-for-the-tree-it-measured.md`](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
  — the same test, from the instrument's side. Its Failure 2 is why this vacuity survived a
  mutation probe; this document is why the assertion was vacuous. Read together for the full
  account of PR #519's round-2 finding.
- [`structural-test-guards-that-match-the-import-not-the-call.md`](structural-test-guards-that-match-the-import-not-the-call.md)
  — the corpus's main vacuity writeup. Same family: a check bound to something adjacent to what it
  claims to measure.
- [`../ui-bugs/wizard-back-nav-keepalive-generation-state.md`](../ui-bugs/wizard-back-nav-keepalive-generation-state.md)
  — the same component from the runtime side: `WizardAccordion` unmounts inactive steps, which is
  what `keepAliveStepIds` exists to prevent and why in-flight generation dies with a step change.
  It also records that the prop has never been switched on. The testing consequence documented here
  is one of the costs of switching it on, and belongs in view of anyone who does.
- [`../ui-bugs/react-accordion-unmount-aborting-async-content-generation.md`](../ui-bugs/react-accordion-unmount-aborting-async-content-generation.md)
  — archived/superseded, and the same component from the opposite direction: there the unmount was
  too eager and destroyed in-flight work; here the deferred unmount defeats an assertion.
- `CONCEPTS.md` — **Vacuous guard** (cause #8, see above), **Mutation probe**, **Blind channel**.
- PR [#519](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/519), merged as `87e1562d`.
