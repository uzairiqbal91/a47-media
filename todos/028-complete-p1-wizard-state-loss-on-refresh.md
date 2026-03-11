---
status: pending
priority: p1
issue_id: "028"
tags: [code-review, ux, wizard-overhaul]
dependencies: []
---

# Wizard State Loss on Page Refresh / Browser Back

## Problem Statement

The wizard stores ALL state in React `useState`. A page refresh or browser back button press resets everything. Users completing a 5-minute, 6-step flow lose all progress with no warning. The plan does NOT address state persistence or `beforeunload` warnings.

After Step 3, the run, angles, and storyboard exist in the database, but the wizard has no mechanism to hydrate from a `runId`. This is the single biggest UX gap in the plan.

## Findings

- **Source**: Spec Flow Analyzer (GAP 5.1, GAP 2.1)
- `ContentWizard.tsx` line 80-91: all state in `useState`, no persistence
- No `beforeunload` handler anywhere in wizard codebase (confirmed by grep)
- Browser back button navigates away from `/dashboard/create` entirely
- Target users produce 5-10 pieces daily — accidental refresh is inevitable
- Existing DB state after each step: runs (Step 3), artifacts/angles (Step 4), artifacts/storyboard (Step 5), content_outputs (Step 6)

## Proposed Solutions

**Option A: `beforeunload` warning (Simplest)**
- Add `window.addEventListener('beforeunload', handler)` when `wizardData.runId` exists
- Warns before refresh/close but cannot prevent browser back
- Effort: Small (10 lines)

**Option B: `sessionStorage` persistence (Recommended)**
- Serialize `wizardData` to `sessionStorage` on every `updateWizardData`
- Rehydrate on mount from `sessionStorage`
- Cleared on wizard completion ("Done" button) or explicit cancel
- Effort: Medium (30 lines)

**Option C: URL-based `?runId=X` with DB hydration**
- Push `?runId=X` into URL after Step 3
- On mount, if `runId` param exists, load run + artifacts from DB and hydrate wizard state
- Most robust but requires hydration logic for each step
- Effort: Large (100+ lines)

## Acceptance Criteria

- [ ] User is warned before losing in-progress wizard state
- [ ] At minimum: `beforeunload` warning when `runId` exists
- [ ] Plan updated with chosen persistence approach

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Biggest UX gap - core user workflow affected |
