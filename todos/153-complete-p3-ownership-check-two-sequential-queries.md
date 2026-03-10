---
status: complete
priority: p3
issue_id: "153"
tags: [code-review, performance, pr-98]
dependencies: []
---

# Ownership Check Uses Two Sequential DB Queries Instead of Join

## Problem Statement

The ownership check at `post-video/route.ts` lines 187-205 performs two sequential Supabase queries (content_outputs → runs) adding ~100-200ms latency. A single joined query would halve this.

## Findings

**Source**: Performance oracle (PR #98 review)

```typescript
// Current: two queries
const { data: output } = await serviceClient.from("content_outputs").select("video_url, run_id").eq("id", id).single()
const { data: run } = await serviceClient.from("runs").select("publisher_id").eq("id", output.run_id).single()

// Could be: single query
const { data: output } = await serviceClient
  .from("content_outputs")
  .select("video_url, run_id, runs!inner(publisher_id)")
  .eq("id", id)
  .eq("runs.publisher_id", user.id)
  .single()
```

## Proposed Solutions

### Option A: Single joined query with `!inner`
- **Effort**: Small (10 min)
- **Risk**: Low

## Acceptance Criteria

- [ ] Ownership check uses single DB query

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | |
