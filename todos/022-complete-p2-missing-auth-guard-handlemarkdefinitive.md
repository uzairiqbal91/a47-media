---
status: pending
priority: p2
issue_id: "022"
tags: [code-review, security, typescript]
dependencies: []
---

# Missing Auth Null Check in handleMarkDefinitive (Lens Wizards)

## Problem Statement

The PR added proper `if (!user)` guards in `handleSave` for both LensQAWizard and LensSamplesWizard. However, `handleMarkDefinitive` in both wizards still uses `user?.id` with optional chaining instead of a proper null guard. If the user's session expires between page load and clicking "Approve & Finish", `publisher_id` would be `undefined`, potentially creating orphaned lens records.

## Findings

- **Source**: Security Sentinel (HIGH), TypeScript Reviewer (CRITICAL)
- **Files**:
  - `src/components/lens/LensQAWizard.tsx` — `handleMarkDefinitive` uses `user?.id` without guard
  - `src/components/lens/LensSamplesWizard.tsx` — same issue
- **Risk**: Data integrity — orphaned lens record with null publisher_id

## Proposed Solutions

1. Add the same `if (!user)` guard used in `handleSave`:
   ```typescript
   if (!user) {
     setError('You must be logged in to save a lens')
     return
   }
   ```
   Then change `user?.id` → `user.id`
   - **Effort**: Small (4 lines per file, ~5 minutes)

## Acceptance Criteria

- [ ] `handleMarkDefinitive` in LensQAWizard has explicit null check for user
- [ ] `handleMarkDefinitive` in LensSamplesWizard has explicit null check for user
- [ ] `user?.id` changed to `user.id` after guard in both files
- [ ] Build passes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-21 | Created from PR #25 code review | Auth guard was added to handleSave but missed in handleMarkDefinitive |
