---
status: pending
priority: p3
issue_id: "264"
tags: [code-review, performance, pr-118]
dependencies: []
---

# Parallelize Rate Limit DB Queries with Promise.all

## Problem Statement

Two independent DB count queries run sequentially in `POST /api/ai-videos` (lines 150-182). Wrapping in `Promise.all` saves one DB round-trip (~5-20ms).

## Proposed Solutions

```typescript
const [{ count: activeCount }, { count: recentCount }] = await Promise.all([
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).in('status', ['pending', 'processing', 'downloading']),
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).gte('created_at', oneHourAgo),
])
```

- **Effort**: Small (5 minutes)

## Technical Details

- **Affected files**: `src/app/api/ai-videos/route.ts`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | Performance reviewer flagged |
