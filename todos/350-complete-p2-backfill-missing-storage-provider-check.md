---
status: complete
priority: p2
issue_id: "350"
tags: [code-review, data-migration, pr-145]
dependencies: []
---

# Backfill Missing storage_provider Check

## Problem Statement

The migration backfill marks all completed rows with `video_url IS NOT NULL AND storage_path IS NOT NULL` as `reupload_status = 'completed'`. It does not check `storage_provider`. If any rows have `storage_provider = 'tos'` (BytePlus TOS storage), they would be incorrectly marked as completed even though they may need migration to Supabase.

## Findings

- **File:** `supabase/migrations/20260324_add_reupload_columns.sql`, lines 28-30
- **Agent flagged:** Data Migration Expert
- **Risk:** Low if no TOS-stored rows exist; Medium if they do

## Proposed Solutions

### Option A: Run verification query before merge (Recommended)
```sql
SELECT COUNT(*), storage_provider FROM ai_video_generations
WHERE status = 'completed' AND storage_path IS NOT NULL
GROUP BY storage_provider;
```
If all rows are `supabase`, no change needed. If any are `tos`, add `AND storage_provider = 'supabase'` to the backfill WHERE clause.
- **Effort:** Small (1 query + possible 1-line change)

## Acceptance Criteria

- [ ] Pre-deploy verification query confirms no TOS rows need reupload
- [ ] OR backfill WHERE clause updated to include `storage_provider = 'supabase'`
