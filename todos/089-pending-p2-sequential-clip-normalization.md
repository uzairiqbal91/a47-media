---
status: pending
priority: p2
issue_id: "089"
tags: [code-review, performance, video-worker, clip-acquirer]
dependencies: []
---

# Sequential Clip Normalization Could Be Parallelized

## Problem Statement
In `clip-acquirer.ts`, each downloaded clip is individually normalized (crop + scale to 720x1280@30fps) sequentially within the download batch. While downloads run with `CONCURRENCY=3`, the normalization step runs one-at-a-time. FFmpeg normalization takes 2-5s per clip, so 3-8 clips per scene means 6-40s spent sequentially on CPU-bound work that could overlap.

## Findings
- **Source**: Performance Oracle (CRITICAL-3)
- `cropAndNormalize()` is called after each download, sequentially
- FFmpeg uses multiple CPU cores per invocation, so full parallelism may not help
- However, overlapping I/O-bound download with CPU-bound normalize would help

## Proposed Solutions

### Option A: Pipeline download → normalize in parallel batches
Download and normalize in separate stages, both batched:
```typescript
// Stage 1: Download all clips (parallel, CONCURRENCY=3)
const rawPaths = await downloadBatch(queries);
// Stage 2: Normalize all clips (parallel, CONCURRENCY=2 to avoid CPU contention)
const normalizedPaths = await normalizeBatch(rawPaths);
```
- **Effort**: Medium
- **Risk**: Low — may contend on CPU if VPS has few cores

### Option B: Overlap download[i+1] with normalize[i]
Use a producer-consumer pattern where normalization starts as soon as a download completes.
- **Effort**: Medium-Large
- **Risk**: Medium — more complex to implement correctly

## Acceptance Criteria
- [ ] Clip normalization does not block subsequent downloads
- [ ] Overall scene processing time measurably reduced
- [ ] CPU contention managed (limit parallel FFmpeg instances)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-24 | Created | From video worker B-roll review |
