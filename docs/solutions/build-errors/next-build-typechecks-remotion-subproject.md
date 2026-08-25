---
title: "next dev passes but Vercel next build fails: root tsconfig type-checks an uninstalled /remotion subproject (and a dead test)"
problem_type: build-error
severity: high
component: build-config
file_path: tsconfig.json
symptoms:
  - "PR Vercel check shows fail; mergeStateStatus UNSTABLE despite mergeable MERGEABLE (no conflicts)"
  - "next dev serves every route 200 locally, but the failure only appears in next build / on Vercel"
  - "Type error: Cannot find module 'remotion' (from remotion/src/*.tsx)"
  - "Type error: Cannot find module '@/components/marketing/DemoModal' (a test imports a deleted component)"
  - "A PR whose entire diff is under docs/ and scripts/ shows a red Vercel check (2026-08-20 recurrence)"
  - "`npm run test:run` is fully green and `npm run build` fails on the same tree — 152 tests pass with and without the fix (2026-08-21 recurrence)"
  - "main merges clean, then the production deployment goes ERROR and every branch cut from that commit inherits a red build gate"
root_cause: "Root tsconfig include **/*.tsx type-checks the isolated /remotion authoring subproject whose deps live only in remotion/node_modules (absent on Vercel's root-only install), plus a leftover test importing a deleted component; next dev's lazy per-route compile skips the project-wide type-check that next build runs, so both were masked locally"
date_resolved: "2026-05-22"
last_updated: "2026-08-21"
tags: [vercel, next-build, next-dev, tsconfig, remotion, type-check, subproject, dead-test, scripts-dir, investigation-script, vitest, gate-coverage, discriminated-union, red-main]
---

# next dev passes but Vercel next build fails: root tsconfig type-checks an uninstalled /remotion subproject (and a dead test)

## Problem

