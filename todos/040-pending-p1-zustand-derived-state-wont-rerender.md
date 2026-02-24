---
status: pending
priority: p1
issue_id: "040"
tags: [code-review, wizard-overhaul, zustand, react]
dependencies: []
---

# Zustand Derived State Methods Won't Trigger Re-renders

## Problem Statement

The plan's Zustand store defines `activeJobs()` and `canStartNew()` as store methods inside `create()`. In Zustand, methods defined inside the store are NOT reactive — components calling `useBackgroundJobs(s => s.activeJobs())` won't re-render when the underlying `jobs` array changes. This will cause the UI to show stale job counts and allow exceeding the concurrency limit.

## Findings

- **Source**: TypeScript Reviewer, Architecture Strategist
- Zustand store methods are static functions, not reactive selectors
- React components only re-render when the selected slice of state changes (shallow comparison)
- `get().jobs.filter(...)` inside a store method reads state imperatively, not reactively
- This is a common Zustand anti-pattern that causes silent bugs

## Proposed Solutions

1. **Replace store methods with standalone selector functions:**
   ```typescript
   // Outside the store
   export const selectActiveJobs = (state: BackgroundJobsState) =>
     state.jobs.filter(j => j.status === 'generating');
   export const selectCanStartNew = (state: BackgroundJobsState) =>
     state.jobs.filter(j => j.status === 'generating').length < 3;

   // Usage in components
   const activeJobs = useBackgroundJobs(selectActiveJobs);
   const canStart = useBackgroundJobs(selectCanStartNew);
   ```
2. Remove `activeJobs` and `canStartNew` from the store definition entirely.
- **Effort**: Small (plan edit + implementation pattern change)

## Acceptance Criteria

- [ ] No derived state methods inside the Zustand store
- [ ] All derived state uses standalone selector functions
- [ ] Components re-render correctly when job status changes
- [ ] Concurrency limit actually enforced in UI

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Zustand store methods are imperative, not reactive — always use external selectors for derived state |
