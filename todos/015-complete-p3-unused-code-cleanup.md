---
status: pending
priority: p3
issue_id: "015"
tags: [code-review, simplicity]
dependencies: []
---

# Unused Animation Variants, Tooltip Component, CSS Utilities, Duplicate cn()

## Problem Statement

Multiple unused code artifacts exist:
- 8 of 10 animation presets in `animations.ts` are never imported (~50 lines)
- `tooltip.tsx` component has zero imports (32 lines)
- CSS utilities `.text-selection-brand`, `.animate-stagger-*`, `.focus-ring`, `.no-scrollbar` have zero usage
- `src/lib/utils/cn.ts` duplicates `src/lib/utils.ts`
- Chart color tokens (`--chart-1` through `--chart-5`) never referenced

## Findings

- **Source**: Code Simplicity Reviewer (#1, #2, #3, #4)
- **Estimated LOC reduction**: ~115 lines

## Proposed Solutions

- Delete all unused exports, components, and utilities
- Keep only `accordionTransition` and `panelSwap` in animations.ts
- **Effort**: Small (20 min)

## Acceptance Criteria

- [ ] Unused animation presets removed
- [ ] `tooltip.tsx` deleted
- [ ] Duplicate `cn.ts` deleted
- [ ] Unused CSS utilities removed
- [ ] Build still passes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | YAGNI -- add when needed |
