---
title: Vitest + Radix crash (useRef null) only inside a git worktree — absolute node_modules/node_modules symlink causes dual React instances
date: 2026-07-22
category: test-failures
module: test infrastructure (vitest / git worktree node_modules provisioning)
problem_type: test_failure
component: testing_framework
symptoms:
  - "Vitest crashes with `TypeError: Cannot read properties of null (reading 'useRef')` when rendering Radix UI components (e.g. `Dialog`), but ONLY inside a git worktree"
  - The identical commit passes 3/3 in the main checkout and is green in CI on the same SHA
  - Stack trace shows React resolved via a path that escapes the worktree root (`../../../node_modules/react/cjs/react.development.js`)
root_cause: incomplete_setup
resolution_type: environment_setup
severity: medium
related_components: [tooling, development_workflow]
tags: [git-worktree, node-modules, symlink, vitest, radix-ui, dual-react-instance, apfs-clonefile]
---

# Vitest + Radix crash (useRef null) only inside a git worktree — absolute node_modules/node_modules symlink causes dual React instances

## Problem

Running a Vitest suite that renders a Radix component (`@radix-ui/react-dialog`) inside a **git worktree** crashed on every test, while the identical commit passed cleanly in the main checkout and in CI. This produced a false-positive "the PR's new tests are broken" signal — two independent review subagents reproduced the crash inside the worktree and nearly filed it as a real defect against the PR before a main-checkout/CI comparison exposed it as an environment artifact.

## Symptoms

- `npx vitest run src/components/workspace/__tests__/live-feed-wiring.test.tsx` run inside the worktree: 3/3 tests fail with `TypeError: Cannot read properties of null (reading 'useRef')`.
- Stack trace bottoms out in `Module...useRef ../../../node_modules/react/cjs/react.development.js:1260:33`, called from `Dialog node_modules/@radix-ui/react-dialog/dist/index.mjs:32:28` — note the `../../../node_modules/react` path segment, which escapes the worktree directory entirely.
- All 3 failures are inside `@radix-ui/react-dialog` usage specifically.
- The exact same file, at the exact same commit (`414f76f9`), passes 3/3 in ~1s in the main checkout, and the CI Vitest check on that SHA is green.

## What Didn't Work

- Re-running the same test command repeatedly in the worktree — deterministic failure, not flaky.
- Suspecting the test/component code itself — the main checkout and CI both proved the code was never broken at this commit.
- A plain Node CJS resolution probe did **not** reproduce the divergence: `node -e "require.resolve('react', {paths:[...]})"` correctly resolved `react` to the worktree's own copy even before any fix was applied. This ruled out a general PATH/resolution misconfiguration and narrowed the problem to Vitest/Vite's ESM module resolution specifically, which was hopping through a symlink that CJS `require.resolve` did not follow the same way. (The exact resolver mode responsible was not pinned down — attribute the divergence to "the ESM resolution path used by vitest/vite," not to a specific named resolver function.)

## Solution

1. Inspect for a stray/absolute symlink inside the worktree's `node_modules`:
   ```bash
   find node_modules -maxdepth 2 -type l -exec ls -la {} \;
   ```
   This surfaced `node_modules/node_modules -> /Users/.../a47-newsroom-platform-andre/node_modules` — an **absolute, self-referential symlink** pointing at the main checkout's `node_modules`, not the worktree's own.

2. Repoint it to a relative self-link scoped to the worktree:
   ```bash
   ln -sfn . node_modules/node_modules
   ```

3. Re-run the identical failing command — now passes:
   ```bash
   npx vitest run src/components/workspace/__tests__/live-feed-wiring.test.tsx
   # 3/3 pass
   ```

## Why This Works

The main checkout's `node_modules` contains `node_modules/node_modules -> <absolute path to main checkout>/node_modules`, created around Jul 18 04:22 by unknown tooling. When `node_modules` was provisioned in the worktree via `cp -Rc` (APFS `clonefile` — a byte-exact copy-on-write clone), the clone preserved the symlink **verbatim, including its absolute target**. So the worktree's `node_modules/node_modules` still pointed at the *main checkout's* `node_modules`, not itself.

Any module resolution that hopped through that `node_modules/node_modules/react` segment landed on the main checkout's React instance instead of the worktree's own — a second, independent copy of `react` (byte-identical version, but a distinct module instance in memory). Radix's hooks executed against one React instance while `react-dom` rendered with the other. `ReactCurrentOwner` (or the equivalent internal singleton) was `null` in the mismatched instance, so the first hook call inside `Dialog` threw `Cannot read properties of null (reading 'useRef')`. This is the classic dual-React-instance failure mode — normally caused by version mismatches or bad bundler dedup — except here both copies were the *same* react 19 build; the split was purely a path-resolution artifact of the stray symlink.

