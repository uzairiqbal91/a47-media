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
root_cause: "Root tsconfig include **/*.tsx type-checks the isolated /remotion authoring subproject whose deps live only in remotion/node_modules (absent on Vercel's root-only install), plus a leftover test importing a deleted component; next dev's lazy per-route compile skips the project-wide type-check that next build runs, so both were masked locally"
date_resolved: "2026-05-22"
last_updated: "2026-08-21"
tags: [vercel, next-build, next-dev, tsconfig, remotion, type-check, subproject, dead-test, scripts-dir, investigation-script]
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

## Related Issues

- `docs/solutions/build-errors/typescript-multi-error-vercel-deployment-failure.md` — same dev-passes / Vercel-build-fails theme (TypeScript errors only caught by the production build).
- `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md` and `docs/solutions/integration-issues/remotion-bundle-cache-public-dir-mismatch.md` — other Remotion-on-this-repo deployment learnings.
- `docs/solutions/integration-issues/vercel-fork-auth-gate-per-commit-sha.md` — Vercel PR/build behavior in this repo's fork setup.
- Surfaced while merging PR #234 (the a47media.com marketing overhaul). Fix commit `b116d0b5`.
