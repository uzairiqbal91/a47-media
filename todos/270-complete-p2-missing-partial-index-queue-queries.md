---
status: pending
priority: p2
issue_id: "270"
tags: [code-review, performance, pr-119]
dependencies: []
---

# Missing index for global status-only queue queries

## Problem Statement

The drain function and global active count query filter by `status IN ('processing', 'downloading')` across the entire table with no `publisher_id` filter. Existing indexes are on `(publisher_id)` and `(publisher_id, status, created_at)` — neither helps with global status-only filters. Every drain invocation runs sequential scans.

## Findings

- `src/lib/ai/drain-pending-jobs.ts:29-32` — global active count, no usable index
- `src/lib/ai/drain-pending-jobs.ts:46-52` — pending rows fetch, no usable index
- `src/app/api/ai-videos/route.ts:201-204` — global active count, no usable index
- `src/app/api/ai-videos/[id]/route.ts:46-51` — queue position count, no usable index
- At 600 users × 10 videos/day, table grows to 18K+ rows in 30 days

## Proposed Solutions

### Option 1: Partial index on active statuses (Recommended)

**Approach:**

```sql
CREATE INDEX idx_ai_video_gens_status_active
  ON ai_video_generations(status, created_at ASC)
  WHERE status IN ('pending', 'processing', 'downloading');
```

**Pros:**
- Covers all 4 new queries (active count, pending fetch, queue position, global count)
- Partial index stays small — only active rows indexed, not completed/failed
- Single migration

**Cons:** Another index to maintain

**Effort:** 15 minutes
**Risk:** Low

## Acceptance Criteria

- [ ] Migration created with partial index
- [ ] EXPLAIN ANALYZE shows index scan for drain queries

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Performance Oracle agent, PR #119 review
