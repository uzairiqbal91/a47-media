---
title: "A module-absence probe needs a runtime specifier and a control — a literal dynamic import fails file collection, and a rejection alone proves nothing"
date: "2026-08-21"
category: "conventions"
module: "src/lib/agent/__tests__/auto-approve-removed.test.ts, vitest.config.ts"
problem_type: "convention"
component: "testing_framework"
severity: "high"
symptoms:
  - "`Failed to resolve import \"@/lib/…\" from \"…test.ts\". Does the file exist?` with `Plugin: vite:import-analysis`"
  - "Vitest reports `Test Files 1 failed (1)` / `Tests no tests` — a red that reads like a broken suite, not a failing assertion"
  - "every sibling test in the same file silently stops running, and the run summary never names them"
  - "an absence probe that is green forever because its specifier is misspelled and rejects unconditionally"
root_cause: "test_isolation"
resolution_type: "test_fix"
applies_when:
  - "a deletion is the fix, and the guard against its return is 'the module must not exist'"
  - "writing `await expect(import('…')).rejects.toThrow()` anywhere under Vitest/Vite"
  - "replacing an export-surface assertion (which needs the module) with an absence assertion (which needs it gone)"
  - "a test file mixes one absence probe with sibling tests that must keep running"
  - "a plan or review note asserts a runtime behaviour of the test runner that nobody executed"
related_components:
  - testing_framework
  - development_workflow
tags:
  - vacuous-guard
  - non-vacuity-probe
  - dynamic-import
  - vite-import-analysis
  - vitest
  - module-absence
  - eng-365
  - eng-267
---

# A module-absence probe needs a runtime specifier and a control

## Context

ENG-365 (PR **#622**, squash-merged to `main` as `a9ea79f2` on 2026-08-20) deleted
`src/lib/agent/confidence-scorer.ts`. The file no longer exists in the tree.

That deletion orphaned a guard. The ENG-267 test file
`src/lib/agent/__tests__/auto-approve-removed.test.ts` exists to prove the auto-approve bypass stays
dead, and it used to do that by asserting the scorer's export surface — which requires importing the
scorer. With the scorer gone, the assertion had to invert: the guard is now *the module is not there*.

Inverting it is two lines. Both lines have a trap.

## Guidance

### 1. Hold the specifier in a variable. Never write it as a literal

Vite's `vite:import-analysis` plugin rewrites import specifiers at **transform** time, before any test
body runs. A literal specifier is therefore resolved while the file is being compiled, not while your
assertion is awaiting a promise. If the target is missing, the transform errors and the whole test
**file** fails to collect — `.rejects.toThrow()` is never reached, because the code containing it was
never produced.

A variable defeats this: `vite:import-analysis` cannot statically resolve a non-literal specifier, so
it leaves the call alone, the module runner resolves it at runtime through the same `@` alias, and the
import rejects the way the assertion expects.

### 2. Resolve a module that DOES exist through the same machinery first

A rejection on its own is not evidence of absence. A *mistyped* specifier rejects too — and rejects
forever, including after someone recreates the deleted file. That probe is green in every world, which
is the definition of a vacuous guard. The control turns "this rejected" into "this rejected *because
the module is absent*, and this machinery does resolve real modules."

### 3. Prove non-vacuity by mutation in both directions, and check the siblings survived

Recreate the deleted file with a stub export and watch the probe go red; delete it again and watch it
go green. The second half is the one people skip, and it is the half that catches a misspelling. Then
confirm the sibling tests in the same file still ran in **both** states — that is precisely the
property the literal form destroys.

## Why This Matters

The literal form does not fail loudly in a way that points at itself. Vitest prints
`Test Files 1 failed (1)` and `Tests no tests`, and the error text is a build error about resolution.
Read quickly, it looks like the suite is broken — and the natural next move is to "fix" it by deleting
or weakening the probe.

The collateral damage is worse than the probe. `auto-approve-removed.test.ts` carries two other guards
that have nothing to do with module resolution: one proving a stored `agent_config` blob cannot smuggle
`autoApproveEnabled` / `autoApproveThreshold` back through the schema
(`auto-approve-removed.test.ts:82-97`), and one pinning the durable finalize update payload to exactly
`{ review_status: 'pending_review' }` (`auto-approve-removed.test.ts:99-145`). A transform-time failure
takes both down with it, silently — they are not reported as failed, they are reported as not existing.

This is the **inverted twin** of the runner-level vacuity the repo already documents. There, a batch
aborts and the missing checks read as silent success. Here the batch aborts loudly, and the redness is
attributed to the wrong thing. Both remove the evidence rather than falsifying it; only the sign of the
signal differs, and the loud one is arguably more dangerous because it invites a fix aimed at the
messenger.

And the mechanism was asserted the *other way* in a document marked review-verified. The ENG-365 plan's
U3 execution note says:

> (Verified during review: under this repo's Vitest 4.1.5 and `@` → `./src` alias,
> `await expect(import('@/lib/agent/confidence-scorer')).rejects.toThrow()` rejects at runtime rather
> than failing file collection, so sibling tests in the same file still run.)

That is wrong. It survived review because it is plausible, specific, and phrased as an observation. A
claim about how the test runner behaves is cheap to actually run — and the word "verified" in a plan is
not the same as a run.

## When to Apply

Reach for this whenever the guard for a deletion is "the module must not exist", under any
Vite-transformed test setup. Observed here on **Vitest 4.1.5** (`package.json:129`) with **Vite 8.1.0**
resolved transitively (Vitest 4 drives Vite's own `vite/module-runner` rather than the separate
`vite-node` package, which is absent from `node_modules`), and `@` → `./src`
(`vitest.config.ts:36-38`).

Two adjacent repo facts worth carrying:

- This repo has **two test trees** — `vitest.config.ts:21` includes both
  `__tests__/**/*.{test,spec}.{ts,tsx}` and `src/**/*.{test,spec}.{ts,tsx}`. Running
  `npx vitest run src/…` covers only the second. The full gate is `npm run test:run`
  (`package.json:15`), which is plain `vitest run`.
- Prefer a module-absence probe over a source grep when the deleted file's own docblock contained the
  words a grep would search for. That is exactly why ENG-267 chose this shape, and the test says so at
  `auto-approve-removed.test.ts:13-19`.

## Examples

**The failing form** — reproduced against the current tree on 2026-08-21 by dropping a throwaway test
file into `src/lib/agent/__tests__/` with a passing sibling test above it:

```ts
await expect(import('@/lib/agent/confidence-scorer')).rejects.toThrow()
```

```
FAIL  src/lib/agent/__tests__/zz-tmp-literal-probe.test.ts
Error: Failed to resolve import "@/lib/agent/confidence-scorer" from
  "src/lib/agent/__tests__/zz-tmp-literal-probe.test.ts". Does the file exist?
  Plugin: vite:import-analysis
 ❯ normalizeUrl node_modules/vite/dist/node/chunks/node.js:26975:18

 Test Files  1 failed (1)
      Tests  no tests
```

The passing sibling never ran. `Tests no tests` is the tell.

**The shipped form** — `auto-approve-removed.test.ts:75-79`, control first:

```ts
const control = '@/lib/agent/graphic-queued-honesty'
await expect(import(control)).resolves.toBeDefined()

const specifier = '@/lib/agent/confidence-scorer'
await expect(import(specifier)).rejects.toThrow()
```

`src/lib/agent/graphic-queued-honesty.ts` is a real module in the tree, imported by the same alias, so
`resolves.toBeDefined()` licenses the reading of the line below it. The comment at
`auto-approve-removed.test.ts:67-74` states both traps at the point of use, including "The specifier is
held in a variable ON PURPOSE."

Non-vacuity was proven by mutation both ways during ENG-365 — recreating the file with a stub export
reds the probe, deleting it again greens it — and the sibling tests kept running in both states.
`npx vitest run src/lib/agent/__tests__/auto-approve-removed.test.ts` reports
`Test Files 1 passed (1)` / `Tests 3 passed (3)`: the probe **and** its two siblings.

Note also what the file deliberately does not swallow. A `try { await import(x) } catch {}` would pass
whether the module resolved or not — the same defect as the mistyped specifier, reached from the other
side.

## Related

- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md)
  — why a source grep was rejected as this guard: a matcher that has to dodge its own subject. It is
  what forced the module-absence shape in the first place.
