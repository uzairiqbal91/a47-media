---
title: "Each stacked unit's focused test run was blind to the other's: a pinned count broke, and the fix hand-states the list rather than deriving it"
date: 2026-08-13
category: test-failures
module: ai-videos model picker (ModelTabSelector + the AI_VIDEO_MODELS registry)
problem_type: test_failure
component: testing_framework
severity: medium
symptoms:
  - "ModelTabSelector.test.tsx > switches between visible Seedance 2.0 variants fails: expected [ <button …(3)></button>, …(3) ] to have a length of 3 but got 4"
  - "Both stacked units report green — PR #547 claims 85 focused Vitest tests passed, PR #565 claims 118 focused ENG-289 tests passed"
  - "npx tsc --noEmit and npm run build both pass; nothing outside the test file surfaces the break"
  - "The failure appears only under a full npx vitest run on the merged branch, never in either unit's own selection"
  - "The broken test names no file in either diff — it asserts a count derived from a registry the other unit extended"
root_cause: missing_workflow_step
resolution_type: test_fix
related_components:
  - "__tests__/components/ai-videos/ModelTabSelector.test.tsx"
  - "src/components/ai-videos/ModelTabSelector.tsx"
  - "src/lib/ai/ai-video-models.ts"
  - development_workflow
tags:
  - vitest
  - stacked-pr
  - focused-test-selection
  - brittle-assertion
  - shared-registry
  - ai-videos
  - seedance
  - red-main
---

# Each stacked unit's focused test run was blind to the other's: a pinned count broke, and the fix hand-states the list rather than deriving it

## Problem

PR #565 stacked two units in one branch — ENG-260 (Seedance 2.0 Fast/Mini plus 2.0 Standard at 1080p, originally PR #547, closed as superseded) and ENG-289 (Seedance 2.5, a new token-metered video model) — and shipped a red test, because ENG-260 pinned the video-model picker to exactly three Seedance version buttons while ENG-289 added a fourth. Each unit had been verified with a test selection scoped to itself, so neither author's run ever loaded the other unit's test file, and the failure only appeared when the whole Vitest suite ran.

## Symptoms

- One test file red on the branch: `__tests__/components/ai-videos/ModelTabSelector.test.tsx`, test `switches between visible Seedance 2.0 variants`.

  ```
  AssertionError: expected [ <button …(3)></button>, …(3) ] to have a length of 3 but got 4
  - Expected  3
  + Received  4
  ```

- The assertion named nothing about Seedance. It reported a cardinality mismatch — `4 != 3` — with no indication of which variant had appeared, which is the whole content of the change.
- The failure was reachable only through the full suite. Both units' own focused runs were green, `npx tsc --noEmit` was green, and `npm run build` was green.
- The red was caused, not inherited: the failing test **name** did not exist on `main` before the merge. `git show cf698d6c^1:__tests__/components/ai-videos/ModelTabSelector.test.tsx` lists ten `it(` blocks and none of them is the Seedance-variant test; ENG-260's commit `95aece43` introduced it on the branch.
- A second failure in the same full-suite run was environmental and unrelated: `src/app/api/content-feed/[id]/rewrite-selection/route.test.ts > no file outside the pinned allowlist reaches the route` returned 8 paths against a 4-entry allowlist (`route.test.ts:342-347`). The four extras all began `.claude/worktrees/pr-564/` — a leftover git worktree from an earlier review, sitting in the repo root at the time (since removed, so this failure no longer reproduces; the mechanism below is what to recognise). The guard walks from `process.cwd()` (`route.test.ts:359-376`) and its `IGNORED_DIRS` set (`route.test.ts:355`) covers `node_modules`, `.next`, `.git`, `dist`, `build`, `coverage`, `design-ref`, `.vercel` — not `.claude`. PR #565 touches zero content-feed files.

## What Didn't Work

Every check a careful reviewer would actually run on this branch passes.

