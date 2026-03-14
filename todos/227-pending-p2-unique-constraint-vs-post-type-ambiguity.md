---
status: pending
priority: p2
issue_id: "227"
tags: [code-review, database, data-integrity, pr-114]
dependencies: []
---

# UNIQUE Constraint vs post_type Column Ambiguity

## Problem Statement
The `content_output_posts` table has `UNIQUE(content_output_id, platform)`. The migration adds `post_type` but doesn't update the constraint. If a user posts a video to Facebook then a photo for the same content output, the upsert **silently overwrites** the video post record.

## Proposed Solutions
Decision needed: either (a) document that one-post-per-platform is intentional and `post_type` is informational, or (b) update constraint to `UNIQUE(content_output_id, platform, post_type)` and update `indexPostsByPlatform()` and UI.

## Acceptance Criteria
- [ ] Design decision documented
- [ ] If option (b): constraint updated, indexing updated, UI updated

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 architecture review | |
