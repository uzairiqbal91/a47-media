---
status: pending
priority: p3
issue_id: "038"
tags: [code-review, accessibility, wizard-overhaul]
dependencies: []
---

# Accessibility Gaps: No Keyboard Nav, Focus Management, or ARIA Live Regions

## Problem Statement

The plan specifies `role="region"` and `aria-label` on right-panel components but provides NO specification for keyboard navigation, focus management on step transitions, screen reader announcements, or keyboard interaction patterns for card grids and inline editing.

## Findings

- **Source**: Spec Flow Analyzer (GAP 7.1, 7.2, 7.3)
- No `aria-live` regions for step change announcements
- No focus management when steps transition (focus drops to body)
- No keyboard-navigable card grids (article browse, format categories, sub-formats)
- No `aria-current` on active TOC item in scroll-spy
- No focus trap in back-navigation confirmation dialog
- No Escape key behavior specified per step
- Inline editing: `aria-label` and `aria-invalid` buried in research notes, not acceptance criteria
- Existing codebase has minimal aria attributes

## Proposed Solutions

Add to each phase's acceptance criteria:
1. Focus moves to step content when step opens
2. Step changes announced via `aria-live="polite"` region
3. Card grids navigable with arrow keys + Enter to select
4. Confirmation dialog has focus trap
5. Inline edit fields have `aria-label`, `aria-invalid`
6. Active TOC item has `aria-current="true"`
7. Escape key: cancel inline edit / dismiss dialog
- **Effort**: Medium (cumulative across all phases)

## Acceptance Criteria

- [ ] Each phase includes accessibility requirements
- [ ] Focus management tested on step transitions
- [ ] Card grids keyboard-navigable

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Accessibility is per-phase work, not a separate phase |
