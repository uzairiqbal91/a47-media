---
status: complete
priority: p2
issue_id: "077"
tags: [code-review, race-condition, zustand, toast]
dependencies: ["062"]
---

# addJob Silently Fails at Capacity but Toast Fires Anyway

## Problem Statement
In `Step6GenerateContent.tsx`, `addJob(runId, formatName)` silently returns if 3 jobs are already active. But `toast.loading` fires unconditionally on the next line. The user sees a loading toast for a job that was never registered in the store. If the user navigates away, the background poller won't pick it up.

## Findings
- **Source**: Frontend Races Reviewer
- **File**: `src/components/wizard/Step6GenerateContent.tsx`, lines 208-209
- `addJob` returns void, no way to know if it succeeded
- Toast stays as loading spinner forever if user navigates away before completion

## Proposed Solutions
Make `addJob` return a boolean, or check `selectCanStartNew` before calling:
```typescript
const canStart = selectCanStartNew(useBackgroundJobs.getState())
if (canStart) {
  addJob(runId, formatName)
}
toast.loading(`Generating ${formatName}...`, { id: `gen-${runId}` })
```
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] `addJob` returns success indicator or caller checks capacity first
- [ ] Toast only shown when job was actually registered (or always shown but resolved by local code path)

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From frontend races review |
