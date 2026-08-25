---
title: "An optimistic close runs the component's own cleanup, so every branch after the await is unreachable"
date: 2026-08-23
category: ui-bugs
module: "src/components/ai-voice/VoiceCloneSheet.tsx"
problem_type: ui_bug
component: frontend_stimulus
symptoms:
  - "A failed voice-clone creation showed the user nothing — no inline error, no locked sample, no Retry button. submit() closed the sheet before awaiting, and the post-await setError() sat behind a guard the close had already falsified"
  - "The locked-sample UI and the Retry button could never render on any path: resetSheet() nulls retainedAttemptRef and calls setRetainedAttempt(null), so retainedAttempt was always null by the time the response landed"
  - "About 60 lines of safeFailure messaging and RetainedAttempt retry machinery were unreachable dead code that type-checked clean, linted clean, and read as correct"
  - "The AMBIGUOUS_RESULT copy instructs the user to retry safely with the same clone ID — naming a control that could never appear"
  - "The one test covering the path asserted the wipe was correct, and the file sat at 29 failed / 15 passed of 44 from a missing AudioContext stub, so nobody had ever watched it go green"
root_cause: async_timing
resolution_type: code_fix
severity: high
framework_version: "next 16.2.6, react 19.2.0"
related_components:
  - "src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx"
  - "src/components/ai-voice/VoiceStudio.tsx"
  - "src/lib/audio/browser-pcm-wav.ts"
tags:
  - react-lifecycle
  - optimistic-close
  - cleanup-effect
  - unreachable-branch
  - request-epoch
  - ai-voice
  - vacuous-test
  - dead-code
---

# An optimistic close runs the component's own cleanup, so every branch after the await is unreachable

> **Caught in review, pre-merge.** `VoiceCloneSheet.tsx` is *new* in PR #660, so the broken version never shipped to `main` — the defect and its fix both live inside that PR's history, and `main` carries the fix. The symptoms below describe what the pre-fix code did, not a production incident.

## Problem

`VoiceCloneSheet` closes itself (`onOpenChange(false)`) before awaiting `POST /api/voices` so the studio stays usable during a slow provider call — but the parent flipping `open` to `false` fired the component's own `if (!open) resetSheet()` cleanup, which bumped `requestEpochRef` and nulled `retainedAttemptRef`. Every branch after the `await` was guarded on `requestEpoch === requestEpochRef.current && openRef.current`, so all of them were dead: **a failed voice-clone creation showed the user nothing** — no error, no locked sample, and no `Retry "name"` button, even though the ambiguity copy explicitly instructs the user to press it.

## Symptoms

- A voice clone that failed at the network level left a spinner card in the library reading *"Preparing your voice · Usually ready in under a minute."* (`src/components/ai-voice/VoiceLibrary.tsx:508-515`) that never resolved, with no error anywhere on screen.
- A definitive failure whose response body did **not** parse into a `StudioClonedVoice` made the optimistic card *vanish* — `handleCreateFinished` deletes the pending entry for any non-`ambiguous` outcome (`src/components/ai-voice/VoiceStudio.tsx:451-458`), and with no real row to replace it the card simply disappeared, again with no error. (A validation 422 is *not* this case: `failResponse` attaches a voice body to it, so the library does report that one.)
- The `AMBIGUOUS_RESULT` copy (`src/components/ai-voice/VoiceCloneSheet.tsx:81`) reads: *"We could not confirm the result. Retry safely with the same clone ID, or keep the creating card for updates."* The control it names could never render.
- Roughly 60 lines of `safeFailure()` messaging (`VoiceCloneSheet.tsx:119-181`) and the whole `RetainedAttempt` machinery — the locked `SampleReview` (`:762`, `:888-893`), the disabled language/transcript inputs (`:773`, `:798`), and the `Retry "…" — 2 credits` button label (`:854`) — were unreachable dead code. Type-checking and linting were clean; nothing flagged it.
- The one test that walked this path asserted the wipe was correct (see below), and the whole test file was **29 failed / 15 passed of 44** — so nobody had ever watched it go green.

## What Didn't Work

**"Close early — the library reports the outcome."** This was not a careless assumption; it is true for the common case, which is exactly what made it survive review. `VoiceStudio` implements a genuine three-callback handoff:

- `handleCreateStarted` (`VoiceStudio.tsx:416-427`) puts an optimistic "creating" card in the library keyed by the browser-generated `clone_id`.
- `handleCreated` (`:429-449`) merges the API's `StudioClonedVoice` into `clones` — *including failed rows*.
- `handleCreateFinished` (`:451-465`) tells the library to replace, remove, or keep polling the card, then refreshes credits and voices.

