---
name: _deprecated-social folder holds actively-used X and LinkedIn code
description: Naming is misleading and invites accidental deletion of production paths
type: architecture
status: pending
priority: p2
issue_id: 369
tags: [code-review, pr-196, architecture, naming]
dependencies: []
---

# `_deprecated-social` folder holds actively-used X and LinkedIn code

## Problem Statement

PR #196 moves Facebook, Instagram, TikTok, YouTube, AND X routes into `src/app/api/_deprecated-social/`. But `/api/social/post` and `/api/social/connect` **still delegate to X** for thread support (backend splits into 280-char segments; Post for Me can't do that). Similarly, the public `src/app/api/x/*` routes are now stubs that re-export from `_deprecated-social/x/*` — which means the "deprecated" folder hosts live production code.

This naming creates three hazards:
1. A future cleanup PR may `rm -rf _deprecated-social` and silently take down X posting and OAuth.
2. Reviewers skimming the diff assume the folder is unused and do not read it.
3. The TS build already broke (separate todo #367) because a file under "deprecated" is still compiled — demonstrating the folder is not actually dead.

## Findings

- `src/app/api/_deprecated-social/x/access-token/route.ts` — active, wired via `src/app/api/x/access-token/route.ts` stub.
- `src/app/api/_deprecated-social/x/post/route.ts` — re-exports POST from `post-video/route.ts`; consumed by `/api/social/post` X fallback.
- `src/app/api/_deprecated-social/x/post-video/route.ts` — active posting logic.
- `src/app/api/_deprecated-social/x/route.ts` and `disconnect/route.ts` — active, wired via stubs.
- Facebook / Instagram / TikTok / YouTube routes under the folder appear genuinely unused by the new `/api/social/*` layer.

## Proposed Solutions

**Option 1 — Split the folder (recommended).**
Move the X routes out to `src/app/api/_x-direct/` (or keep them under `src/app/api/x/` directly and delete the stubs). Leave FB/IG/TT/YT under `_deprecated-social/` or delete them outright.
Effort: M. Risk: low.

**Option 2 — Rename to `_fallback-social/`.**
Keep one folder, but name it honestly so readers understand some routes are fallbacks, not deprecated.
Effort: S. Risk: low.

**Option 3 — Inline X code back to `src/app/api/x/*` and delete FB/IG/TT/YT.**
Bet fully on Post for Me for the four platforms, and keep X native. Cleanest structural outcome.
Effort: M. Risk: low — no behaviour change, just file moves.

## Recommended Action

Option 3.

## Technical Details

- **Affected paths**:
  - `src/app/api/_deprecated-social/x/**`
  - `src/app/api/x/**` (stubs)
  - `src/app/api/_deprecated-social/{facebook,instagram,tiktok,youtube}/**`

## Acceptance Criteria

- [ ] No folder named `_deprecated-social` after restructure, OR folder contains only genuinely unused code.
- [ ] All X posting flows still work: connect, disconnect, post single tweet, post thread.
- [ ] No broken imports.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
