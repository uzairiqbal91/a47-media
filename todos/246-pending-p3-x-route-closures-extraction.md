---
status: pending
priority: p3
issue_id: "246"
tags: [code-review, quality, pr-116]
dependencies: []
---

# Extract `splitIntoTweetSegments` and `uploadImageToX` from closure scope

## Problem Statement

`src/app/api/x/post-video/route.ts` defines `splitIntoTweetSegments` (30 lines) and `uploadImageToX` (28 lines) as closures inside the 290-line `postToX` function. Neither needs closure scope -- `splitIntoTweetSegments` is pure, `uploadImageToX` only uses `serviceClient` which can be a parameter.

## Proposed Solution

Move to module scope with explicit parameters.

- **Effort**: Small (15 min)

## Acceptance Criteria
- [ ] Both functions at module scope
- [ ] `uploadImageToX` accepts `serviceClient` as parameter
- [ ] No behavioral changes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