And `VoiceLibrary` really does render a failure: a destructive-styled `failureReason` / `failureCopy` block (`VoiceLibrary.tsx:575-578`) plus a live-region announcement *"…could not be created"* (`:212-213`). So the sheet's own error UI looks redundant.

It is redundant only when the response body parses into a `StudioClonedVoice`. There are exactly two conditions under which it never does, and the library then has nothing to report from:

1. **`fetch` rejects** (connection dropped mid-upload). No body at all, so `onCreated` never fires and no library row is ever created.
2. **A non-2xx whose body does not parse.** `isStudioClonedVoice()` rejects it, `safeVoice` is `null`, and the outcome is decided from the status code alone. Again no library row.

Which of the two *symptoms* the publisher gets is then decided by the outcome, not by the condition. An **ambiguous** outcome keeps the optimistic card (`VoiceStudio.tsx:452`), leaving a spinner that will never resolve. A **definitive** one deletes it (`:451-458`), and with no real row to take its place the card silently disappears. Note the boundary: a definitive failure that *does* carry a parseable body — a validation 422, the common case — is reported properly by the library's destructive failure block (`VoiceLibrary.tsx:575-578`). The gap is the unparseable body, not the definitive outcome.

**The test pinned the bug as the spec.** The covering test was named `reports a late network ambiguity and reopens with clean state`, and after the failure it asserted the reopened sheet showed an empty voice name and no sample:

```tsx
await user.click(screen.getByRole('button', { name: 'Open clone sheet' }))
expect(screen.getByLabelText(/voice name/i)).toHaveValue('')
expect(screen.queryByText(/maya\.mp3/i)).not.toBeInTheDocument()
```

That "clean state" *was* the wipe. The assertion described the defect accurately and called it correct, so a passing run would have certified the bug — the test name is the entire argument, and "clean state" sounds like a virtue.

**And it never even ran.** `vitest.setup.ts` stubs `matchMedia`, `IntersectionObserver`, `ResizeObserver`, `getClientRects` and `getBoundingClientRect` — but no audio APIs. The test file stubbed `MediaRecorder` and `Audio` and not `AudioContext`, which `browser-pcm-wav` uses to decode *every* sample, uploaded or recorded (`src/lib/audio/browser-pcm-wav.ts:50-53`). Pre-fix the decoder called a bare `new AudioContext()`, so in jsdom every path past sample selection threw `ReferenceError: AudioContext is not defined`, was caught by `selectUpload`, and rendered as an error on step 2 — the review step never appeared. Reproduced at the pre-fix commit: `Tests 29 failed | 15 passed (44)`. At the current tree: `Tests 45 passed (45)`.

## Solution

Fixed in **PR #660** (`shiwei/voice-studio`, merged to `main` 2026-08-23). `VoiceCloneSheet.tsx` is *new* in that PR, so the broken version never shipped to `main` — the defect and its fix both live inside the PR's history, and the fix is what `main` carries.

Three parts.

**1. A close that lands while a create is in flight must not reset.**

```tsx
// before
useEffect(() => {
  if (!open) resetSheet()
}, [open, resetSheet])

// after — VoiceCloneSheet.tsx:284-292
useEffect(() => {
  // A close that lands WHILE a create is in flight must not reset. `submit()` closes the sheet
  // optimistically so the studio stays usable, and resetting here would bump `requestEpochRef` and
  // null `retainedAttemptRef` — which is what made every failure branch in `submit()` unreachable…
  if (!open && !submittingRef.current) resetSheet()
}, [open, resetSheet])
```

A deliberate user close (Escape, backdrop, the close button) does not go through this effect first — Radix routes it to `handleOpenChange` (`:324-327`), which calls `resetSheet()` unconditionally before propagating. Cancelling still cancels, and because `resetSheet()` bumps the epoch (`:271`), an in-flight request whose user cancelled will not reopen the sheet later.

**2. `submit()` stops resetting mid-`try`.** Resetting inside the `try` would bump the very epoch the rest of the function still guards on. Intent is recorded in two flags and acted on in `finally` (`:577-580`, `:618-644`):

```tsx
// before — inside try
if (response.ok && safeVoice?.status === 'ready') {
  outcome = 'created'
  if (requestEpoch === requestEpochRef.current && openRef.current) resetCapture()
  return
}
// …
if (requestEpoch === requestEpochRef.current && openRef.current) setError(failure.message)

// after
let clearSheetOnFinish = false
let reopenSheetOnFinish = false
// …
if (response.ok && (safeVoice?.status === 'ready' || safeVoice?.status === 'registering')) {
  outcome = 'created'
  clearSheetOnFinish = requestEpoch === requestEpochRef.current
  return
}
const failure = safeFailure(response.status, safeVoice)
outcome = failure.outcome
if (requestEpoch === requestEpochRef.current && mountedRef.current) {
  setError(failure.message)
  reopenSheetOnFinish = true
}
```

