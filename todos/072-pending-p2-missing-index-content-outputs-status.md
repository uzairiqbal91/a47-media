---
status: pending
priority: p2
issue_id: "072"
tags: [code-review, performance, database, index]
dependencies: []
---

# Missing Index on content_outputs.status for Concurrency Check

## Problem Statement
The concurrency check query in the content API route joins `content_outputs` with `runs` and filters on `status = 'processing'`. There is no index on `content_outputs.status`. As the table grows, this becomes a sequential scan.

## Findings
- **Source**: Performance Oracle
- **File**: `src/app/api/runs/[id]/content/route.ts`, lines 117-130
- Query runs on every content generation request
- At 10,000+ rows, expect 50-200ms added latency
- At 50,000+ rows, expect 200-500ms

## Proposed Solutions

### Option A: Partial index (Recommended)
```sql
CREATE INDEX idx_content_outputs_processing
  ON content_outputs (run_id)
  WHERE status = 'processing';
```
Only includes rows in `processing` status (tiny fraction of total), making the concurrency check nearly instant.
- **Effort**: Small (1 migration)
- **Risk**: Low

## Acceptance Criteria
- [ ] Partial index created via migration
- [ ] Concurrency check query plan uses the index

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
