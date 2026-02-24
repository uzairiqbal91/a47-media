---
status: pending
priority: p3
issue_id: "081"
tags: [code-review, race-condition, timers]
dependencies: []
---

# KeywordSearchPanel Stage Timers Not Cleared on Re-entry

## Problem Statement
If `handleProcess` is called a second time before stage timers fire, old timers are orphaned because `stageTimerRefs.current` is overwritten without clearing.

## Findings
- **Source**: Frontend Races Reviewer
- **File**: `src/components/wizard/KeywordSearchPanel.tsx`, lines 170-178

## Proposed Solutions
Clear existing timers before setting new ones:
```typescript
stageTimerRefs.current.forEach(clearTimeout)
stageTimerRefs.current = [stageTimer1, stageTimer2]
```
- **Effort**: Trivial
- **Risk**: None

## Work Log
| Date | Action | Notes |
|------|--------|-------|
| 2026-02-23 | Created | From frontend races review |
