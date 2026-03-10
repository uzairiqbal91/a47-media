---
status: complete
priority: p2
issue_id: "158"
tags: [code-review, database, migration]
dependencies: []
---

# Migration: CREATE OR REPLACE on Shared Trigger Function + Missing Bucket

## Problem Statement
Two issues in the database migrations:

1. `20260310_create_ai_video_generations.sql` lines 36-42: `CREATE OR REPLACE FUNCTION update_updated_at_column()` silently replaces a shared function used by other tables (e.g., `brand_documents`). If someone modifies the body in this migration, it changes behavior for all tables using this function.

2. The storage bucket `ai_videos` is not created in the migration — the comment says "Create manually in Supabase dashboard". Other migrations (e.g., brand-rag-setup) create buckets inline with `INSERT INTO storage.buckets ... ON CONFLICT DO NOTHING`.

## Proposed Solutions

### Fix 1: Remove redundant function definition
Delete lines 36-42 (the CREATE OR REPLACE block). The function already exists from the brand-rag-setup migration. Just keep the trigger creation.

### Fix 2: Add bucket creation to storage policy migration
Add to `20260310_ai_videos_storage_policies.sql`:
```sql
INSERT INTO storage.buckets (id, name, public)
VALUES ('ai_videos', 'ai_videos', true)
ON CONFLICT (id) DO NOTHING;
```

- **Effort**: Small

## Technical Details
- **Affected files**: `supabase/migrations/20260310_create_ai_video_generations.sql`, `supabase/migrations/20260310_ai_videos_storage_policies.sql`

## Acceptance Criteria
- [ ] Shared trigger function not replaced by this migration
- [ ] Storage bucket created automatically in migration

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |
