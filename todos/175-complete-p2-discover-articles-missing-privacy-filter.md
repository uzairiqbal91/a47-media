---
status: pending
priority: p2
issue_id: "175"
tags: [code-review, security, podcast-merge]
---

# Missing privacy filter on seed article news query in discover-articles

## Problem Statement

The seed article fetch in `discover-articles/route.ts` uses `.eq('id', run.news_id)` without the standard privacy filter. Per CLAUDE.md, article queries should include `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`. A user could craft a request with a run pointing to another user's private article.

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:48-52`
- The run ownership check mitigates this (user can only access their own runs), but the `news_id` on the run could theoretically point to any article
- In practice this is low risk since runs are created with user-selected articles

## Proposed Solutions

### Option A: Add privacy filter to news query
```typescript
.eq('id', run.news_id)
.or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
```

- **Effort**: Small (1 line)
- **Risk**: None

## Acceptance Criteria

- [ ] Seed article query includes privacy filter consistent with CLAUDE.md pattern
