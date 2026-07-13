---
title: "A unit test kept failing because it asserted behavior that a fix had already reverted — and its mock modeled the wrong PostgREST chain terminal"
date: 2026-07-13
module: mission-control
problem_type: test_failure
component: testing_framework
severity: medium
symptoms:
  - "__tests__/app/mission-control/page-filter.test.ts: 2 of 7 tests fail (AssertionError: expected \"vi.fn()\" to be called with [ 'archived_at', null ], Number of calls: 0)"
  - "The other failing test: expected the returned workspaces to have length 2 but got 0 (every workspace filtered out)"
  - "Production code is correct and shipped; only the test is red, and it had been red across many commits"
root_cause: wrong_api
resolution_type: test_fix
related_components:
  - "__tests__/app/mission-control/page-filter.test.ts"
  - "src/lib/clients/staff-client-list.ts"
  - "src/app/mission-control/page.tsx"
tags:
  - vitest
  - postgrest
  - supabase
  - mock-chain
  - thenable
  - stale-test
  - mission-control
  - git-archaeology
---

# A stale test asserted reverted 400-bug behavior, and its mock awaited the wrong chain link

## Problem
Two tests in `__tests__/app/mission-control/page-filter.test.ts` failed for a long time even though the production code they cover was correct. The test was asserting behavior that a prior fix had **deliberately removed**, and — after a later refactor — its Supabase mock modeled the wrong point in the query chain, so the mocked data never resolved.

## Symptoms
- `expected "vi.fn()" to be called with arguments: [ 'archived_at', null ] — Number of calls: 0` (the test expected a `.is('archived_at', null)` call that no longer happens).
- A sibling test expected `2` workspaces but received `0` — the definitive-lens gate returned an empty set, so every workspace was filtered out.
- The failures were **pre-existing**: they reproduced identically on a clean checkout with all local changes stashed, i.e. they were not caused by the branch under review.

## What Didn't Work
- **Assuming a code regression.** The natural first instinct — "the mission-control filter is broken" — was wrong. The page and its helper were correct; only the test was stale. Reading the failing assertions alone (`.is` never called, `0` workspaces) *looks* like a code bug and would lead to "fixing" correct production code.

## Root cause (found by git archaeology)
Three commits, none of which touched the test, left it asserting a behavior that had been reverted:

1. `e8a7bd60` added a "defensive" `.is('archived_at', null)` filter to the `lens_versions` definitive-lens gate in **both** the page and this test (the test's mock made `.is(...)` the chain *terminal* that resolved the lens data).
2. `db8a22bf` (`fix(mission-control): drop nonexistent lens_versions.archived_at filter`) removed that filter from the page — **`lens_versions` has no `archived_at` column**, so PostgREST returned HTTP 400 and the swallowed error emptied the gate ("silently passed nobody"). It did **not** update the test. (The production side of this 400 is documented in [`../integration-issues/mission-control-clients-definitive-lens-visibility.md`](../integration-issues/mission-control-clients-definitive-lens-visibility.md).)
3. `e9f9439c` then extracted the gate into `getDefinitiveLensIds()` (`src/lib/clients/staff-client-list.ts`).

The corrected query ends on the third `.eq(...)` and is then **awaited** — no `.is(...)` call (`src/lib/clients/staff-client-list.ts:22-27`):

```ts
const { error, data } = await client
  .from('lens_versions')
  .select('lens_id')
  .in('lens_id', lensIds)
  .eq('lens_type', 'master')
  .eq('is_definitive', true)
  .eq('is_current', true)   // <- terminal; the builder is awaited here, no .is()
```

But the test's mock only resolved the lens rows inside a `.is()` implementation. A PostgREST query builder is **thenable** — `await`ing the builder after `.eq()` runs its `then`, and `.eq()` returns `this` (chainable, not a promise). So with the real query the mock's `.is()` terminal never fired, `getDefinitiveLensIds` saw `data: undefined → [] `, and every workspace was filtered out.

## Solution (test-only — `test_fix`)
Model the mock the way PostgREST actually resolves, and stop asserting the reverted behavior. Now on `main` via PR #298 (`__tests__/app/mission-control/page-filter.test.ts`):

- Make the `lens_versions` chain object **thenable** so `await` resolves it after the `.eq()` discriminators (matching the real await point):

```ts
const lensVersionsChain = {
  select: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),            // chainable, returns `this`
  is: vi.fn().mockReturnThis(),            // present only to catch a regression (see below)
  then: (resolve, reject) =>
    Promise.resolve(lensVersionsTerminal()).then(resolve, reject),
}
```

- Drop the stale assertion (`expect(lensVersionsChain.is).toHaveBeenCalledWith('archived_at', null)`).
- Add a **negative** assertion that locks the revert in place — re-adding the 400-causing filter now fails the test loudly instead of silently:

```ts
expect(lensVersionsChain.is).not.toHaveBeenCalled()
```

Result: the full suite goes green (was 2 failing).

## Why This Works
- The mock now resolves at the same point the code awaits (the builder itself), so `getDefinitiveLensIds` receives the fixture rows and the gate passes the expected workspaces.
- The test now asserts the *current* contract (three `.eq()` discriminators, no `archived_at`) and actively guards the revert, rather than encoding the bug that was fixed.

## Prevention
- **Before "fixing" code for a red test, ask whether the test is stale.** A test asserting that a specific call *is* made (`.is('archived_at', null)`) is asserting an implementation detail that a later fix can legitimately delete. `git log -S'archived_at' -- <path>` / `git log --oneline -- <test-file>` quickly reveals whether the assertion outlived the behavior. Symptoms that *look* like a code bug (`0` results, "not called") are often a mock modeling the wrong thing.
- **Model query builders by how they resolve, not by a specific chain method.** Supabase/PostgREST builders are thenable and are consumed with `await` after an arbitrary number of chained filters — the terminal is the `await`, not any single method. Give the mock chain object a `then` (or return a resolved value from the last realistic call) instead of hanging the resolution on one method like `.is()`/`.order()`; otherwise a harmless reorder or a dropped filter silently breaks the mock.
- **When a fix reverts a behavior, add a negative assertion, not just a deletion.** `expect(chain.is).not.toHaveBeenCalled()` turns "we removed the `archived_at` filter" into an enforced invariant, so the 400-causing filter can't quietly return.
- **Verify a failure is pre-existing before attributing it to your change.** Stash local changes (or check out the base) and re-run the one test file — a failure that reproduces on the clean base is out-of-scope for the current work and belongs in its own fix.
