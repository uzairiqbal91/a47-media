---
status: pending
priority: p1
issue_id: "206"
tags: [code-review, security, credits, double-refund]
---

## Problem Statement

In `src/app/api/ai-videos/route.ts` lines 206-215, when a batch insert partially fails, the code refunds `totalCost` via a direct `refund_credits` RPC without `p_video_gen_id`. This bypasses the idempotency guard. Already-inserted rows (in `rowIds`) are marked failed but have `credits_refunded=false`, so `cleanupStaleJobs` or the GET poll could refund them again -- resulting in a double-refund.

## Findings

- The partial-failure refund path calls `refund_credits` with the full `totalCost` amount and no job ID, bypassing the per-row idempotency check (`credits_refunded` flag).
- Rows that were successfully inserted before the failure are marked as `failed` but retain `credits_refunded=false`.
- Both `cleanupStaleJobs()` and the GET poll endpoint check for failed rows with `credits_refunded=false` and issue refunds, creating a second refund for credits already returned by the batch refund.

## Proposed Solutions

Refund each inserted row individually via `refundVideoCredits()` with the job ID (idempotent path), then refund only the uninserted remainder via direct RPC:

```typescript
const uninsertedCost = (quantity - rowIds.length) * perVideoCost;
```

This ensures:
1. Inserted rows get refunded through the idempotent per-row path (setting `credits_refunded=true`).
2. Only the cost for rows that were never inserted gets refunded via the direct RPC.
3. No subsequent cleanup or poll can double-refund.

## Technical Details

- **File**: `src/app/api/ai-videos/route.ts`
- **Lines**: 206-215 (partial batch failure handler)
- **Root cause**: Direct RPC refund of `totalCost` without marking individual rows as refunded
- **Related code paths**: `cleanupStaleJobs()`, GET poll endpoint refund logic, `refundVideoCredits()` helper

## Acceptance Criteria

- [ ] No double-refund is possible on partial batch insert failure
- [ ] All inserted rows have `credits_refunded=true` after the refund path executes
- [ ] Uninserted rows' cost is refunded exactly once via direct RPC
- [ ] `cleanupStaleJobs` and GET poll do not re-refund already-refunded rows
