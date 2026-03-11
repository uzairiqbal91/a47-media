---
status: pending
priority: p2
issue_id: "164"
tags: [code-review, performance, podcast-merge]
---

# N+1 query pattern in discover-articles

## Problem Statement

The discover-articles route checks for existing articles one by one in a loop (line 111-127), performing up to 7 sequential `SELECT` + `INSERT` pairs against the `news` table. This should be batched.

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:111-153`
- For 7 articles: 7 SELECT queries + up to 7 INSERT queries = 14 sequential DB calls
- Could be reduced to 1 batch SELECT + 1 batch INSERT = 2 queries

## Proposed Solutions

### Option A: Batch dedup + insert (Recommended)
1. Collect all URLs from `cleaned` array
2. Single `SELECT ... WHERE original_url IN (urls)` to find existing
3. Filter out existing, single `INSERT` for new articles

- **Effort**: Medium
- **Risk**: Low

## Acceptance Criteria

- [ ] Article dedup and insertion uses at most 2 DB queries regardless of article count
