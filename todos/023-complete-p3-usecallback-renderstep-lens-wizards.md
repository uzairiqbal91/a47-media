---
status: complete
priority: p3
issue_id: "023"
tags: [code-review, performance, typescript]
dependencies: []
---

# useCallback on renderStepContent Still Present in Lens Wizards

## Problem Statement

The PR removed useless `useCallback` from `nextStep`, `prevStep`, and `goToStepIndex` in both lens wizards. However, `renderStepContent` is still wrapped in `useCallback` with an enormous dependency array that includes nearly every piece of state. Since its dependencies (including the now-unwrapped functions) change every render, the memoization provides zero benefit — it's performance theater that adds cognitive overhead.

## Findings

- **Source**: TypeScript Reviewer (HIGH)
- **Files**:
  - `src/components/lens/LensQAWizard.tsx` line ~549 — `renderStepContent` wrapped in `useCallback` with 15+ deps
  - `src/components/lens/LensSamplesWizard.tsx` line ~472 — same pattern
- **Impact**: No performance benefit; adds complexity and maintenance burden

## Proposed Solutions

1. Remove `useCallback` wrapper, make it a plain function:
   ```typescript
   const renderStepContent = (stepId: string) => {
     // same body
   }
   ```
   - **Effort**: Small (remove wrapper + dependency array in each file)

## Acceptance Criteria

- [ ] `renderStepContent` is a plain function in LensQAWizard
- [ ] `renderStepContent` is a plain function in LensSamplesWizard
- [ ] Build passes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-21 | Created from PR #25 code review | useCallback with all-state deps is worse than no memoization |
