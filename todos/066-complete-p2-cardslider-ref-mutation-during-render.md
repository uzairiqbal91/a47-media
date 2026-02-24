---
status: complete
priority: p2
issue_id: "066"
tags: [code-review, react, render-purity]
dependencies: []
---

# CardSlider Mutates Refs During Render Phase

## Problem Statement
`CardSlider.tsx` writes to `directionRef` and `prevIndexRef` during the render phase (lines 26-29). In React 18 strict mode and with concurrent features, render functions should be pure — side effects during render can cause subtle bugs.

## Findings
- **Source**: TypeScript Reviewer
- Code computes direction from index delta and writes to refs during render
- Works in practice because refs are mutable, but violates React purity rules
- Could cause issues with React concurrent features

## Proposed Solutions
Move the logic into a `useEffect`:
```typescript
useEffect(() => {
  if (activeIndex !== prevIndexRef.current) {
    directionRef.current = activeIndex > prevIndexRef.current ? 1 : -1
    prevIndexRef.current = activeIndex
  }
}, [activeIndex])
```
- **Effort**: Small
- **Risk**: Low (may cause one-frame stale direction, but AnimatePresence custom prop handles this)

## Acceptance Criteria
- [ ] Ref writes moved out of render phase
- [ ] Animation direction still works correctly

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From code review |
