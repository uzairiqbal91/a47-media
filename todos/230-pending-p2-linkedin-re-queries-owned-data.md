---
status: pending
priority: p2
issue_id: "230"
tags: [code-review, performance, architecture, pr-114]
dependencies: ["221"]
---

# LinkedIn Routes Re-query content_outputs Unnecessarily

## Problem Statement
`linkedin/post-image/route.ts` and `linkedin/post-multi-image/route.ts` call `verifyContentOutputOwnership()` (which fetches image URLs), then the `after()` callback re-queries `content_outputs` for the same fields. Facebook/Instagram routes correctly pass URLs from the handler.

## Proposed Solutions
Pass the owned data (image URLs) from the handler into the background function, matching the Facebook/Instagram pattern. Will be part of the shared helpers refactor (todo 221).

## Acceptance Criteria
- [ ] LinkedIn routes pass image URLs from ownership check to background function
- [ ] No redundant DB queries

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 architecture + performance review | |
