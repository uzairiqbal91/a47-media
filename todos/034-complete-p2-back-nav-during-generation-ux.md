---
status: pending
priority: p2
issue_id: "034"
tags: [code-review, ux, frontend-races, wizard-overhaul]
dependencies: []
---

# Back-Navigation During Active Generation — UX Not Specified

## Problem Statement

The plan prescribes AbortController + epoch guards for race conditions during back-navigation, but does NOT specify the UX behavior: should Back/accordion headers be DISABLED during active generation (trapping the user), or ENABLED with a cancellation confirmation ("Generation will be cancelled. Continue?")?

Additionally, the plan's `handleStepChange` does not mention aborting in-flight fetches. AbortController cleanup only fires on component unmount, but WizardAccordion may keep step components mounted during exit animation.

## Findings

- **Source**: Spec Flow Analyzer (GAP 4.4), Frontend Races Reviewer, Architecture Strategist
- WizardAccordion uses `{isActive && (...)}` — component unmounts after exit animation, NOT immediately
- During exit animation window, in-flight fetch can resolve and write stale data
- `handleStepChange` clears downstream state but does not invalidate in-flight operations
- Three generation steps affected: Step 4 (angles), Step 5 (storyboard), Step 6 (content)

## Proposed Solutions

**Option A: Enabled with cancellation confirmation (Recommended)**
- Back/accordion always clickable
- Show: "Generation in progress. Going back will cancel it. Continue?"
- On confirm: increment global epoch + abort active controllers + clear downstream state
- Effort: Medium

**Option B: Disabled during generation**
- Disable accordion headers and Back button while `isGenerating`
- Simpler but traps the user
- Effort: Small

Both options require: `handleStepChange` must call `cancelAllPendingOperations()` or the orchestrator must increment a global epoch that all steps check.

## Acceptance Criteria

- [ ] UX behavior specified for back-nav during generation
- [ ] `handleStepChange` aborts in-flight fetches across all steps
- [ ] No stale data written after back-navigation confirmed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Technical fix exists but UX decision needed |
