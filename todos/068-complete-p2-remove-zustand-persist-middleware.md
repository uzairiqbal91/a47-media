---
status: complete
priority: p2
issue_id: "068"
tags: [code-review, simplification, zustand]
dependencies: []
---

# Remove Zustand `persist` Middleware from Background Jobs Store

## Problem Statement
The `persist` middleware with `partialize` adds complexity (localStorage, 24h TTL logic, phantom job staleness) but the poller already recovers state from the database. The DB is the source of truth.

## Findings
- **Source**: Simplicity Reviewer
- `persist` rehydrates job list from localStorage on refresh
- But the poller needs to re-poll the DB anyway to get actual status
- If user clears localStorage or uses different browser, it fails silently
- Removing `persist` also eliminates the phantom jobs issue from todo 057

## Proposed Solutions
Replace `persist(...)` with plain `create<BackgroundJobsState>()`. If cross-refresh awareness is needed, query `content_outputs WHERE status = 'processing'` on mount instead.
- **Effort**: Small
- **Risk**: Low (users lose "generating" indicator on page refresh until next poll)
- **Impact**: ~15 lines removed, eliminates `partialize` function entirely

## Acceptance Criteria
- [ ] `persist` middleware removed
- [ ] `partialize` function removed
- [ ] Store works correctly without localStorage
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
