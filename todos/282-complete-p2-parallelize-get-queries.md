---
name: Sequential DB queries in GET route and SSR page
description: Two independent DB queries run sequentially — use Promise.all to save ~50-100ms
type: code-review
status: pending
priority: p2
issue_id: "282"
tags: [code-review, performance, pr-121]
dependencies: []
---

## Problem Statement

Both the GET API route (`route.ts:280-316`) and SSR page (`page.tsx:16-29`) make two sequential DB queries (list images + count 24h usage). These are independent and can run in parallel.

## Findings

- **Source**: Performance Oracle
- **Files**: `src/app/api/ai-images/route.ts:280-316`, `src/app/dashboard/ai-images/page.tsx:16-29`

## Acceptance Criteria

- [ ] Both queries wrapped in `Promise.all()` in both files
- [ ] ~50-100ms latency improvement per page load
