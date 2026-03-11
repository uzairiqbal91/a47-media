---
status: pending
priority: p2
issue_id: "167"
tags: [code-review, data-migration, podcast-merge]
---

# Migration script not idempotent — no duplicate guard

## Problem Statement

`supabase/migrations/20260311_migrate_podcast_episodes_to_runs.sql` has no guard against running twice. If re-executed, it will create duplicate `runs` and `content_outputs` rows for the same podcast episodes.

## Findings

- **Location**: `supabase/migrations/20260311_migrate_podcast_episodes_to_runs.sql`
- The `migrated_from_episode_id` column exists on runs, but the INSERT doesn't check for existing rows with that episode ID
- Running migration twice = double the runs and content outputs
- Supabase migration runner tracks applied migrations, so re-run is unlikely but not impossible (manual execution, rollback + re-apply)

## Proposed Solutions

### Option A: Add NOT EXISTS guard (Recommended)
Add `WHERE NOT EXISTS (SELECT 1 FROM runs WHERE migrated_from_episode_id = v_episode.id)` to the episode loop filter.

- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] Migration can be run multiple times without creating duplicate data
- [ ] Already-migrated episodes are skipped
