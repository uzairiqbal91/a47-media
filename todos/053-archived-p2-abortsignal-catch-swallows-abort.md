---
status: pending
priority: p2
issue_id: "053"
tags: [code-review, wizard-overhaul, error-handling, worker]
dependencies: []
---

# AbortSignal .catch() Swallows Abort Silently in Worker Retry

## Problem Statement

The plan's `uploadWithRetry()` function uses AbortSignal for timeout/cancellation but the `.catch()` handler doesn't distinguish between abort errors and real errors. If an upload is intentionally aborted (e.g., job cancelled), it will be silently retried instead of stopping immediately.

## Findings

- **Source**: TypeScript Reviewer
- AbortError is a specific error type that should NOT trigger retry
- Standard pattern: check `error.name === 'AbortError'` before retrying
- Without this check, cancelled uploads waste resources retrying something that was intentionally stopped
- Also applies to scene-level uploads in `scene-processor.ts`

## Proposed Solutions

1. **Check for AbortError before retry:**
   ```typescript
   catch (error) {
     if (error instanceof Error && error.name === 'AbortError') {
       throw error; // Don't retry aborted requests
     }
     // ... retry logic
   }
   ```
2. Apply same pattern to all retry functions in the worker.
- **Effort**: Tiny (add error type check in catch block)

## Acceptance Criteria

- [ ] AbortError is not retried in `uploadWithRetry()`
- [ ] AbortError is not retried in scene-level uploads
- [ ] Real network errors still trigger retry with backoff
- [ ] Cancelled jobs stop immediately without wasting resources

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Always distinguish AbortError from real errors in retry logic |
