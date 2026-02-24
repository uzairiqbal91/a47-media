---
status: complete
priority: p1
issue_id: "061"
tags: [code-review, react, zustand, stale-closure]
dependencies: []
---

# Stale Closure in useBackgroundJobPoller — Use getState()

## Problem Statement
The `poll` function in `useBackgroundJobPoller.ts` closes over `activeJobs`, `updateJob`, and `removeJob` from render scope. The effect dependency is `[activeJobs.length]`, so the closure captures stale references. If a new job is added between polls, the next poll iteration uses the old `activeJobs` list and misses the new job's `runId`.

## Findings
- **Source**: TypeScript Reviewer (kieran-typescript-reviewer)
- **File**: `src/hooks/useBackgroundJobPoller.ts`, lines 21-94
- `activeJobs` captured in closure becomes stale between polls
- `updateJob`/`removeJob` are re-created each render (Zustand selector returns new fn reference)
- The `eslint-disable-line react-hooks/exhaustive-deps` hides the issue

## Proposed Solutions

### Option A: Use `getState()` inside poll (Recommended)
Read from Zustand store directly inside the poll function:
```typescript
const poll = async () => {
  const { jobs, updateJob, removeJob } = useBackgroundJobs.getState()
  const currentActiveJobs = jobs.filter(j => j.status === 'generating')
  if (currentActiveJobs.length === 0) return
  const runIds = currentActiveJobs.map(j => j.runId)
  // ... rest of poll logic
}
```
- **Pros**: Eliminates all stale closure issues, removes eslint-disable
- **Cons**: None
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] `poll` reads from `useBackgroundJobs.getState()` instead of closure
- [ ] `eslint-disable` comment removed
- [ ] Build passes

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
