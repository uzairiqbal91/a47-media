---
status: pending
priority: p3
issue_id: "056"
tags: [code-review, wizard-overhaul, naming]
dependencies: []
---

# Rename CardCarousel to CardSlider — Naming Collision

## Problem Statement

The plan names the new component `CardCarousel`, but the codebase already has carousel content formats (Carousel 5, Carousel 7, Carousel 10). Having both "CardCarousel" (UI component) and "Carousel" (content format) in the same codebase creates confusion when searching, discussing, or referencing code.

## Findings

- **Source**: Architecture Strategist, Code Simplicity Reviewer
- Existing carousel references: `getTemplatesForCarousel.ts`, `carousel-prompts.ts`, `GENERATE_CAROUSEL_STRUCTURE_DYNAMIC`
- The new component is actually a slider (one card visible at a time with navigation) not a carousel (multiple items visible with scrolling)
- Semantic naming: `CardSlider` accurately describes the behavior

## Proposed Solutions

1. **Rename to `CardSlider`** throughout the plan and implementation.
- **Effort**: Tiny (find-replace in plan)

## Acceptance Criteria

- [ ] Component named `CardSlider` (not `CardCarousel`)
- [ ] No naming collision with content carousel features

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Avoid naming collisions with existing domain terminology |
