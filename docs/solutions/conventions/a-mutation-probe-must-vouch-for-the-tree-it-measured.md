---
title: "A mutation probe must vouch for the tree it measured and the test that caught it — a restore step and an exit code are not evidence"
date: "2026-08-06"
category: "conventions"
module: "__tests__/components/mission-control/OnboardingFlow.test.tsx, src/lib/clients/use-editorial-guideline-actions.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
applies_when:
  - "running a manual mutation probe against code that carries uncommitted review fixes"
  - "restoring a mutated file with `git checkout --` rather than from a copy taken before the mutation"
  - "deciding a mutation was caught from the test runner's exit code rather than from which test failed"
  - "running a suite or a probe while another agent, watcher, or background job can touch the same working tree"
  - "about to write `proven non-vacuous by mutation` where a future reader will trust it"
symptoms:
  - "every mutation after the first reports a surviving guard, because the restore step reverted the code under test to HEAD"
  - "a mutation script aborts with `substring not found` because its anchor line no longer exists in an already-reverted file"
  - "a mutation is recorded as caught by the intended test, when a sibling test in the same file is what actually failed"
  - "a background suite reports failing files that vanish on a clean re-run, matching another process's live mutation"
tags:
  - "mutation-testing"
  - "mutation-probe"
  - "vacuous-guard"
  - "harness-integrity"
  - "git-checkout"
  - "test-isolation"
  - "shared-worktree"
related_components:
  - "development_workflow"
  - "code_review"
---

# A mutation probe must vouch for the tree it measured and the test that caught it

## Context

