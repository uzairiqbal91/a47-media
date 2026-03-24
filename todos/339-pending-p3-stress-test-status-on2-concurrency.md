---
status: pending
priority: p3
issue_id: "339"
tags: [code-review, performance]
dependencies: []
---

# O(n^2) Peak Concurrency Calculation in stress-test-status

## Problem Statement

The image peak concurrency calculation (lines 206-218) uses nested loops: O(n^2) where n = completed image rows. With 2000 images, this is 4M iterations. Also, video and image chunk queries run sequentially instead of in parallel.

## Proposed Solutions

1. Replace with sweep-line algorithm: create +1/-1 events at created_at/updated_at, sort, sweep. O(n log n).
2. Run video and image `queryInChunks` calls with `Promise.all` instead of sequentially.

## Technical Details

- **File**: `src/app/api/stress-test-status/route.ts:206-218` (O(n^2)), lines 168-181 (sequential queries)

## Acceptance Criteria

- [ ] Peak concurrency computed in O(n log n) or better
- [ ] Video and image queries run in parallel

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