The plain CJS `require.resolve` probe resolved correctly because Node's CJS resolver evidently did not take the same hop through `node_modules/node_modules` that Vitest/Vite's ESM resolution did — which is why the bug only manifested inside the test runner (and would be expected to manifest in any other ESM-aware tooling walking the same directory tree), not in a bare `node -e` sanity check.

Repointing the symlink to `ln -sfn . node_modules/node_modules` makes it a relative self-reference that resolves to the worktree's own `node_modules`, eliminating the cross-checkout hop and collapsing back to a single React instance.

## Prevention

- **Apply this exact fix in any worktree of this repo** immediately after `node_modules` is provisioned into it (whether by copy or otherwise):
  ```bash
  ln -sfn . node_modules/node_modules
  ```
- **Generalizable rule**: after provisioning `node_modules` in a *new* worktree (via `cp`, `rsync`, clonefile, or similar copy of an existing `node_modules`), check for absolute symlinks that may have been carried over unchanged:
  ```bash
  find node_modules -maxdepth 2 -type l
  ```
  Any symlink whose target is an absolute path pointing outside the current worktree is suspect and should be repointed relative to the worktree before running tests.
- **Diagnostic heuristic**: a test (or build) that fails locally but is green in CI and in the main checkout at the same commit is a strong signal to suspect the *environment* before the code — especially for symptoms matching a dual-instance/singleton-null crash (React, but the same class of bug applies to any library with module-scoped singletons). Confirm via a main-checkout re-run of the exact same command before treating a worktree-only failure as a real defect; this exact step is what defused two near-miss false-positive review findings in this session.
- **Alternative that avoids the hazard structurally** (session history): symlink the WHOLE `node_modules` directory from the main checkout into the worktree (`ln -s <main>/node_modules node_modules`) instead of copying it — one physical tree, so no internal symlink can strand a second instance. Proven for vitest/tsc in a prior PR-review session; note project memory reports a fully-symlinked `node_modules` breaks Turbopack dev in this repo (dev runs `--webpack` regardless), so prefer copy-or-`npm ci` when the worktree must run the dev server.
- **Ready-to-paste worktree provisioning checklist** for this repo:
  ```bash
  # 1. Get node_modules into the new worktree (pick one)
  cp -Rc ../main-checkout/node_modules node_modules   # fast APFS clone, OR
  npm ci                                              # clean install, no symlink carry-over risk

  # 2. Always check for and fix stray absolute symlinks after a copy-based provision
  find node_modules -maxdepth 2 -type l -exec ls -la {} \;
  ln -sfn . node_modules/node_modules   # only if node_modules/node_modules exists

  # 3. Smoke test before trusting any other result in this worktree
  npx vitest run <one known-green test file>
  ```
  `npm ci` sidesteps this specific hazard entirely since it never copies existing symlinks, at the cost of a full reinstall.

### Related but distinct hazards (session/memory context, not independently verified in this investigation)

- The same absolute-symlink problem is reported to also break **Turbopack** in dev (`next dev`) in this repo — this project's documented workaround is running dev with `--webpack` rather than Turbopack (auto memory [claude]).
- A separate, unrelated `node_modules` hazard noted in project memory: `npm install` on macOS drops certain optional `@emnapi/*` lockfile entries that Linux CI's `npm ci` then rejects — a macOS-vs-CI lockfile drift issue, not connected to the worktree symlink bug but worth knowing when diagnosing "works on my Mac, fails in CI" for this repo (auto memory [claude]).

## Related Issues

- `docs/solutions/test-failures/stale-test-asserted-reverted-postgrest-400-behavior.md` — category neighbor; sets the frontmatter convention this doc follows.
- `docs/solutions/build-errors/turbopack-barrel-reexports-leak-node-fs-into-client-chunks-2026-05-12.md` — shares the "reproduces only in one specific execution context" shape.
- `docs/solutions/best-practices/deduct-first-deadline-composition-and-refund-idempotency.md` — shares the "worktree state silently diverges from what tooling assumes" prevention theme.
- Cross-link (gap noted, not corrected): the `ce-worktree` skill documents branch/ref isolation but is silent on `node_modules` provisioning — this doc is the provisioning counterpart.