Note the guard change: `openRef.current` → `mountedRef.current`. "Is the sheet visible" was never the right question for a post-await state write; "is this still the current attempt" (epoch) and "can I still call setState" (mounted) are.

**3. On failure the sheet reopens itself** with the error and the same-id Retry (`:631-642`):

```tsx
if (mountedRef.current) {
  if (clearSheetOnFinish) {
    resetSheet()                       // library owns the clone now; next open starts fresh
  } else if (reopenSheetOnFinish && !openRef.current) {
    failureReopenRef.current = true
    onOpenChange(true)
  }
}
```

That reopen exposed a **second-order bug**: it re-triggered the "opening" effect, whose `setName(initialName)` blanked the typed name, so the button rendered `Create "" — 2 credits`. Fixed with a one-shot ref so a self-triggered reopen is not treated as a fresh open (`:220-221`, `:294-305`):

```tsx
useEffect(() => {
  const opening = open && !wasOpenRef.current
  wasOpenRef.current = open
  if (!opening) return
  if (failureReopenRef.current) {
    failureReopenRef.current = false
    return
  }
  setName(initialName)
}, [initialName, open])
```

**Semantics deliberately preserved** (`:621-627`): an **ambiguous** outcome *keeps* the retained attempt — the sample stays locked and the retry reuses the same `clone_id`, which is precisely what makes the retry safe (no double charge, no orphan clone). A **definitive** failure *releases* it — the user may need a different sample or more credits, so the sample unlocks and the next try gets a fresh clone id and a `Create` (not `Retry`) button.

**Tests.** `AudioContext` is now stubbed (`src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx:24-50`, `:161`) with a documented fake whose reported duration is settable per test. The stale test was replaced with two:

- `reopens itself after a late network ambiguity and offers a same-id Retry` (`:646`) — asserts the dialog is gone after submit, comes back on its own, shows the alert, that **Remove sample is `toBeDisabled()` rather than absent**, and that the retry's `clone_id` equals the original.
- `reopens with an unlocked sample after a definitive failure so a different sample can be chosen` (`:673`).

File goes 45/45.

## Why This Works

The root cause is a **cycle through the parent**. The child asks the parent to close it; the parent owns `open`; the new `open={false}` comes back down as a prop; the child's own cleanup effect fires on it. From inside `submit()` it looks like a fire-and-forget call, but `onOpenChange(false)` is effectively a synchronous-ish call into the component's own teardown. The teardown then invalidates the two things the rest of `submit()` needs — the epoch it will compare against and the retained attempt the retry UI renders from — so the post-await code is running in a component that has already decided this attempt is over.

Adding `&& !submittingRef.current` makes the cleanup answer the right question. `open === false` conflates two different events: *the user cancelled* and *the sheet stepped out of the way of its own request*. Only the first should destroy state. The flag distinguishes them at the one place the distinction matters, and the user's cancel path (`handleOpenChange`) keeps its unconditional reset, so nothing is weakened.

Deferring the reset/reopen to `finally` works for the same reason in miniature: `resetSheet()` bumps `requestEpochRef`, so calling it inside the `try` would make every subsequent `requestEpoch === requestEpochRef.current` check false — the fix would have reproduced the bug one scope down. Recording intent in a local and acting once, after all the epoch comparisons are done, removes the ordering hazard entirely.

And reopening closes the loop the optimistic close opened. The close was a bet that some other surface would report the outcome. For the three cases where no surface can (no body, unparseable body, deleted optimistic card), the sheet takes the report back.

## Prevention

**The generalized detection heuristic.** *A component that closes or unmounts itself before an async result lands must be checked against its own `!open` / unmount cleanup, because that cleanup can erase the state every post-await branch depends on.* Concretely, for any component:

1. Find self-initiated closes: `rg -n "onOpenChange\(false\)|setOpen\(false\)|onClose\(\)" src/components`.
2. For each hit that sits **before an `await` in the same function**, open the file and find its `useEffect(() => { if (!open) … })` and its unmount cleanup. List every ref and state setter those touch.
3. Intersect that list with every identifier read *after* the `await`. **A non-empty intersection is a dead branch**, not a race — it fires every time, not occasionally.

**Name what a post-await guard is actually asking.** Three questions get conflated into one condition:

| Question | Correct guard | Wrong to use for |
|---|---|---|
| Is this still the current attempt? | epoch compare (`requestEpoch === requestEpochRef.current`) | — |
| Can I still call `setState`? | `mountedRef.current` | — |
| Is the UI visible? | `openRef.current` | **never** a precondition for recording a result |

