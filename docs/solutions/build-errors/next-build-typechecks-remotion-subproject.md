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
root_cause: "Root tsconfig include **/*.tsx type-checks the isolated /remotion authoring subproject whose deps live only in remotion/node_modules (absent on Vercel's root-only install), plus a leftover test importing a deleted component; next dev's lazy per-route compile skips the project-wide type-check that next build runs, so both were masked locally"
date_resolved: "2026-05-22"
tags: [vercel, next-build, next-dev, tsconfig, remotion, type-check, subproject, dead-test]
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

- **Exclude isolated subprojects from the root tsconfig.** Any folder with its own `package.json`/`node_modules` (here `/remotion`; also applies to scripts dirs, design references) must be in the root `tsconfig.json` `exclude` (and any lint ignore), or the root `next build` will type-check files whose deps aren't installed at the repo root and fail only in CI/Vercel.
- **Run `npm run build`, not just `npm run dev`, before merging to an auto-deploy branch.** `next dev` != `next build`: dev is lazy/per-route and skips the whole-project type-check + lint that the production build (and Vercel) enforce. Page-by-page HTTP 200 in dev is not a build-pass signal.
- **Check the PR before merging:** `gh pr view <n> --json mergeable,mergeStateStatus` and `gh pr checks <n>`. `mergeStateStatus: UNSTABLE` means a check is failing even when `mergeable: MERGEABLE`; never merge UNSTABLE to a production branch.
- **When deleting a component, sweep its tests in the same change:** `grep -rl <ComponentName> __tests__/` and remove/update obsolete tests, or `next build` breaks on the dangling import.

## Related Issues

- `docs/solutions/build-errors/typescript-multi-error-vercel-deployment-failure.md` — same dev-passes / Vercel-build-fails theme (TypeScript errors only caught by the production build).
- `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md` and `docs/solutions/integration-issues/remotion-bundle-cache-public-dir-mismatch.md` — other Remotion-on-this-repo deployment learnings.
- `docs/solutions/integration-issues/vercel-fork-auth-gate-per-commit-sha.md` — Vercel PR/build behavior in this repo's fork setup.
- Surfaced while merging PR #234 (the a47media.com marketing overhaul). Fix commit `b116d0b5`.
