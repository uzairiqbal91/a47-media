---
status: pending
priority: p2
issue_id: "209"
tags: [code-review, security, race-condition, credits]
---

## Problem Statement

`cleanupStaleJobs` in `src/app/api/ai-videos/route.ts` has a TOCTOU (time-of-check-time-of-use) race condition that can refund credits for videos that completed successfully between the SELECT and UPDATE steps.

## Findings

The cleanup function operates in three sequential steps:

1. **SELECT** stale rows (pending/processing for >30 min)
2. **UPDATE** those rows to `failed` status with a status guard (only updates if still pending/processing)
3. **Loop** through the originally fetched rows and refund credits for each where `credits_refunded = false`

The status guard on the UPDATE correctly prevents overwriting a completed video. However, the refund loop iterates over the rows from the original SELECT, not the rows that were actually transitioned to `failed`. If a concurrent poll request completes a video between steps 1 and 2, the UPDATE skips that row, but the refund loop still processes it because `credits_refunded` is `false` on freshly completed rows.

## Proposed Solutions

**Option A (Preferred):** After the bulk UPDATE, re-fetch which rows were actually transitioned to `failed` status, and only refund those rows. This ensures only genuinely failed rows receive refunds.

**Option B:** Set `credits_refunded = true` on completed rows at completion time in `src/app/api/ai-videos/[id]/route.ts`. This makes the refund loop's `credits_refunded = false` check effective as a guard.

## Technical Details

- **Files affected:**
  - `src/app/api/ai-videos/route.ts` (cleanupStaleJobs function)
  - `src/app/api/ai-videos/[id]/route.ts` (poll/completion handler)
- **Race window:** Between the SELECT of stale rows and the UPDATE with status guard
- **Impact:** User receives both a completed video and a credit refund, effectively getting the video for free

## Acceptance Criteria

- [ ] Completed videos never receive a credit refund via the stale cleanup path
- [ ] The fix handles the race window between SELECT and UPDATE atomically or via post-UPDATE verification
- [ ] Existing stale job cleanup behavior is preserved for genuinely stale/failed jobs
