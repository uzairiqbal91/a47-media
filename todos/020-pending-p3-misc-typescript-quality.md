---
status: pending
priority: p3
issue_id: "020"
tags: [code-review, typescript, quality]
dependencies: []
---

# Miscellaneous TypeScript Quality Issues

## Problem Statement

Collection of smaller TypeScript quality issues found across the codebase:
1. 33 instances of `catch (error: any)` -- should use `error instanceof Error` pattern
2. `user?.id` used without null check before DB insert in LensQAWizard (line 143) and LensSamplesWizard (line 132)
3. Duplicate import in extract route (lines 2-3): `createClient` and `createServiceClient` from same module
4. Useless `useCallback` in lens wizards -- dependency array includes all state, provides zero memoization
5. 215 inline `font-['Saira_Semi_Condensed',sans-serif]` strings -- should be Tailwind utility class
6. `bg-white` used in `DynamicHub.tsx` instead of `bg-card`
7. Inline SVG chevrons instead of lucide-react `ChevronRight` icon

## Findings

- **Source**: TypeScript Reviewer (HIGH-6, HIGH-7, MEDIUM-9, MEDIUM-10, MEDIUM-12, LOW-14, LOW-15, CRITICAL-3)

## Proposed Solutions

- Fix each item individually, prioritize user?.id null check (data integrity)
- **Effort**: Medium (1-2 hrs for all items)

## Acceptance Criteria

- [ ] `catch (error: any)` replaced with `catch (error)` + `instanceof Error`
- [x] `user?.id` guarded with null check before DB operations
- [x] Duplicate import combined (done in P2-011)
- [x] Useless `useCallback` removed from lens wizards
- [ ] Font utility classes created and used
- [x] `bg-white` replaced with `bg-card` in DynamicHub.tsx

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
| 2026-02-21 | Fixed user?.id null check, removed useless useCallback, bg-white→bg-card, duplicate import (P2) | Remaining: catch(error:any) + font utility classes are low-value/high-churn changes |
