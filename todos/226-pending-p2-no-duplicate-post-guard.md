---
status: pending
priority: p2
issue_id: "226"
tags: [code-review, security, rate-limiting, pr-114]
dependencies: []
---

# No Rate Limiting / Duplicate-Post Guard on Posting Routes

## Problem Statement
None of the 6 new posting routes check if a post is already `uploading` before starting a new one. A user can rapidly re-trigger, flooding platform APIs and consuming serverless capacity. The upsert on `(content_output_id, platform)` overwrites the existing row, but the `after()` background task from the previous submission may still be running.

## Proposed Solutions
Before starting a new post, check if `content_output_posts` already has a row with `status = 'uploading'` for the same `(content_output_id, platform)`. If so, return 409 Conflict.

## Acceptance Criteria
- [ ] All posting routes reject requests when an upload is already in progress
- [ ] Return 409 with user-friendly message

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | |
