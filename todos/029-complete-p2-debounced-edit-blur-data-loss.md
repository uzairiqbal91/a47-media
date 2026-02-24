---
status: complete
priority: p2
issue_id: "029"
tags: [code-review, frontend-races, wizard-overhaul]
dependencies: []
---

# Debounced Inline Edit + Blur Causes Data Loss

## Problem Statement

The plan's proposed inline editing pattern (Phase 5.5) has a race condition: the debounced sync may fire AFTER `onBlur`, overwriting the final value with a stale intermediate one. Users will lose their last keystrokes when clicking away from an editing field.

## Findings

- **Source**: Frontend Races Reviewer (HIGH severity), Performance Oracle
- Scenario: User types "Hello Wor" → debounce scheduled. Types "ld" (now "Hello World") → immediately clicks away. `onBlur` fires "Hello World". Then debounce fires "Hello Wor" 50ms later. Parent state: "Hello Wor".
- Additionally: `onBlur` closure may capture stale `localValue` (the render-time value, not current typed value)
- Additionally: `onUpdateField` does `JSON.parse(JSON.stringify(editedStoryboard))` on every call — deep clone even with debouncing

## Proposed Solutions

```typescript
const localValueRef = useRef(localValue)
localValueRef.current = localValue

const handleBlur = useCallback(() => {
  debouncedSync.cancel()  // Cancel pending debounce
  onUpdateField(fieldPath, localValueRef.current)  // Use ref for latest value
}, [onUpdateField, fieldPath, debouncedSync])
```

Also cancel debounce on Escape key and on component unmount.
- **Effort**: Small (5 lines added to inline edit component)

## Acceptance Criteria

- [ ] `debouncedSync.cancel()` called on blur
- [ ] `onBlur` reads from ref, not closure
- [ ] Debounce cancelled on Escape and unmount
- [ ] No data loss when user types then immediately clicks away

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Classic debounce+blur race — cancel pending debounce before firing final save |
