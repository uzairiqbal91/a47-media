---
name: Vercel build fails — duplicate keys in URLSearchParams in deprecated Facebook route
description: TS1117 compile error from duplicated client_id/client_secret/redirect_uri keys in src/app/api/_deprecated-social/facebook/access-token/route.ts blocks deployment
type: bug
status: pending
priority: p1
issue_id: 367
tags: [code-review, pr-196, build, typescript]
dependencies: []
---

# Vercel build fails — duplicate keys in URLSearchParams

## Problem Statement

The Vercel deployment check on PR #196 is **FAILURE**. Local `npx tsc --noEmit` after wiping `.next/` reproduces the failure:

```
src/app/api/_deprecated-social/facebook/access-token/route.ts(48,7): error TS1117: An object literal cannot have multiple properties with the same name.
src/app/api/_deprecated-social/facebook/access-token/route.ts(49,7): error TS1117: ...
src/app/api/_deprecated-social/facebook/access-token/route.ts(50,7): error TS1117: ...
```

Lines 44-52 of that file construct `URLSearchParams({...})` with `client_id`, `client_secret`, and `redirect_uri` **each listed twice**, which TS rejects.

Even though the folder is labelled `_deprecated-social`, TS still compiles the file (it is under `src/` and included in `tsconfig.json`), so the whole build breaks. PR cannot merge until the project builds on Vercel.

## Findings

- `src/app/api/_deprecated-social/facebook/access-token/route.ts:44-52` — duplicate keys.
- Vercel check: `FAILURE` on commit `926c6963`.

## Proposed Solutions

**Option 1 — Delete the duplicated lines (recommended).**
Remove the redundant `client_id`, `client_secret`, `redirect_uri` at lines 48-50 so the object literal has each key once.
Effort: S. Risk: none.

**Option 2 — Delete the whole deprecated folder.**
If Facebook/IG/TT/YT are truly migrating to Post for Me only, delete `_deprecated-social/*` entirely instead of keeping dead code. Makes the "deprecated" folder naming honest (see separate todo on that). Must be paired with removing re-export stubs in `src/app/api/x/*`.
Effort: M. Risk: low — verify no runtime paths still hit those files.

## Recommended Action

Option 1 to unblock the PR immediately, then open a follow-up todo to decide Option 2.

## Technical Details

- **Affected files**:
  - `src/app/api/_deprecated-social/facebook/access-token/route.ts`

## Acceptance Criteria

- [ ] `npx tsc --noEmit` clean locally.
- [ ] Vercel check returns to `SUCCESS`.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
