---
status: pending
priority: p3
issue_id: "108"
tags: [code-review, architecture, duplication, soft-delete]
dependencies: ["102"]
---

# Extract Shared ArchiveConfirmationModal Component

## Problem Statement
The archive dependency modal UI (~90 lines) exists in both `DeleteLensButton.tsx` and `LensCardGrid.tsx`. After #102 (delete dead file), only the LensCardGrid copy remains. If a second archive entry point is ever added (e.g., lens detail page), the modal would be duplicated again.

## Findings
- **Sources**: Architecture Strategist, TypeScript Reviewer
- Modal renders dependency list (automations, default lens) with warning icons
- Currently only one live copy (in LensCardGrid) after dead code cleanup
- Extracting now is proactive — prevents future duplication

## Proposed Solution
Extract `ArchiveConfirmationModal` to `src/components/lens/ArchiveConfirmationModal.tsx`. Accept dependencies list and callbacks as props.
- **Effort**: Small
- **Risk**: None

## Technical Details
- **Affected files**: New `ArchiveConfirmationModal.tsx`, `LensCardGrid.tsx` (import extracted component)

## Acceptance Criteria
- [ ] Shared modal component extracted
- [ ] LensCardGrid uses the extracted component
- [ ] `npm run build` passes

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-28 | Created from code review | Architecture + TypeScript reviewers flagged |

## Resources
- Branch: `feat/soft-delete-lens-protection`
