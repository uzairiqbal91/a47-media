---
status: pending
priority: p3
issue_id: "232"
tags: [code-review, performance, simplicity, pr-114]
dependencies: []
---

# cleanupStalePosts: Two Queries Instead of One

## Problem Statement
`src/lib/social/cleanup-stale-posts.ts` does SELECT-then-UPDATE when a single UPDATE with WHERE suffices.

## Proposed Solutions
Replace with single UPDATE query: `supabase.from('content_output_posts').update({...}).eq('status','uploading').lt('updated_at', cutoff)`.

## Acceptance Criteria
- [ ] Single UPDATE query replaces select-then-update

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 performance + simplicity review | |