The **Mutation probe** is this repo's house check that a guard is not vacuous, and "proven
non-vacuous by mutation" is the evidence a reviewer is expected to produce before claiming a new
test bites. During the two-round review of PR [#519](https://github.com/A47-AI/a47-newsroom-platform-andre/pull/519)
(merged as `87e1562d`) I wrote a small bash harness to do that against the R36 onboarding work:
mutate a source file, run vitest, restore, print GREEN or RED.

It produced confident, specific, wrong readings — twice, for two independent reasons. Both times
the wrongness surfaced by accident rather than through anything the harness did. A third
contamination of the same family came from running a full suite while another agent mutated the
same worktree.

`CONCEPTS.md` already contained the principles that would have prevented both. Its **Mutation
probe** entry said "the bar is isolation, not redness," and that a probe "asserts two things before
it believes its own verdict: that the source actually changed, and that the run actually reported
checks." The failures below are what those sentences look like when the instrument is built without
them. The entry now asserts four things rather than two — this session added the shape neither of
the original pair catches: a probe can satisfy both and still be measuring the wrong tree.

The lesson generalizes past vitest, to anything that mutates a working tree and reads back a binary
pass/fail.

## Guidance

### 1. Restore from a copy, not from git

`git checkout -- <path>` restores from the index, which for uncommitted work means HEAD. During a
PR review the code under test is *usually* uncommitted — it is the fix you just wrote. So a
git-based restore deletes exactly the thing being measured, and every subsequent mutation reads
green, correctly, because the fix genuinely is not there any more.

The house convention across four prior review sessions in this repo is `cp`-based, and it exists
for precisely this reason (session history):

```bash
cp "$FILE" /tmp/backup.$$        # before the first mutation
# ...mutate, run, read...
cp /tmp/backup.$$ "$FILE"        # restore — indifferent to commit state
```

The recipe itself is not new — it sits in two prior writeups' code blocks
([`structural-test-guards…:126-129`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md),
[`a-gate-proven-non-vacuous…:379-380`](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)).
What was never written down is the *reason*, and that `git checkout` is the alternative to rule out.
A recipe copied without its rationale is a convention only until someone reaches for a command that
looks equivalent. It is the default because it works on committed and uncommitted trees alike.

If you do use a git-based restore, commit first and make the harness refuse a dirty tree:

```bash
[ -z "$(git status --porcelain)" ] || { echo "ABORT: tree is dirty; commit before mutating" >&2; exit 1; }
```

**A mutation that cannot find its own anchor text must abort the run.** In this session's second
occurrence the mutation script raised `AssertionError: substring not found` and the harness carried
on into a vitest run whose result was then read as a measurement. "I could not find the line I was
about to change" is the instrument reporting that the tree is not what you think it is — it is the
`CONCEPTS.md` "source actually changed" assertion firing, and it must stop the run rather than
degrade into a no-op mutation scored as a survivor.

### 2. Decide RED by the name of the test that failed

A non-zero exit code proves that *something* in the invoked file failed. It does not prove the test
you meant to exercise failed. A sibling failing for its own unrelated reasons turns the suite red
and masks a genuinely vacuous intended test — and the harness will print RED next to the intended
test's name, because that name is a string you supplied, not something it observed.

Assert the name:

```bash
check() {
  local label="$1"; shift; local expect="$1"; shift
  npx vitest run "$@" >/tmp/mut.out 2>&1
  if [ $? -eq 0 ]; then
    echo "  $label -> GREEN  *** VACUOUS: nothing caught this ***"
  elif grep -qF "$expect" /tmp/mut.out; then
    echo "  $label -> RED    caught by: $expect"
  else
    echo "  $label -> RED    *** but NOT by the intended test ***"
  fi
}
```

The stronger form removes the ambiguity: pass `-t "<intended test name>"` so only the intended test
can turn the suite red. Use it whenever the claim you are about to record is about a specific test
rather than about a file.

```bash
npx vitest run path/to/file.test.tsx -t "leaves the Master step rendered and navigable afterwards"
```

The output then carries its own proof of isolation — `Tests  1 passed | 13 skipped (14)` is
unambiguous where a file-level red is not. This is the same discipline the repo already applies to
CI: prove a red is inherited by diffing the failing test *names* against a baseline, never the
counts or the exit status (session history).

### 3. One mutable tree, one mutator

A working tree is shared mutable state. Two processes mutating and reading it concurrently — a
background suite run and a reviewer subagent doing its own probes — produce readings neither can
trust, and the failures look real because they *are* real: the tree did contain that mutation at
that moment. Serialize, or give the second process its own worktree. Prior sessions ran
`git status --porcelain` after a subagent finished mutating, specifically to check for residue
before trusting anything it reported (session history).

### 4. Say what the reading licenses

A GREEN licenses one sentence: "with this file in this state, nothing in the selected set failed."
Whether the file was in the state you believe, and whether the thing that failed was the thing you
named, are separate questions the probe answers only if you make it.

The most common over-claim made from a green is a causal one. A suite that is green and
mutation-proven still carries no evidence about *which production path* produces the state its
fixtures construct — see
[`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md).

## Why This Matters

Non-vacuity claims are load-bearing here. They go into PR bodies, review verdicts, and this corpus,
where later work treats them as settled. A harness that lies produces a durable false record: a test
recorded as "proven to bite" that does not, sitting in the suite looking like coverage.

Both failures were silent and confident, which is the property that matters. Failure 1 printed a
clean table of GREENs reading "these mutations are not caught," when the truth was "the code you are
testing is no longer in the tree." Failure 2 printed RED with the right label attached to the wrong
cause.

This is the same shape as
[`structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md),
one level up: there, a guard could not match its own target and so reported a safety property nobody
was checking. Here the instrument built to catch that class of defect has the same class of defect.
R36 originally carried both — a structural guard whose regex could not match its target, *and* the
harness bug that would have hidden it. Review caught the guard; the harness bug outlived it by a
round. (Both are fixed on `main`: the merged guard's patterns are asserted against their own
fixture at `__tests__/components/mission-control/OnboardingFlow.test.tsx:492-493`.)

It is not a first offence. In the PR #517 review a `git checkout` reverted uncommitted fix work
mid-session; that time a stash happened to be holding it and the agent caught the mistake
immediately (session history). Same command, same mechanism, caught by luck. Twice is a convention
that needs writing down.

The instrument being wrong is strictly worse than having no instrument, because the whole point of
running it is to stop thinking about the question afterwards.

## When to Apply

- Any time you mutate a working tree and read back a pass/fail — vitest, pytest, a linter, a build,
  a curl against a locally patched server.
- Before writing "proven non-vacuous by mutation" anywhere a future reader will trust it.
- When results surprise you in the *convenient* direction, or when a run of them points the same
  way. A block of same-direction results is a symptom of instrument fault, not a finding.
- When any harness step reports it could not find what it was looking for.
- Whenever a second agent, watcher, or background suite has access to the same worktree.

## Examples

### Failure 1 — restore-to-HEAD wiped the code under test

The restore step, as originally written:

```bash
restore() { git checkout -- "$STEPPER" "$FLOW" "$HOOK" "$GUARD_TEST"; }
```

The fixes were uncommitted, so the first `restore()` after the first mutation reverted them:

```
M0 baseline            GREEN     <- correct, fixes present
M1 old vacuous regex   GREEN     <- WRONG, should be RED
M2 re-add local latch  GREEN     <- WRONG, should be RED
M3 delete sync effect  RED
...
M6 advance to -1       GREEN     <- WRONG
```

Every GREEN after M1 measured the pre-fix baseline. The tell in the second occurrence was cleaner:
`AssertionError: substring not found` from the mutation script, because the anchor line it was about
to patch no longer existed.

The mutations themselves were sound and are what a reader should copy. M1 restores the pre-fix
vacuous regex over the R36 structural guard; M2 re-adds a locally held latch to `PipelineStepper.tsx`;
M3 deletes the prop-transition sync at `src/lib/clients/use-editorial-guideline-actions.ts:182-198`,
whose forward-only condition at `:187` is
`key !== seededVersionRef.current.key && rank > seededVersionRef.current.rank`; M6 re-adds the removed
`setCurrentStepIndex(stepIndexById('guideline'))`, where the `findIndex` at `PipelineStepper.tsx:199-200`
now returns `-1`. None of them told me anything, because none was applied to the tree I believed I
was measuring.

### Failure 2 — RED attributed to the wrong test

The decision logic was the exit code, with the intended test's name printed from a separate grep:

```bash
run() { if npx vitest run "$@" >/tmp/mut.out 2>&1; then echo "GREEN"; else echo "RED"; fi; }
...
run __tests__/components/mission-control/OnboardingFlow.test.tsx
grep -o "leaves the Master step rendered and navigable afterwards" /tmp/mut.out | head -1
```

For M6 this printed RED next to `leaves the Master step rendered and navigable afterwards`, so I
recorded that test as non-vacuous. A round-2 reviewer disputed it. Re-running the same mutation
under `-t` isolation settled it:

```
=== M6, targeted at the navigable test ONLY ===
 Tests  1 passed | 13 skipped (14)          <- the "intended" test PASSES under the mutation
--- and the sibling master-card test under the same mutation ---
 × promotion unlocks the Master card too — not just the guideline
 Tests  1 failed | 13 skipped (14)          <- a DIFFERENT test caught it
```

The intended test at `__tests__/components/mission-control/OnboardingFlow.test.tsx:295` was
genuinely vacuous; its sibling at `:277` was failing for its own reasons and reddening the file.
*Why* it was vacuous is a separate lesson, written up in
[`a-presence-assertion-cannot-tell-active-from-animating-out.md`](../best-practices/a-presence-assertion-cannot-tell-active-from-animating-out.md)
— `wizard-accordion.tsx:185-199` wraps step content in `AnimatePresence`, so a step that just went
inactive stays mounted through its exit animation and `toBeInTheDocument()` cannot tell "active"
from "animating out." What matters here is that a file-level exit code could not distinguish the two
tests, and the label printed was a string I had supplied rather than a fact observed.

The closest prior instance in this corpus is PR #514's spike gate, where two mutations reported zero
failures and were read as "the gate is vacuous." The real cause was an eagerly built `checks` array:
one throwing check aborted the run before anything printed, and a grep for `FAIL` counted zero
(session history). Different mechanism, identical shape — a coarse survivorship signal read as a
clean result from a run that never finished.

### Failure 3 — two mutators, one tree

A background `npx vitest run` was started while a reviewer subagent mutated the same working tree for
its own probes. The suite reported 5 failing files, including my own new test, with an assertion
failure matching the subagent's live mutation exactly. Re-run on the clean tree: 458 files, 5350
tests, 0 failures. Nothing was broken; the instrument was reading someone else's experiment.

### What a fixed probe produces

The tree is known-good at start, a missing anchor aborts, and a RED names the test that produced it
— or says out loud that it could not.

The same discipline belongs inside the tests, not only around them. The R36 structural guard ships
with a checked-in fixture of the source it is supposed to reject
(`__tests__/components/mission-control/OnboardingFlow.test.tsx:445-472`) and a test asserting the
patterns match that fixture (`:489-494`) before the real guard at `:496` asserts they do not match
`PipelineStepper.tsx`. Without the fixture, a pattern matching nothing at all passes just as
happily — which is how R36 first shipped it.

## Related

- [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — closest sibling, and the same framing: a mutation verdict, once declared, can itself be wrong.
  Its four mechanisms all live inside the checks and fixtures being tested; these two live in the
  driver's own git and exit-code plumbing.
- [`a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`](a-harness-that-mirrors-production-inherits-the-bug-it-measures.md)
  — the prior "audit the instrument" writeup; there the harness copied a production bug into itself.
- [`gate-evidence-must-be-about-the-exact-thing-being-gated.md`](gate-evidence-must-be-about-the-exact-thing-being-gated.md)
  — Failure 2 is that rule applied to a harness verifying itself: a non-zero exit code is evidence
  about a different thing.
- [`structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the corpus's main vacuity writeup. The numbered taxonomy itself lives in `CONCEPTS.md`
  **Vacuous guard**; these two failures are a different axis (probe reliability, not guard vacuity)
  and are deliberately not filed there as a tenth cause.
- [`a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md`](../best-practices/a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md)
  — the same "a measurement's substrate must be frozen first" principle, applied to a cache rather
  than a working tree.
- [`zsh-scalar-no-wordsplit-vitest-silent-no-test-files.md`](../test-failures/zsh-scalar-no-wordsplit-vitest-silent-no-test-files.md)
  — a prior case of a wrapping exit code masking vitest's true result.
- [`reviewing-fix-commits-finds-defects-the-fixer-introduced.md`](../workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md)
  — the discipline that actually caught Failure 2: a second round re-reviewing the first round's fix.
- `CONCEPTS.md` — **Mutation probe** and **Vacuous guard**.
