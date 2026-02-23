---
status: pending
priority: p3
issue_id: "059"
tags: [code-review, wizard-overhaul, performance, react]
dependencies: []
---

# React.memo Ineffective Without Memoized Props

## Problem Statement

The plan wraps `WizardCard` in `React.memo` for performance, but if parent components pass new array/object references on each render (e.g., `badges={[{...}, {...}]}` inline), `React.memo` will always re-render because reference equality fails. The memo becomes a false optimization that adds complexity without benefit.

## Findings

- **Source**: Performance Oracle, Code Simplicity Reviewer
- `React.memo` does shallow comparison of props
- Inline arrays/objects create new references every render
- Badge arrays for lens cards, format cards, and angle cards are likely constructed inline
- Either memoize the badge props with `useMemo` in the parent, or don't use `React.memo` at all

## Proposed Solutions

1. **Use `React.memo` with a custom comparator** that deep-compares badge values:
   ```typescript
   React.memo(WizardCard, (prev, next) =>
     prev.title === next.title &&
     prev.isSelected === next.isSelected &&
     JSON.stringify(prev.badges) === JSON.stringify(next.badges)
   )
   ```
2. **Skip `React.memo` entirely** — premature optimization for a component rendered 3-10 times.
3. **Memoize badge arrays in parent components** with `useMemo`.
- **Effort**: Tiny (either remove memo or add comparator)

## Acceptance Criteria

- [ ] WizardCard either uses effective memoization or no memoization
- [ ] No false optimizations that add complexity without benefit

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | React.memo is only effective when props have stable references |
