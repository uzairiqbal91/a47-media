---
status: pending
priority: p2
issue_id: "177"
tags: [code-review, typescript, podcast-merge]
---

# Multi-article query in content route lacks ordering guarantee

## Problem Statement

In the News Roundup content branch, `allArticles` is fetched with `.in('news_id', uniqueNewsIds)` but no `.order()`. The `articleSummaries` map assigns `story_number: i + 1` based on array iteration order, but Supabase doesn't guarantee row order for `.in()` queries. The seed article might end up at any position.

## Findings

- **Location**: `src/app/api/runs/[id]/content/route.ts` — multi-article query
- Story numbering will be non-deterministic across requests

## Proposed Solutions

### Option A: Order explicitly by date or construct array manually
Ensure seed article is always first, then run_articles in display_order.

- **Effort**: Small
- **Risk**: None

## Acceptance Criteria

- [ ] Seed article is always story #1 in the multi-article prompt
- [ ] Additional articles follow display_order from run_articles
