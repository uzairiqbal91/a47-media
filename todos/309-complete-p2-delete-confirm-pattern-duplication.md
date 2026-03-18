---
status: pending
priority: p2
issue_id: "309"
tags: [code-review, simplicity, duplication, pr-122]
dependencies: []
---

# Delete confirmation pattern duplicated 3x in VideoRow.tsx

## Problem Statement

The `showConfirm` / `isDeleting` / `handleDelete` two-click-to-confirm pattern is copy-pasted across `FailedRow`, `CancelledRow`, and completed `VideoRow` — ~20 lines repeated 3 times with identical state, handler logic, and near-identical JSX.

## Findings

- **TypeScript Reviewer**: HIGH — textbook extraction candidate.
- **Simplicity Reviewer**: ~40 LOC reduction if extracted.

## Proposed Solutions

Extract a `DeleteConfirmButton` component that encapsulates `showConfirm`, `isDeleting`, and the Yes/No/trash-icon toggle. Accepts `onDelete: () => Promise<void>`.

- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/components/ai-videos/VideoRow.tsx` (3 locations)

## Acceptance Criteria
- [ ] Single `DeleteConfirmButton` component used by all 3 row types
- [ ] Delete UX is identical across all row types by definition

## Work Log
- 2026-03-18: Created from PR #122 code review
