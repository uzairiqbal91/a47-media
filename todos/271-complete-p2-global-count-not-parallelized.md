---
status: pending
priority: p2
issue_id: "271"
tags: [code-review, performance, pr-119]
dependencies: []
---

# Global concurrent count query not parallelized with existing Promise.all

## Problem Statement

The POST handler runs 3 COUNT queries sequentially: per-user active + per-user hourly (parallelized) then global active (sequential). Adding the global query into the existing `Promise.all` saves one round-trip (~20-50ms).

## Findings

- `src/app/api/ai-videos/route.ts:161-172` — user counts parallelized
- `src/app/api/ai-videos/route.ts:200-204` — global count runs after, sequential

## Proposed Solutions

### Option 1: Add to existing Promise.all (Recommended)

```typescript
const [{ count: activeCount }, { count: recentCount }, { count: globalActiveCount }] = await Promise.all([
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).in('status', ['pending', 'processing', 'downloading']),
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .eq('publisher_id', user.id).gte('created_at', oneHourAgo),
  serviceClient.from('ai_video_generations').select('*', { count: 'exact', head: true })
    .in('status', ['processing', 'downloading']),
])
```

**Effort:** 5 minutes
**Risk:** Low

## Acceptance Criteria

- [ ] All 3 count queries run in parallel
- [ ] shouldQueue logic unchanged

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Performance Oracle agent, PR #119 review