A reviewed PR (the a47media.com marketing overhaul, #234) was conflict-free but its Vercel deployment check was **failing**, so the production merge would have shipped a broken build. The cause was two strict-mode `next build` errors that never surfaced during local `next dev` or per-route smoke checks.

## Symptoms

- `gh pr view --json mergeable,mergeStateStatus` returned `MERGEABLE` / **`UNSTABLE`** (mergeable, but a check is red).
- `gh pr checks` showed the `Vercel` deployment check as `fail`.
- Locally, `npm run dev` compiled and served every marketing route with HTTP 200, no error.
- The Vercel build log error was past the prebuild manifest step, in the `next build` type-check phase. `npx tsc --noEmit` locally surfaced `Cannot find module '@/components/marketing/DemoModal'`; the `remotion` import error only manifested on Vercel (see Why This Works).

## What Didn't Work

- **Trusting `next dev` (and per-route HTTP 200 checks) as a build signal.** `next dev` compiles routes lazily on demand and does **not** run the whole-project type-check + lint that `next build` (and therefore Vercel) performs. Every page returned 200 in dev while the production build was broken.
- **A local `tsc --noEmit` alone was necessary but not sufficient.** It caught the dead-test error, but did **not** flag the `/remotion` files, because `remotion/node_modules` existed locally (deps had been installed there), so the imports resolved on this machine. The remotion failure was Vercel-only.

## Solution

Two fixes, then a full local build to confirm:

```jsonc
// tsconfig.json — exclude the isolated authoring subproject from the root build
"exclude": ["node_modules", "design-ref", "worker", "remotion"]
```

> **As of 2026-08-21 this line reads `["node_modules", "design-ref", "worker", "stitch-worker", "hyperframes"]`.**
> The `remotion` entry is gone on purpose — `accfca2e` ("chore: remove unused marketing remotion project")
> deleted the subproject and its exclude entry together, which is correct. Do not restore it; an untracked
> `remotion/node_modules` may still exist on an old checkout, but no tracked file lives there.

```bash
# delete the obsolete test that imported a now-removed component
git rm __tests__/components/marketing/DemoModal.test.tsx

# confirm the real build (not just dev) is green BEFORE merging
npm run build
```

Then re-push, wait for the PR's Vercel check to go green, and only then merge.

## Why This Works

- The root `tsconfig.json` has `include: ["**/*.tsx", ...]` and excluded only `node_modules`, `design-ref`, `worker`. The newly added `/remotion` authoring project (its own `package.json`, deps in `remotion/node_modules`) was therefore type-checked by the root build. Its files `import ... from 'remotion'` / `'@remotion/cli'`. **Locally** those resolve because `npm i` had been run inside `remotion/`; **on Vercel** only the root `npm install` runs, so `remotion/node_modules` is absent and `next build` fails with `Cannot find module 'remotion'`. Excluding `remotion` from the root tsconfig stops the root build from type-checking files whose deps it neither has nor should resolve.
- `next dev` masked both errors: it compiles per-route on demand and skips the project-wide type-check + ESLint pass that `next build` enforces. The dead `DemoModal.test.tsx` was imported by no route, so dev never touched it; `tsc`/`next build` type-check it because the root tsconfig globs `**/*.tsx`.

## Prevention

- **Exclude isolated subprojects from the root tsconfig.** Any folder with its own `package.json`/`node_modules` (here `/remotion`; also design references) must be in the root `tsconfig.json` `exclude` (and any lint ignore), or the root `next build` will type-check files whose deps aren't installed at the repo root and fail only in CI/Vercel. **The test is dependency location, not app-ness** — `scripts/` is deliberately *inside* the check because its deps are the root's, which is why a broken script reds the build (see Recurrence).
- **Run `npm run build`, not just `npm run dev`, before merging to an auto-deploy branch.** `next dev` != `next build`: dev is lazy/per-route and skips the whole-project type-check + lint that the production build (and Vercel) enforce. Page-by-page HTTP 200 in dev is not a build-pass signal.
- **Check the PR before merging:** `gh pr view <n> --json mergeable,mergeStateStatus` and `gh pr checks <n>`. `mergeStateStatus: UNSTABLE` means a check is failing even when `mergeable: MERGEABLE`; never merge UNSTABLE to a production branch.
- **When deleting a component, sweep its tests in the same change:** `grep -rl <ComponentName> __tests__/` and remove/update obsolete tests, or `next build` breaks on the dangling import.

## Recurrence — 2026-08-20: the same mechanism on `scripts/`, from a PR that touched no app code

This doc's own Prevention bullet named the next instance three months before it happened: *"Any folder
with its own `package.json`/`node_modules` (here `/remotion`; **also applies to scripts dirs**, design
references) must be in the root `tsconfig.json` `exclude`."* `scripts/` never was — and the important
part is that **it should not be.** Those scripts import application code through the `@/` alias and are
better off inside the check.
So the rule does not generalise as written: the question is not "is this folder app code?" but "are this
folder's dependencies installed at the repo root?" For `/remotion` they were not; for `scripts/` they are.

The consequence is that `scripts/` is fully inside `next build`'s type-check — `tsconfig.json` includes
`**/*.ts` and excludes only `node_modules`, `design-ref`, `worker`, `stitch-worker`, `hyperframes` — so a
one-off investigation script can turn a PR red even when the PR ships no application code at all.

**What happened.** PR #623 (the ENG-368 read-only diagnosis) had a two-file diff: one Markdown report
under `docs/` and one `npx tsx` script under `scripts/`. Its Vercel check failed:

```
✓ Compiled successfully in 19.2s
Running TypeScript ...
Failed to type check.

./scripts/eng368-verdict-coverage.ts:195:5
Type error: Type 'PostgrestFilterBuilder<…, GenericStringError[], "content_outputs", …>' is not
assignable to type 'PromiseLike<{ data: OutputRow[] | null; error: { message: string } | null; }>'.
```

**The specific trap.** A supabase-js `select()` that renames a JSON subpath —
`select('kind:content->>kind')` — is typed `GenericStringError[]`, a shape no hand-written row interface
can satisfy. Passing that builder into a generic paging helper typed
`PromiseLike<{ data: T[] | null; … }>` therefore fails to compile. The fix (shipped in PR #623) types the
helper's `data` as `unknown` and absorbs it in one named cast rather than fighting the generic:

```ts
async function page<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const { data, error } = await build(from, from + 999)
  if (error) throw new Error(error.message)
  const batch = (data ?? []) as T[]
  // …
}
```
— `scripts/eng368-verdict-coverage.ts:162-173`, with the reason written above it at `:155-161`.

**Why it got past a careful reviewer.** The work was run from a plan whose Verification Contract said, in
so many words, *"No Vitest run is required: the diagnosis changes no `src/` code and adds no tests."* That
was **true**, and it was not the gate that mattered. Every stated gate passed — read-only diff, script
runs clean, reconciliation exact — and the branch was pushed, a PR opened, and the work reported as done
while its only check was red. Nobody looked at the check, because "docs and a script" does not feel like
something that can break a build.

**The rule this adds:** *a plan's verification contract is a floor, not a ceiling.* Before calling any
pushed branch green, run `npm run build` or read the check state
(`gh pr view <n> --json statusCheckRollup`) — regardless of what the diff contains. A diff that touches
no `src/` file is not evidence that the build is unaffected.

**A second-order note for the same class of file.** An investigation script that cites `file:line` into
`src/` starts drifting the moment anything merges under it: `scripts/eng368-verdict-coverage.ts` carries
comments pointing at `pipeline.ts:1804`, `:1924` and `:2028-2046`, all of which moved by +12 when PR #624
landed hours later. Cite the symbol alongside the line whenever a comment has to survive a merge.

## Recurrence — 2026-08-21: on `main`, from code the test suite passed both ways

The first two instances were caught **before** merge, on a PR check. This one was not, and the
difference is the point: the mechanism here is not tsconfig scope at all. The file is ordinary
`src/` app code that every rule above already covers. What failed was the *gate coverage*.

PR #625 (`fix(ENG-245): stop chat hanging on a dead turn`) merged at 08:31Z as `05e2bab6`. Its
production deployment `dpl_32dXVGaMtsxb8kBqLNWpVfYAVFin` went to **ERROR** and stayed there for
**79 minutes**, until PR #633 landed the fix at 09:50Z.

**Production did not go down** — Vercel kept the previous READY deployment serving. The cost was
that nothing merged to `main` could reach production for 79 minutes, and every branch cut from
`05e2bab6` inherited a red build gate and could not prove its own work. That is how it was found:
an unrelated feature branch ran `npm run build` as its own verification step and hit someone
else's failure.

### The suite passed identically with and without the bug

Measured by swapping the broken revision of `src/components/workspace/chat-ui-messages.ts` in and
back out on a clean tree:

| Gate | Broken revision | Fixed revision |
|---|---|---|
| `npx vitest run src/components/workspace` | **12 files, 152 tests, all pass** | 12 files, 152 tests, all pass |
<!-- The 12/152 figures are the measurement taken at the time of the incident. Re-running today
     reports 13/177, because two ENG-370 commits added a test file in this folder later the same
     day — the property that matters (identical result with and without the fix) reproduces at
     either count. -->
| `npx tsc --noEmit` | `chat-ui-messages.ts(86,20): error TS2322` | no error in that file |
| Vercel production build | ERROR | READY |

This is not a coverage gap that more tests would close. `vitest.config.ts` has no `typecheck`
block, and Vitest's default transform *strips* TypeScript annotations rather than checking them —
so by the time a test runs, the offending value is a plain string on a plain object and every
behavioural assertion is true. **A type error with no runtime consequence is outside the class of
thing this suite reports on.**

The defect itself was a spread used to move an object between members of a discriminated union
(settling a live tool part by `{...part, state: 'output-error'}`). Three things break at once and
only the first appears in the error headline: the literal widens `state` to `string`; `input` is
optional on the running variant and *required* on both settled ones; and `approval.approved` is
`never` before the move and `true` after. The fix is `as typeof part` — the narrowed member the
callback is already holding — with zero runtime change. Note also that `tsc` reported the failure
**eleven lines below** the spread that caused it, at the function's own correct `return`: the
widened type propagates through two `.map()` calls and only fails on assignment to the declared
return type. Read these errors bottom-up.

### Which gate in this repo actually sees a type error — measured, not assumed

| Gate | Sees this class? | Scope |
|---|---|---|
| `npm run test:run` | **No** | types stripped, never checked |
| `npm run build` | **Yes** | only what the app module graph reaches — **not** test files |
| `npx tsc --noEmit -p tsconfig.json` | Yes | everything in `include` (`**/*.ts`), test files included |
| GitHub Actions | **No** | see below |

Two consequences follow, and both were verified on this tree:

- **`tsc --noEmit` and `next build` are not interchangeable, and the difference is test files.**
  `npm run build` passes today while `npx tsc --noEmit` reports one error in
  `src/workflows/__tests__/agent-turn.test.ts:335`. `tsconfig.json` globs `**/*.ts`, so tsc checks
  it; `next build` type-checks what the application imports, and no route imports a test. **A type
  error inside a test file therefore cannot fail any gate this repo runs** — which is why that one
  has stood for days with no effect. The deploying gate is `npm run build`; the wider net is
  `npx tsc --noEmit`, and it has a non-zero standing baseline, so "clean" there means *diffed
  against `main`*, never *zero errors*.
- **No CI workflow runs either one.** `unit.yml` runs `test:run`, `integration.yml` the Postgres
  suite, `static-guards.yml` the RPC/NUL guards, `migrations-fresh-replay.yml` the schema replay.
  None runs `npm run build` or `tsc`, and there is no `typecheck` script in `package.json`. So the
  GitHub Actions billing block (live since 2026-08-18, jobs returning `conclusion: failure` with
  `steps: 0`) removed a backstop **that never covered this class in the first place.** The only
  automated type check is the Vercel deploy, and on `main` that runs *after* the merge — so the
  first automated signal that a type error exists is a broken production deployment.

### The rules this adds

- **Run `npm run build` on the BASE COMMIT before starting work in a fresh worktree.** Discovering
  a red base after your feature is finished means you cannot separate your breakage from the one
  you inherited, and the tempting move is to absorb someone else's fix into your PR. Here the fix
  was deliberately authored as the first commit on the feature branch, parented directly on the
  broken merge, then cherry-picked into its own PR (`2694ebff` → `80d4694b`, identical patch-id)
  so it could land alone.
- **"The tests are green" answers a narrower question than it sounds like.** State which gate
  proved which claim when reporting a branch green — this repo has now had three instances of a
  build-only failure, and in this one the suite was not merely silent but structurally incapable
  of speaking.

### A stale remedy this recurrence disproves

`typescript-multi-error-vercel-deployment-failure.md` has prescribed a husky pre-push
`npm run typecheck` hook since 2026-03. There is no `typecheck` script in `package.json` and no
`.husky/` directory. The remedy was never implemented, and five months of recurrences happened
under a documented fix that does not exist — worth reading as evidence that a prescribed hook
nobody installs is not a control.

## Related Issues

- `docs/solutions/build-errors/typescript-multi-error-vercel-deployment-failure.md` — same dev-passes / Vercel-build-fails theme (TypeScript errors only caught by the production build). **Its prescribed husky `typecheck` hook does not exist** — see the 2026-08-21 recurrence.
- `docs/solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md` — the sibling shape one layer up: there the *checking* tool and the *acting* tool shared a primitive; here the checking tools cover disjoint file sets and neither covers the other's blind spot.
- 2026-08-21 recurrence: PR #625 (broke `main`), PR #633 (fix). Deployments `dpl_32dXVGaM…` (ERROR) → `dpl_2yy1ZFFh…` (READY).
- `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md` and `docs/solutions/integration-issues/remotion-bundle-cache-public-dir-mismatch.md` — other Remotion-on-this-repo deployment learnings.
- `docs/solutions/integration-issues/vercel-fork-auth-gate-per-commit-sha.md` — Vercel PR/build behavior in this repo's fork setup.
- Surfaced while merging PR #234 (the a47media.com marketing overhaul). Fix commit `b116d0b5`.
