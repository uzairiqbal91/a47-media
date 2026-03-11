---
status: complete
priority: p3
issue_id: "057"
tags: [code-review, wizard-overhaul, zustand, state-management]
dependencies: []
---

# Phantom Zustand Jobs Need Staleness Check on Rehydration

## Problem Statement

Zustand `persist` middleware rehydrates background jobs from localStorage on page load. If the app was closed while a job was "generating", the rehydrated state shows a phantom generating job that will never complete (the server already finished or errored). The poller will poll forever for a stale job.

## Findings

- **Source**: Races Reviewer, Performance Oracle
- Jobs persisted as `status: 'generating'` will rehydrate in that state after browser restart
- Server may have already completed or failed the generation
- Without staleness detection, UI shows "1 generating..." badge indefinitely
- The `partialize` option filters expired jobs but a job stuck at "generating" never expires

## Proposed Solutions

1. **On rehydration, mark all `generating` jobs as `stale` and immediately poll once** to get their actual status from the server.
2. **Add a `startedAt` timestamp to jobs.** On rehydration, if `Date.now() - startedAt > MAX_GENERATION_TIME`, mark as `unknown` and poll.
3. **Alternative (Simplicity Reviewer):** Drop `persist` entirely — query DB on mount for active jobs. Simpler, always accurate.
- **Effort**: Small (timestamp check on rehydration)

## Acceptance Criteria

- [ ] Rehydrated "generating" jobs are verified against server state
- [ ] Phantom jobs are detected and cleaned up
- [ ] No infinite polling for stale jobs

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Persisted state can become stale — always verify against server on rehydration |
