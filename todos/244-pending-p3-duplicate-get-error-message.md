---
status: pending
priority: p3
issue_id: "244"
tags: [code-review, quality, social-posting, pr-116]
dependencies: []
---

# Duplicate `getErrorMessage()` in 4+ route files

## Problem Statement

`getErrorMessage(err)` is defined identically in `post-helpers.ts` (exported) and locally in:
- `src/app/api/linkedin/access-token/route.ts`
- `src/app/api/tiktok/post-video/route.ts`
- `src/app/api/facebook/post-video/route.ts`
- `src/app/api/youtube/post-video/route.ts`

The X post route already imports from `post-helpers.ts`.

## Proposed Solution

Delete local definitions, import from `@/lib/social/post-helpers`.

- **Effort**: Small (10 min)

## Acceptance Criteria
- [ ] No duplicate `getErrorMessage` definitions
- [ ] All routes import from `post-helpers.ts`

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
