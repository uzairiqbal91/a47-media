---
status: complete
priority: p2
issue_id: "032"
tags: [code-review, frontend-races, wizard-overhaul]
dependencies: []
---

# Scroll-Spy 1200ms Hardcoded Timeout — Use `scrollend` Event

## Problem Statement

The plan's `useScrollSpy` hook uses `setTimeout(1200)` to suppress IntersectionObserver during `scrollIntoView`. This is fragile: scroll duration varies by browser (Chrome ~500ms, Safari spring physics ~800ms+), distance scrolled, and reduced-motion preferences (0ms). Creates dead zones or premature re-enable.

## Findings

- **Source**: Frontend Races Reviewer (MEDIUM), Architecture Strategist, Pattern Recognition Specialist
- All three reviewers independently flagged this as fragile
- `scrollend` event supported in Chrome 114+, Firefox 109+, Safari 18+ (all modern browsers since 2023)
- With reduced-motion: scroll completes instantly but observer is suppressed for 1200ms — confusing dead zone

## Proposed Solutions

Use `scrollend` event with timeout fallback:
```typescript
const scrollToSection = useCallback((sectionId: string) => {
  isProgrammaticRef.current = true
  setActiveSection(sectionId)
  document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' })

  const container = containerRef.current
  if (container && 'onscrollend' in container) {
    container.addEventListener('scrollend', () => {
      isProgrammaticRef.current = false
    }, { once: true })
  } else {
    setTimeout(() => { isProgrammaticRef.current = false }, 1500)
  }
}, [])
```
- **Effort**: Small (10 lines)

## Acceptance Criteria

- [ ] `scrollend` event used when available
- [ ] Timeout fallback for older browsers
- [ ] No dead zone with `prefers-reduced-motion`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | scrollend is well-supported in 2026 — use feature detection |
