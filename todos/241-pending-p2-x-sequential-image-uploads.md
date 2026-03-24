---
status: pending
priority: p2
issue_id: "241"
tags: [code-review, performance, social-posting, pr-116]
dependencies: []
---

# X image uploads are sequential instead of parallel

## Problem Statement

`src/app/api/x/post-video/route.ts` lines 277-286 uploads up to 4 images sequentially (~12s for 4 images). The codebase already has `boundedParallel` in `post-helpers.ts` used by LinkedIn multi-image.

## Proposed Solution

Use `boundedParallel` with concurrency 3, same pattern as LinkedIn `post-multi-image/route.ts`.

- **Effort**: Small (15 min)
- **Expected gain**: 3-4x faster for 4-image posts

## Acceptance Criteria
- [ ] Image uploads use `boundedParallel` from `post-helpers.ts`
- [ ] Failed individual uploads still handled gracefully

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
