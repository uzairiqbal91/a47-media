---
status: pending
priority: p1
issue_id: "222"
tags: [code-review, frontend, race-condition, pr-114]
dependencies: []
---

# InstagramPostModal Race Condition -- Concurrent State Overwrites

## Problem Statement
`src/components/library/InstagramPostModal.tsx` (lines 44-96) fires two concurrent async operations that both write to `modalState`:
1. Account loading (line 53): sets `loading_accounts`, then `idle`
2. Image loading (line 75): sets `loading_images`, then `idle`

Whichever resolves first sets `modalState` to `idle`, enabling the submit button while the other fetch is still in-flight. The `modalState` dependency in the useEffect array (line 97) can also cause re-trigger loops.

Same issue exists in `LinkedInPostModal.tsx` (line 72).

## Findings
- Two `.then()` callbacks interleave unpredictably
- `modalState` in useEffect deps creates dependency cycle (effect sets the state it depends on)
- Submit button can be enabled while accounts are still loading
- Guard at line 46 is fragile -- relies on `modalState` not being `idle` or `error`

## Proposed Solutions

### Option A: Separate Boolean Flags (Recommended)
Use `isLoadingAccounts` and `isLoadingImages` booleans instead of overloading `modalState`.
- **Pros**: Eliminates race, simple to implement, removes deps cycle
- **Cons**: Two more state variables
- **Effort**: Small
- **Risk**: Low

### Option B: Promise.all with Single Loading State
Combine both fetches with `Promise.all`, single `loading` state.
- **Pros**: Clean single-loading UX
- **Cons**: Both must complete before showing form (slower perceived load)
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] No race condition between account and image loading
- [ ] `modalState` removed from useEffect dependency array
- [ ] Submit button disabled until ALL loading is complete
- [ ] Same fix applied to LinkedInPostModal.tsx

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 performance + TypeScript review | |
