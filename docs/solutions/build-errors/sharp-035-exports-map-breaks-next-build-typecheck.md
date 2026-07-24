---
title: sharp 0.35.0 breaks `next build` type-check repo-wide (exports map with no `types` condition)
date: 2026-07-24
category: build-errors
module: build-tooling
problem_type: build_error
component: tooling
symptoms:
  - "next build fails: Could not find a declaration file for module 'sharp' — there are types at lib/index.d.ts, but the result could not be resolved when respecting package.json exports"
  - "Every Vercel deployment red from the sharp 0.35.0 bump onward, including the production build on main"
  - "The error surfaces on whichever file tsc reaches first (e.g. scripts/probe-seedream-infographic.ts), masking that it affects every sharp importer"
  - "Local tsc looks clean when node_modules still has the old 0.34.5 installed — the lockfile is what npm ci obeys on Vercel"
root_cause: config_error
resolution_type: dependency_update
severity: high
pr: "#433"
tags: [sharp, next-build, typescript, moduleresolution-bundler, exports-map, dependabot, vercel-build, dependency-pin]
---

# sharp 0.35.0 breaks `next build` type-check repo-wide (exports map with no `types` condition)

## Problem

Bumping `sharp` 0.34.5 → 0.35.0 (a dependabot bump, PR #432) turned **every** Vercel build red — including production on `main` — because `next build`'s TypeScript type-check can no longer resolve `sharp`'s types under this project's `moduleResolution: bundler` (`tsconfig.json`). It is not a code defect: no source changed, only the dependency version.

## Symptoms

```
Failed to type check.
./scripts/probe-seedream-infographic.ts:38:19
Type error: Could not find a declaration file for module 'sharp'.
'…/node_modules/sharp/dist/index.mjs' implicitly has an 'any' type.
  There are types at '…/sharp/lib/index.d.ts', but this result could not be
  resolved when respecting package.json "exports".
Next.js build worker exited with code: 1
Error: Command "npm run build" exited with 1
```

- Every Vercel deployment ERROR from the bump onward — the dependabot branch, the merge to `main`, and any PR branched off that `main`.
- The error names whichever sharp-importer `tsc` hits first (here a `scripts/` probe), which makes it *look* like one stray script when it actually affects every `import sharp from 'sharp'` in the type-checked tree (`src/lib/content/hero-image.ts`, `infographic-image.ts`, …).

## What Didn't Work

- **Assuming it was a code bug in the flagged file.** The flagged `scripts/probe-*.ts` was untouched by the PR under review; the error just happens to surface there first. Excluding or editing that one file would not have fixed the other sharp importers.
- **Trusting a clean local `tsc`.** The locally-symlinked `node_modules` still had sharp **0.34.5** installed (predating the bump), so `tsc --noEmit` passed locally while Vercel's fresh `npm ci` installed **0.35.0** and failed. The `package-lock.json` — not what happens to be in `node_modules` — is the source of truth for what CI installs.

## Solution

Root cause, confirmed without installing (`npm view`): sharp **0.35.0** added a package.json `exports` map with **no `types` condition**:

```jsonc
// sharp@0.35.0 package.json
"exports": { ".": { "import": "./dist/index.mjs", "require": "./dist/index.cjs" } },
"types": "./lib/index.d.ts"   // ← unreachable: exports has no "types", so bundler resolution ignores it
```

Under `moduleResolution: bundler` (and `node16`/`nodenext`), an `exports` map is authoritative — the top-level `"types"` field is only consulted when `exports` is absent. sharp **0.34.5** has **no** `exports` map, so `"types"` resolves fine.

**Fix: pin sharp back to 0.34.5** in both `package.json` and `package-lock.json`. Because the bump was the *only* commit to touch those two files since the last green deploy, the cleanest revert is to restore them from that commit rather than hand-editing lockfile entries:

```bash
# <last-green> = the merge commit of the last READY deploy, before the sharp bump
git checkout <last-green> -- package.json package-lock.json
# verify: package.json → "sharp": "^0.34.5"; lockfile sharp entry → 0.34.5
```

Then push and confirm the Vercel build goes green (the definitive gate). Shipped in PR #433 (merged to main); on the current tree `package.json` reads `"sharp": "^0.34.5"`.

## Why This Works

0.34.5 exposes its type declarations through the top-level `"types"` field with no `exports` gate, so `tsc` resolves them normally. No application code depends on any 0.35.0-only API, so the downgrade is behavior-neutral — it only restores type resolution. The version pin is the whole fix; nothing in the app had to change.

## Prevention

- **Treat a red Vercel build after a dependabot dependency bump as environmental until proven otherwise** — reproduce with the *lockfile's* version, not whatever is stale in `node_modules`. A green local `tsc`/build against a stale `node_modules` is not evidence the bump is safe.
- **Before merging a dependency major/minor bump, confirm the new version still resolves types under this repo's `moduleResolution: bundler`.** Quick check without installing: `npm view <pkg>@<version> exports types` — if the package adds an `exports` map that omits a `types`/`typesVersions` condition while keeping a top-level `"types"`, bundler resolution will fail. Hold the bump until the package ships a `types` export condition, or pin the last-good version.
- **Distinguish "the build is red" from "this PR broke the build."** Check whether `main`'s own latest deployment is already red (Vercel dashboard / `gh api …/commits/<sha>/status`); if it is, the PR under review only inherited the failure. Diagnose against the last green commit.
- When reverting a bump, prefer restoring `package.json` + `package-lock.json` wholesale from the last-green commit over hand-editing lockfile entries — verify first that the bump was the only change to those files (`git log <last-green>..HEAD -- package.json package-lock.json`).

## Related Issues

- **PR #433** — where the sharp 0.35.0 break (inherited from dependabot #432) was diagnosed and reverted; the merge healed main's production build.
- [typescript-multi-error-vercel-deployment-failure.md](./typescript-multi-error-vercel-deployment-failure.md) — sibling class: `next build` type errors that fail the Vercel deploy.
- [next-build-typechecks-remotion-subproject.md](./next-build-typechecks-remotion-subproject.md) — another case of `next build`'s type-check scope surprising the author.
