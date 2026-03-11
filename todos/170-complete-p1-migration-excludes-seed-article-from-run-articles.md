---
status: pending
priority: p1
issue_id: "170"
tags: [code-review, data-migration, podcast-merge]
---

# Migration excludes first article from run_articles

## Problem Statement

The migration filters out the first article (seed) from `run_articles` with `AND pea.news_id != COALESCE(v_first_news_id, ...)`. This means the seed article lives ONLY in `runs.news_id` and is NOT in `run_articles`. Any code that queries `run_articles` to get "all articles for a run" will miss the seed article — showing N-1 articles.

## Findings

- **Location**: `supabase/migrations/20260311_migrate_podcast_episodes_to_runs.sql:98-108`
- The content route compensates by combining `run.news_id` + `run_articles` into `allNewsIds`, but this is fragile
- Any future UI that lists articles from `run_articles` alone will silently miss the seed

## Proposed Solutions

### Option A: Insert ALL articles into run_articles (Recommended)
Remove the `!= v_first_news_id` filter. Keep `runs.news_id` for backward compatibility with single-article code, but make `run_articles` the canonical source for multi-article runs.

- **Effort**: Small
- **Risk**: Low — need to verify content route handles potential duplicate (seed in both places)

## Acceptance Criteria

- [ ] All podcast episode articles, including the seed, appear in `run_articles`
- [ ] Content route still works correctly with seed in both `runs.news_id` and `run_articles`
