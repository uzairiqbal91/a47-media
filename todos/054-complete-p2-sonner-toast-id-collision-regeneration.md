---
status: complete
priority: p2
issue_id: "054"
tags: [code-review, wizard-overhaul, ux, toast]
dependencies: []
---

# Sonner Toast ID Collision on Regeneration (Same runId)

## Problem Statement

The plan uses `runId` as the Sonner toast ID to prevent duplicate notifications per job. But if a user regenerates content for the same run (e.g., clicks "Regenerate"), the same `runId` produces the same toast ID. Sonner will update the existing toast instead of showing a new one — the user might miss the notification entirely if the previous toast was already dismissed.

## Findings

- **Source**: Races Reviewer
- Sonner's `toast.loading('...', { id })` + `toast.success('...', { id })` pattern reuses the same toast slot
- On regeneration: first generation completes → toast shown → dismissed → regeneration completes → toast ID reused → may not re-appear
- This is a subtle UX bug where the user misses completion notifications

## Proposed Solutions

1. **Append a generation counter or timestamp to the toast ID:**
   ```typescript
   const toastId = `${runId}-${Date.now()}`
   ```
2. **Track generation attempt number in Zustand job.** Each regeneration increments the attempt, which becomes part of the toast ID.
3. **Use `toast.dismiss(id)` explicitly before starting regeneration** to clear the old toast slot.
- **Effort**: Tiny (toast ID format change)

## Acceptance Criteria

- [ ] Each generation attempt gets a unique toast ID
- [ ] Regeneration produces a new visible toast notification
- [ ] First-generation toast behavior unchanged

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Toast IDs must be unique per attempt, not per resource |
