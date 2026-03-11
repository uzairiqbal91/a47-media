---
status: pending
priority: p3
issue_id: "182"
tags: [code-review, security, data-migration, podcast-merge]
---

# Missing RLS UPDATE policy on run_articles

## Problem Statement

`run_articles` has SELECT, INSERT, and DELETE RLS policies but no UPDATE policy. Any future feature that updates `display_order` or `relevance_reason` will fail silently.

## Findings

- **Location**: `supabase/migrations/20260311_add_news_roundup_format_and_run_articles.sql:33-43`

## Proposed Solutions

Add UPDATE policy:
```sql
CREATE POLICY "Users can update their own run articles"
  ON run_articles FOR UPDATE
  USING (run_id IN (SELECT id FROM runs WHERE publisher_id = auth.uid()));
```

- **Effort**: Small

## Acceptance Criteria

- [ ] UPDATE RLS policy exists on run_articles