- [`a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md`](a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md)
  — mutation-testing a guard once is not a permanent certificate.
- [`a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`](a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md)
  — the same shape one level up: a probe that can only ever produce one outcome cannot discriminate,
  whether that outcome is "insert succeeded" or "import rejected".
- [`a-mutation-probe-must-vouch-for-the-tree-it-measured.md`](a-mutation-probe-must-vouch-for-the-tree-it-measured.md)
  — a probe reading exit status cannot tell the predicted test from a sibling, and a transform-time
  collection failure reds every sibling at once.
- [`verify-a-provider-fix-by-replaying-the-failed-payload-twice.md`](verify-a-provider-fix-by-replaying-the-failed-payload-twice.md)
  — the external-dependency form of the same discipline. This one is its internal inverse: resolve
  something that *does* exist to prove the probe's machinery works.
- [`an-optional-declaration-still-passes-the-field-through.md`](an-optional-declaration-still-passes-the-field-through.md)
  — same PR, same commit, same test file. Its mutation table cites this probe and its control; this doc
  is the mechanism behind them.
- [`../workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md`](../workflow-issues/reviewing-fix-commits-finds-defects-the-fixer-introduced.md)
  — already records "zero-collected is not a red assertion" from a different cause (an exhaustive
  `vi.mock` factory missing a new export). This is that rule's second known cause.
- [`../test-failures/zsh-scalar-no-wordsplit-vitest-silent-no-test-files.md`](../test-failures/zsh-scalar-no-wordsplit-vitest-silent-no-test-files.md)
  — the other "Vitest ran fewer tests than you think" doc. There zero files collected and read
  **green**; here one file fails collection and reads **red for the wrong reason**.
- [`../best-practices/structural-test-guards-that-match-the-import-not-the-call.md`](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the repo's census of vacuity mechanisms; "a rejection with no resolving control" belongs in it.
