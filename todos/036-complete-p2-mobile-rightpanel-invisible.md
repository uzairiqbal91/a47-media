---
status: pending
priority: p2
issue_id: "036"
tags: [code-review, ux, wizard-overhaul]
dependencies: []
---

# Mobile: Right Panel Content Invisible After Overhaul

## Problem Statement

The plan moves critical content to the right panel (article browsing, search results, lens detail, format sub-categories, storyboard) which is `hidden md:flex` on mobile. After the overhaul, mobile users will see ONLY left-panel controls with no way to access article lists, lens details, or format sub-categories.

## Findings

- **Source**: Spec Flow Analyzer (GAP 9.1)
- `ContentWizard.tsx` line 253: right panel is `hidden md:flex`
- Plan says "Mobile layout preserved (deferred, no regressions)" but the overhaul CREATES regressions
- Steps 1, 2, 3, and 5 all move essential content from left to right panel
- The brainstorm explicitly defers mobile to a separate iteration

## Proposed Solutions

**Option A: Explicit "desktop only" gate (Simplest)**
- Show "Please use a desktop browser for content creation" on mobile
- Effort: Small (10 lines)

**Option B: Inline right-panel content on mobile**
- On mobile, render right-panel content below left-panel content
- Use conditional `md:hidden` / `hidden md:block` wrappers
- Effort: Medium (per-step mobile layout)

**Option C: Accept the regression and document it**
- Add a "Known Limitations" section to the plan
- Effort: Trivial

## Acceptance Criteria

- [ ] Plan explicitly addresses mobile impact
- [ ] Either: mobile gate, inline rendering, or documented limitation

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | "Deferred" doesn't mean "no regressions allowed" |
