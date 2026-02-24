---
status: complete
priority: p2
issue_id: "052"
tags: [code-review, wizard-overhaul, performance, animation]
dependencies: []
---

# Carousel Animation 250ms Too Slow — Reduce to 150ms

## Problem Statement

The plan specifies 250ms for carousel card transitions. For a card slider that responds to direct user clicks (not auto-play), 250ms feels sluggish. Users expect near-instant feedback when clicking navigation dots or arrows.

## Findings

- **Source**: Performance Oracle
- 250ms is appropriate for page-level transitions but slow for card navigation
- Industry standard for card/tab switches: 150ms or less
- Material Design recommends 150ms for small component transitions
- The shimmer hover effect (CSS gradient sweep) also contributes to perceived delay if stacked with transition

## Proposed Solutions

1. **Reduce carousel transition duration to 150ms.**
2. **Use `spring` type in Framer Motion** instead of `tween` — springs feel more natural and responsive:
   ```typescript
   transition: { type: 'spring', stiffness: 400, damping: 30 }
   ```
3. Keep 250ms only for the initial enter animation (first mount).
- **Effort**: Tiny (one value change)

## Acceptance Criteria

- [ ] Card carousel transitions complete in ≤150ms
- [ ] Transitions feel responsive to direct user interaction
- [ ] No jarring or abrupt motion

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Direct-interaction transitions should be 150ms or less; auto-play can be slower |
