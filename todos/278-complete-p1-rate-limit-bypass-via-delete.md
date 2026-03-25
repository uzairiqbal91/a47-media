---
name: Daily rate limit bypassable via delete
description: Hard-deleting images removes them from 24h count — users can exceed daily limit
type: code-review
status: pending
priority: p1
issue_id: "278"
tags: [code-review, security, rate-limiting, pr-121]
dependencies: []
---

## Problem Statement

The daily rate limit counts rows in the last 24 hours (`gte('created_at', oneDayAgo)`). But DELETE hard-deletes the row from the database. A user can: generate 20 images (hitting daily limit) -> delete all 20 -> generate 20 more. Both client and server have this bug:
- **Client** (`AiImageStudio.tsx:107`): `setRemaining(prev => prev + 1)` on every delete
- **Server** (`route.ts:179-183`): counts existing rows, deleted rows are gone

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist, Performance Oracle
- **Files**: `src/components/ai-images/AiImageStudio.tsx:107`, `src/app/api/ai-images/route.ts:179-183`, `src/app/api/ai-images/[id]/route.ts`

## Proposed Solutions

### Solution 1: Soft-delete with deleted_at column (Recommended)
Add `deleted_at TIMESTAMPTZ` column. DELETE sets `deleted_at = now()` instead of removing the row. Rate limit query still counts all rows (deleted or not). Display queries filter `WHERE deleted_at IS NULL`.

**Pros**: Clean separation, rate limit accurate, allows undelete
**Cons**: Requires migration change, query filter on all display queries
**Effort**: Medium (30 min)
**Risk**: Low

### Solution 2: Remove client-side remaining increment only
Remove `setRemaining(prev => prev + 1)` from `handleDelete`. Let the server recalculate on next GET.

**Pros**: Quick fix for the client-side optimistic bug
**Cons**: Server still has the bypass — users can still circumvent via API
**Effort**: Small (2 min)
**Risk**: Partial fix only

### Solution 3: Separate counter table (append-only)
Create `ai_image_usage_log` table that is insert-only. Rate limit counts from this table. Images table handles display only.

**Pros**: Immutable audit trail
**Cons**: More complexity than needed for 20/day internal limit
**Effort**: Medium-Large
**Risk**: Low

## Acceptance Criteria

- [ ] Deleting a completed image does not increase the daily remaining count
- [ ] Users cannot exceed 20 images/day regardless of deletions
- [ ] Client `remaining` count stays accurate after delete

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from PR #121 review | Hard-delete + count-based rate limiting is fundamentally broken |

## Resources

- PR: #121
- Similar: AI Videos uses credit-based billing (deduct_credits RPC) which is not affected by delete
