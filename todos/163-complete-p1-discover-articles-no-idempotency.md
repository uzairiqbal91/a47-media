---
status: pending
priority: p1
issue_id: "163"
tags: [code-review, security, podcast-merge]
---

# Discover-articles endpoint lacks idempotency guard

## Problem Statement

`POST /api/runs/[id]/discover-articles` can be called multiple times (e.g., retry on error, double-click, re-entering Step 3), inserting duplicate `run_articles` rows each time. There is no check for existing run_articles before inserting.

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:156-167`
- No check for existing `run_articles` rows for this `run_id`
- Each call inserts new rows with `display_order` starting from 1
- Duplicate rows will cause multi-article content generation to include articles multiple times
- Fire-and-forget call from Step3 has no built-in retry protection

## Proposed Solutions

### Option A: Check existing run_articles first (Recommended)
Before inserting, query `run_articles` for existing rows. If any exist, skip insertion and return existing articles.

```typescript
const { data: existing } = await supabase
  .from('run_articles')
  .select('news_id')
  .eq('run_id', runId)
if (existing && existing.length > 0) {
  return NextResponse.json({ topic: 'cached', articles: existing, status: 'complete' })
}
```

- **Effort**: Small
- **Risk**: Low

### Option B: Delete + re-insert
Delete existing run_articles before inserting new ones. More aggressive but handles partial failures.

- **Effort**: Small
- **Risk**: Medium (data loss if called mid-generation)

## Acceptance Criteria

- [ ] Calling discover-articles twice for the same run does not create duplicate rows
- [ ] First call performs discovery, subsequent calls return cached results
