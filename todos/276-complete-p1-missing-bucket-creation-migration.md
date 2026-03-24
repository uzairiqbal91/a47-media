---
name: Missing storage bucket creation in migration
description: Storage migration omits INSERT INTO storage.buckets — deployment to fresh env will fail
type: code-review
status: pending
priority: p1
issue_id: "276"
tags: [code-review, deployment, migration, pr-121]
dependencies: []
---

## Problem Statement

`20260316_ai_images_storage_policies.sql` has a comment "Bucket must be created manually in Supabase dashboard" but does NOT include the bucket creation SQL. The video migration (`20260310_ai_videos_storage_policies.sql`) includes `INSERT INTO storage.buckets ... ON CONFLICT DO NOTHING`. Without this, deployment to a fresh Supabase project will silently fail on all uploads.

## Findings

- **Source**: Architecture Strategist
- **File**: `supabase/migrations/20260316_ai_images_storage_policies.sql`
- Video migration has: `INSERT INTO storage.buckets (id, name, public) VALUES ('ai_videos', 'ai_videos', true) ON CONFLICT (id) DO NOTHING;`
- Image migration is missing the equivalent

## Proposed Solutions

### Solution 1: Add bucket creation to migration (Recommended)

Add to the top of `20260316_ai_images_storage_policies.sql`:

```sql
INSERT INTO storage.buckets (id, name, public)
VALUES ('ai-generated-images', 'ai-generated-images', true)
ON CONFLICT (id) DO NOTHING;
```

**Pros**: Idempotent, matches video pattern
**Effort**: Small (2 min)
**Risk**: Low

## Acceptance Criteria

- [ ] Migration creates bucket if it doesn't exist
- [ ] Migration is idempotent (safe to re-run)
- [ ] Fresh Supabase project can run migration without manual bucket creation

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from PR #121 architecture review | Always include bucket creation in storage policy migrations |

## Resources

- PR: #121
- Reference: `supabase/migrations/20260310_ai_videos_storage_policies.sql`