- **Per-unit focused test selection — and the two test files that share a basename.** PR #547's body claims "85 focused Vitest tests passed after rebase"; PR #565's claims "118 focused ENG-289 tests passed" and "Final two affected test files: 10/10 passed". Both statements are true and both are blind here, in the worst possible way. ENG-289 *did* touch the picker, and *did* add a test for it — but a **colocated** one: `src/components/ai-videos/ModelTabSelector.test.tsx`, created by commit `2b37c6f3`, whose entire content is `it('marks the Seedance 2.5 version as hot', …)`. This repo carries two test files with that same basename — one beside the component, one under `__tests__/` — so a path-scoped selection over the files ENG-289 touched loads the colocated twin, runs it, reports green, and never opens the `__tests__/` copy holding the count. ENG-260's own run *did* include the `__tests__/` copy, but it ran before the 2.5 commit existed, when three buttons was the correct answer.
- **Reading the diff for coupling.** The ENG-289 diff *does* contain a `ModelTabSelector.test.tsx`, which is worse than containing none: at a glance it reads as "the picker's test came along with the picker change". The assertion that actually broke is in the other file, and it is coupled through data rather than through code — the component holds `const MODEL_GROUPS = getVisibleModelGroups()` (`src/components/ai-videos/ModelTabSelector.tsx:20`) and renders one version button per distinct visible version string (`:176-203`), so registering a row in `src/lib/ai/ai-video-models.ts` (`:191-194` for `seedance-2-5`, `:887` for its `version: '2.5'` presentation entry) changes an assertion that shares no import path and no identifier with the diff.
- **`npx tsc --noEmit`.** The assertion is `toHaveLength(3)` over `HTMLElement[]`. The array's type is identical whether it holds three elements or four; cardinality is not in the type system. The registry addition is likewise type-valid.
- **`npm run build`.** The build compiles the component; it never renders the picker and never executes a test. A component that renders one extra button is a perfectly buildable component.
- **Trusting the PR bodies' test counts.** "85 focused" and "118 focused" read like breadth, but they are *selections*, not the suite — and this repo's PR bodies have been wrong in both directions before. Only `npx vitest run` with no path argument surfaced it: 6,396 tests **as reported on the merge tip `156338f0`**. That figure is a reading, not a standing number — the suite grows with every merge, so reproduce it by checking out the tip rather than comparing against today's count.

## Solution

Fixed in commit `156338f0` (PR #565), pushed to the PR branch **before** merge, so `main` was never red.

Before (`95aece43`, ENG-260):

```js
it('switches between visible Seedance 2.0 variants', () => {
  const onSelect = vi.fn()
  render(<ModelTabSelector selectedModel="seedance-2-0" onSelect={onSelect} />)

  const versions = screen.getByLabelText('Video model version')
  expect(within(versions).getAllByRole('button')).toHaveLength(3)
  fireEvent.click(within(versions).getByRole('button', { name: '2.0 Mini' }))

  expect(onSelect).toHaveBeenCalledWith('seedance-2-0-mini')
})
```

After (`__tests__/components/ai-videos/ModelTabSelector.test.tsx:113-126`):

```js
it('switches between visible Seedance variants', () => {
  const onSelect = vi.fn()
  render(<ModelTabSelector selectedModel="seedance-2-0" onSelect={onSelect} />)

  // Spelled out rather than derived from the registry: the component reads the same registry,
  // so a derived expectation would still pass if a paid variant silently vanished from the
  // picker. Adding or retiring a Seedance variant is meant to fail here and be re-stated.
  const versions = screen.getByLabelText('Video model version')
  expect(within(versions).getAllByRole('button').map(b => b.textContent))
    .toEqual(['2.0', '2.0 Fast', '2.0 Mini', '2.5'])
  fireEvent.click(within(versions).getByRole('button', { name: '2.0 Mini' }))

  expect(onSelect).toHaveBeenCalledWith('seedance-2-0-mini')
})
```

The test name lost its `2.0` too — it now covers every visible Seedance variant, not one generation of them.

## Why This Works

**Count versus label.** Both forms fail when a variant is added — the guard is equally strict either way. The difference is entirely in what the failure *says*. `expected … to have a length of 3 but got 4` tells you a number moved and leaves you to open the registry and diff it by hand. `expected [ '2.0', '2.0 Fast', '2.0 Mini' ] to deeply equal [ '2.0', '2.0 Fast', '2.0 Mini', '2.5' ]` names the variant, and in that form the reviewer's next action is obvious: confirm 2.5 belongs in the picker, then re-state the list. A guard that fires without naming its referent costs an investigation every time it fires; the labels make the assertion self-describing at the moment it matters.

**Why the expectation is hand-written and not derived.** The tempting cleanup is `expect(buttons).toEqual(getVisibleModelGroups().find(g => g.family === 'seedance').variants.map(v => v.version))`. That would be vacuous. `ModelTabSelector.tsx:20` calls `getVisibleModelGroups()` — the same function — and renders `variant.version` for each entry (`:199`). Deriving the expectation from that source means the test compares the registry against itself, so it passes for *any* registry content, including one where a paid variant has silently dropped out of the picker: `getVisibleModelGroups()` skips entries flagged `hidden` (`src/lib/ai/ai-video-models.ts:923-943`), so flipping a live model to hidden would shrink both the picker and the derived expectation in lockstep and the test would stay green while a billable model became unreachable in the UI. The hand-stated list is the only independent statement of what the picker is supposed to offer. Its maintenance cost — one line to update per variant added or retired — is the guard, not a tax on it.

**That claim was mutation-tested, not assumed.** Adding `hidden: true as const` to the `seedance-2-5` registry entry — the exact "a paid variant silently leaves the picker" scenario — turns the test red with `expected [ '2.0', '2.0 Fast', '2.0 Mini' ] to deeply equal [ Array(4) ]`, and the file returns to 11/11 passing once the mutation is reverted. The guard binds in the direction it claims to. (Mutation applied to committed, merged code and reverted immediately; never mutation-test uncommitted work, because a failed revert is indistinguishable from your own edit.)

**Registry membership and picker visibility are two independent things** (session history). An earlier session probing this registry for "which Seedance options would a user actually see" concluded that `Seedance 2.0 Fast` was hidden from the picker while still being a registry entry — true then, and no longer true, since ENG-260 removed that flag in this very branch (today's hidden entries are `seedance-1-5` and the three `happyhorse-1.0-*` models; a stale comment at `ai-video-models.ts:947` still calls 2.0 Fast hidden). That is the point rather than a footnote: a `toHaveLength(N)` over rendered buttons is coupled to *both* registry membership and the visibility filter, so it cannot distinguish a variant being added from a variant being un-hidden — and ENG-260 did both at once. A label list distinguishes them.

## Prevention

**1. Stacked PRs get one full-suite run of the combined branch, not two focused runs.** The rule that failed here is "verify the unit you wrote". When a branch carries two units, each unit's focused selection is a *different* selection, and the intersection — a test owned by unit A that unit B's data change breaks — is in neither. Before merging any branch that carries more than one unit, run `npx vitest run` with no path filter on the merged tip. Treat the PR body's "N focused tests passed" as a statement about a subset, never about the suite.

**2. For repo-wide scan guards, read the EXTRA entries before you read the code.** When a guard like `rewrite-selection`'s allowlist check reports more paths than allowed, diff the actual list against the expected one and look at the surplus entries first. If they share a single path prefix, that prefix is the finding — here, four extras all under `.claude/worktrees/pr-564/`, a leftover worktree inside the scan root, on a PR that touches no content-feed file. Debugging the route instead would have burned an hour on code that was never involved. The durable fix is to clean up review worktrees when done (`git worktree remove`). Adding `.claude` to `IGNORED_DIRS` at `route.test.ts:355` also works but is the *dangerous* direction, since widening an ignore list is how a guard stops looking at a place a real caller could live.

**3. The CI gate exists on paper but produced no signal on this PR — the local full-suite run is currently the only real gate.** `.github/workflows/unit.yml` runs `npm run test:run` (`package.json:15` → `vitest run`, the whole suite) on any pull request touching `src/**` or `__tests__/**` — which PR #565 does. It would have caught this. It didn't, for two verified reasons:

   - `gh run list --branch feat/seedance-2-5` returns an empty list: no workflow run was ever created for the PR branch.
   - The post-merge `unit` run on `main` (run `31673552140`, 2026-08-13) reports `conclusion: failure` with `jobs[0].steps: []` — the job never started. That is the GitHub Actions billing-block signature, and all four workflows (`unit`, `integration`, `static-guards`, `migrations-fresh-replay`) show it on that same push.

   So: do not treat a red or absent Actions check on this repo as evidence about the code, and equally do not treat the workflow's *existence* as coverage. Until Actions runs again, "the suite passed" means someone ran `npx vitest run` locally on the merge tip and said so. When triaging any red here, first check `steps=0` (job never started, environmental) versus a real step failure, then diff the failing test **names** against `main` — an inherited red has a name that already exists on `main`; a caused red, as this one was, does not.

**4. When a registry drives a UI, pin the UI's rendered labels in one hand-written place.** Any test that asserts on a picker, tab strip, or menu built from a shared registry should state the expected labels literally. It converts "someone added a row" from a silent UI change into a named, one-line re-statement — and it keeps the assertion independent of the source it is judging.

**5. This fix repaired the instance and left the class — two identical counts survive in the same file.** `ModelTabSelector.test.tsx` still holds `expect(within(families).getAllByRole('option')).toHaveLength(5)` (line 14) and `expect(within(modes).getAllByRole('button')).toHaveLength(3)` (line 25). Registering a sixth model family, or a third mode on the Wan family, reproduces this failure exactly. Anything that enumerates the video roster moves as a set — the registry, the model-allowlist migration, and these assertions — so grep for the siblings of any count you change before calling it done (session history: a prior session found the same count asserted at four separate line numbers of one doc). Prose carries the same hazard in a subtler form: `CONCEPTS.md`'s *Vacuous guard* entry heads a list with a spelled-out total and then continues it across later paragraphs as "the ninth cause", "the tenth cause", so the total is only verifiable by reading the whole entry and the ordinals renumber if anything is inserted mid-list. It is currently correct — eight inline plus three continuations, totalling eleven — and it is worth re-counting rather than trusting, in either direction: a check that reads only the opening sentence concludes the count is wrong when it is right.

**6. Two test files sharing a basename is a trap worth avoiding outright.** `ModelTabSelector.test.tsx` exists twice — colocated at `src/components/ai-videos/` and under `__tests__/components/ai-videos/`. A path-scoped run, a reviewer skimming a file list, and a PR body all read the presence of *a* `ModelTabSelector.test.tsx` as coverage of the picker, when it may be the other one. Either colocate all of a component's tests or put them all under `__tests__/`, but do not let the same basename mean two things.

## Related Issues

- [`docs/solutions/conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md`](../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md) — its Rule 4 (if every needle derives from the source, a rename sails through the whole suite) is the reasoning behind hand-stating the version list here. Note the opposite detection story: those stale assertions failed **green**, this one failed **red**.
- [`docs/solutions/workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md`](../workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md) — prior art for this exact defect, recorded there as an aggravating detail rather than a rule: `EXPECTED_AGENT_TOOLS` went 17 → 20 while the stale 17-assertion sat in the same PR. This is its second occurrence.
- [`docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md`](../best-practices/deriving-from-a-constant-proves-provenance-not-truth.md) — names the principle that makes a registry-derived expectation vacuous: agreement with the source proves provenance, not correctness.
- [`docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md`](../integration-issues/happyhorse-1-0-video-models-ai-video-integration.md) — the prior "add a model variant" writeup for this same registry. It covers what production code a new variant invalidates; this doc adds the test assertions it invalidates. Its `MODEL_ORDER` / `MODEL_LABELS` checklist predates the family/version/mode restructure (#543) and is a refresh candidate.
- [`docs/solutions/logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md`](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md) — same shape in production code, but its prescription is "compare against a fresh derivation" where this one says "hand-state, do not derive". The two are not in conflict: derive when the checker reads a *different* source than the checked; hand-state when they would read the same one.
- Tracked in Linear as ENG-260 and ENG-289; no GitHub issue covers this defect.
