---
status: pending
priority: p2
issue_id: "261"
tags: [code-review, performance, pr-118]
dependencies: []
---

# Sequential Submission Loop Could Timeout with quantity=4

## Problem Statement

In `POST /api/ai-videos` (lines 275-291), video submissions are sequential:

```typescript
for (let i = 0; i < rowIds.length; i++) {
    const taskId = await submitSeedanceJob(...)
    await serviceClient.from(...).update(...)
}
```

Each `submitSeedanceJob` has a 30s timeout and up to 3 retries with backoff. With `quantity=4`, worst case: 4 × (30s + retry delays) could exceed the 120s `maxDuration`, causing a Vercel timeout where some jobs are submitted but others are not.

## Proposed Solutions

### Solution A: Parallelize with `Promise.allSettled` (Recommended)
Submit all jobs concurrently, handle individual failures.

- **Pros**: Latency drops from ~4x to ~1x single submission time
- **Cons**: BytePlus might rate-limit parallel requests (but retry logic handles this)
- **Effort**: Small (~15 lines changed)
- **Risk**: Low

## Technical Details

- **Affected files**: `src/app/api/ai-videos/route.ts`

## Acceptance Criteria

- [ ] Batch submissions complete within `maxDuration` for quantity=4
- [ ] Individual submission failures still refund credits per-row

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | Performance reviewer flagged |