`openRef.current` in a post-await guard inside a function that itself closes the sheet is always a bug. Grep for it during review.

**Never reset inside the `try` of a function whose later branches compare the epoch that reset bumps.** Set an intent flag; act in `finally`.

**Keep programmatic and user-initiated closes on separate paths.** Route the user's close through the library's `onOpenChange` handler (unconditional reset — cancelling means cancelling) and mark the programmatic one with an in-flight flag the cleanup effect checks. Mark a self-triggered *reopen* the same way (`failureReopenRef`), or "opening" effects will treat a continuation as a fresh start and clobber user input.

**Review test names as claims about the user, not about the code.** A test asserting *"clean state"*, *"resets"*, or *"starts fresh"* **after a failure** is asserting that the user loses their work. Cross-check it against the failure copy the product actually shows: `AMBIGUOUS_RESULT` promised a same-id Retry, so the test should have asserted that control exists. When state is meant to be *locked*, assert `toBeDisabled()` — asserting a control is absent cannot distinguish "locked" from "wiped".

**A test is not evidence until you have seen the file green.** Run `npx vitest run <file> --maxWorkers=4` and read the pass/fail counts before citing any assertion in it. This file sat at 29/44 red; every claim about what its assertions proved was worthless. A mass failure that looks unrelated to the feature under test (here: a missing `AudioContext` global surfacing as "sample rejected" on step 2) is the usual cause — check that new browser APIs used anywhere in the component's path have a jsdom stub, since `vitest.setup.ts` only covers `matchMedia`, `IntersectionObserver`, `ResizeObserver`, `getClientRects` and `getBoundingClientRect`.

**When a fake and the real value can disagree, make them disagree.** The replacement recording test sets the wall-clock timer to 30s and the decoder to 12s so a regression that submits `elapsedRef` instead of the decoded duration cannot pass. Equal fixtures hide substitution bugs.

## Related Issues

**The same mechanism, one step away:**

- [`wizard-back-nav-keepalive-generation-state.md`](wizard-back-nav-keepalive-generation-state.md) — the nearest twin, and the reason this one is worth a separate entry. There a *parent* unmounts the child, taking its refs with it. Here the component is never unmounted: it stays mounted and wipes its own state through a controlled `open` prop it asked the parent to flip. That is strictly harder to see, because the component looks alive the whole time, and that doc's remedy ("lift state above the unmount boundary") has no analogue — there is no boundary to lift above.
- [`../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md`](../conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md) — the general rule, previously stated only in server terms (cron reaper, database stamps): never guard on evidence the transition you are detecting destroys. This is its first client-side instance. `openRef.current` is exactly such evidence — `submit()` destroys it itself.
- [`../logic-errors/frame-picker-silent-drop-memory-leak-race-condition.md`](../logic-errors/frame-picker-silent-drop-memory-leak-race-condition.md) — prior instance of a silent drop and an unreachable branch found together in one React component.

**Proving code is reachable, not merely present:**

- [`../conventions/a-read-site-is-not-a-live-caller.md`](../conventions/a-read-site-is-not-a-live-caller.md) — the repo's standard for this. The ~60 lines here were present, correct, styled, and copy-written; none of that made them reachable.
- [`../conventions/a-registered-rule-is-not-a-rule-that-can-act.md`](../conventions/a-registered-rule-is-not-a-rule-that-can-act.md) — same class: declared is not capable.

**Why the test did not save us:**

- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md) — the repo's test-vacuity census. This case is a **new mechanism**: every mechanism catalogued there describes a check that *fails to catch* a defect. This one describes a check that **defends** one. The expectation was read off the implementation rather than off a requirement, so the test binds tightly, mutation testing *certifies* it, and every structural check passes. The tell is a test name that editorialises the defect as a virtue — here, "clean state".
- [`../workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md`](../workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md) — the same erosion at file scope rather than branch scope: one missing jsdom stub kept a whole file red long enough that nobody read its assertions as claims any more.
- [`../test-failures/stale-test-asserted-reverted-postgrest-400-behavior.md`](../test-failures/stale-test-asserted-reverted-postgrest-400-behavior.md) — the mirror case, where the production code was right and the long-red test was wrong. Read together, the rule is: when a red test and the code disagree, establish which is authoritative before believing either.
- [`../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md`](../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md) — the nearest React-testing neighbour, and why the replacement test asserts `toBeDisabled()` rather than absence: an absence assertion cannot distinguish "locked" from "wiped".

**Provenance:** PR #660 (`shiwei/voice-studio`), merged to `main` on 2026-08-23. No GitHub issue was filed — the defect was found and fixed during pre-merge review, so this document is its only record.
