---
status: pending
priority: p2
issue_id: "178"
tags: [code-review, data-migration, podcast-merge]
---

# Missing index on migrated_from_episode_id

## Problem Statement

`migrated_from_episode_id` column on `runs` has no index. Idempotency checks and rollback queries (`DELETE FROM runs WHERE migrated_from_episode_id IS NOT NULL`) will cause full table scans.

## Findings

- **Location**: `supabase/migrations/20260311_add_news_roundup_format_and_run_articles.sql:50`

## Proposed Solutions

### Option A: Add partial index
```sql
CREATE INDEX IF NOT EXISTS idx_runs_migrated_from_episode_id
  ON runs(migrated_from_episode_id) WHERE migrated_from_episode_id IS NOT NULL;
```

- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] Index exists on `migrated_from_episode_id` for non-null values
