---
status: pending
priority: p3
issue_id: "227"
tags: [code-review, ai-videos, frontend, simplification]
dependencies: []
---

# VideoRow Duplicated Delete Confirmation, Icons, and iOS Download Patterns

## Problem Statement

`src/components/ai-videos/VideoRow.tsx` (514 lines) has:
- Delete confirmation pattern (showConfirm + isDeleting + Yes/No buttons) repeated 3 times
- Download/copy/delete SVG icons duplicated 2-4 times each
- iOS vs non-iOS download link pattern repeated twice

## Proposed Solutions

Extract `DeleteButton`, icon components, and `DownloadLink` to reduce ~130 LOC.

- **Effort**: Small-Medium
- **Risk**: Low

## Acceptance Criteria

- [ ] Delete confirmation logic in one place
- [ ] SVG icons defined once, reused
