---
status: pending
priority: p2
issue_id: "214"
tags: [code-review, performance]
---

## Problem Statement

`cleanupStaleJobs` refunds each stale row sequentially with `await` in a `for` loop. If many rows accumulate after an outage, this adds significant latency to every POST request since cleanup runs before the main handler logic.

## Findings

The stale job cleanup function iterates over stale rows and calls the refund function with `await` for each row individually. Since refunds are independent operations (each targets a different row and a different user's credit balance), there is no ordering dependency between them.

After a service outage or extended downtime, many rows could become stale simultaneously. Processing them sequentially means the POST response time scales linearly with the number of stale rows, degrading the user experience for the first request after recovery.

## Proposed Solutions

Replace the sequential `for...of` loop with `Promise.all()` to execute all refund operations in parallel:

```typescript
await Promise.all(
  staleRows.map(row => refundCredits(row.id, row.publisher_id))
);
```

This is safe because:
- Each refund targets a different row (no write conflicts)
- The `refund_credits` function is idempotent (guarded by `credits_refunded = false`)
- Individual failures don't need to block other refunds

## Technical Details

- **Files affected:**
  - `src/app/api/ai-videos/route.ts` (cleanupStaleJobs refund loop)
- **Current behavior:** Sequential `await` in `for` loop, O(n) latency
- **Proposed behavior:** Parallel `Promise.all()`, O(1) latency (bounded by slowest single refund)
- **Risk:** Supabase connection pool pressure if many stale rows exist simultaneously. Consider `Promise.allSettled()` to handle partial failures gracefully.

## Acceptance Criteria

- [ ] Stale job refunds execute in parallel using `Promise.all()` or `Promise.allSettled()`
- [ ] Individual refund failures do not block other refunds
- [ ] POST request latency is not proportional to the number of stale rows
- [ ] Existing refund idempotency guarantees are preserved
