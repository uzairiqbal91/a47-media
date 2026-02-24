---
status: pending
priority: p3
issue_id: "058"
tags: [code-review, wizard-overhaul, accessibility, ux]
dependencies: []
---

# Keyboard Navigation + ARIA Roles for Card Slider

## Problem Statement

The plan's CardSlider component has no keyboard navigation or ARIA roles specified. Users who navigate with keyboard (Tab, Arrow keys) or use screen readers cannot interact with the card slider effectively.

## Findings

- **Source**: SpecFlow Analyzer, Code Simplicity Reviewer
- WAI-ARIA carousel pattern requires: `role="group"`, `aria-roledescription="slide"`, `aria-label` on each card
- Navigation dots need `role="tablist"` and `role="tab"` semantics
- Arrow key navigation should move between cards
- Reduced motion support: honor `prefers-reduced-motion` media query
- This affects Step 2 (lens), Step 3 (sub-formats), and Step 4 (angles)

## Proposed Solutions

1. **Add ARIA roles to CardSlider:**
   - Container: `role="region"` + `aria-roledescription="carousel"` + `aria-label`
   - Each card: `role="group"` + `aria-roledescription="slide"`
   - Nav dots: `role="tablist"` with `role="tab"` per dot
2. **Add keyboard handlers:** Left/Right arrow keys navigate cards.
3. **Respect `prefers-reduced-motion`:** Disable animations when user prefers reduced motion.
- **Effort**: Small-Medium (ARIA attributes + keyboard handler + media query)

## Acceptance Criteria

- [ ] Card slider has proper ARIA roles
- [ ] Arrow keys navigate between cards
- [ ] Screen reader announces card position ("slide 2 of 5")
- [ ] Animations disabled when `prefers-reduced-motion` is set

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | All interactive components need keyboard navigation and ARIA roles |
