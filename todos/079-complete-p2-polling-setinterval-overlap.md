---
status: complete
priority: p2
issue_id: "079"
tags: [code-review, race-condition, polling]
dependencies: []
---

# Polling Hooks Use setInterval — Can Overlap on Slow Responses

## Problem Statement
`useImagePolling.ts` and `useVideoPolling.ts` call `pollForImages()` immediately then start `setInterval`. If the poll takes longer than 5s, the interval fires a second concurrent poll. Two Supabase queries race to set the same state.

## Findings
- **Source**: Frontend Races Reviewer
- **Files**: `src/components/wizard/hooks/useImagePolling.ts:82-83`, `useVideoPolling.ts:82-83`
- React batches state updates so no torn UI, but wasteful and confusing logs

## Proposed Solutions
Use `setTimeout` chains instead of `setInterval`:
```typescript
const scheduleNextPoll = () => {
  pollingRef.current = setTimeout(async () => {
    await pollForImages()
    if (/* still polling */) scheduleNextPoll()
  }, POLL_INTERVAL_MS)
}
pollForImages().then(scheduleNextPoll)
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] Both polling hooks use setTimeout chains instead of setInterval
- [ ] No concurrent polls possible

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From frontend races review |
