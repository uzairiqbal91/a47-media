---
status: pending
priority: p3
issue_id: "037"
tags: [code-review, simplification, wizard-overhaul]
dependencies: []
---

# Plan Simplification: Reduce Phases, Drop YAGNI Abstractions

## Problem Statement

Multiple reviewers (DHH, Simplicity, Architecture) identified opportunities to simplify the plan before implementation. The plan accumulated scope from 10 research agents, not all of which serve the stated UX goal.

## Findings

- **Source**: Code Simplicity Reviewer, DHH Reviewer
- Phase 3 (Lens) is thin enough to merge into Phase 1 → 5 phases instead of 6
- `useScrollSpy` hook has single consumer — inline in StoryboardSectionView instead
- Generation epoch counter is redundant with AbortController — drop epoch, keep abort
- `downloadText()` is YAGNI — no existing text download path, add when validated
- Back-navigation confirmation dialog may be unnecessary friction — consider starting without it
- Composite `Step1RightPanel` with CSS `hidden` is complex — scroll position restoration via ref (4 lines) may suffice
- Shared component extraction before implementation is premature — extract after seeing actual duplication
- Out-of-scope research findings (SSRF, Figma parallelization, DB indexes) should be separate tickets

## Proposed Solutions

Apply these simplifications to the plan before starting implementation:
1. Merge Phase 3 into Phase 1 (lens simplification alongside orchestrator changes)
2. Drop `src/hooks/useScrollSpy.ts` — inline ~20 lines in StoryboardSectionView
3. Drop epoch counter — AbortController is sufficient
4. Drop `downloadText()` from `src/lib/downloads.ts`
5. Start without back-nav confirmation dialog — add based on user testing
6. Try scroll position ref before composite Step1RightPanel pattern
7. Move security/performance findings to separate tickets
8. Defer shared component extraction to post-implementation
- **Effort**: Small (plan edits only)

## Acceptance Criteria

- [ ] Plan simplified before implementation begins
- [ ] Out-of-scope items tracked as separate tickets
- [ ] Implementation starts with minimal viable abstractions

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | DHH: "Stop planning. Start building." |
