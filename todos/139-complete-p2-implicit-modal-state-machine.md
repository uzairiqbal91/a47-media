---
status: pending
priority: p2
issue_id: "139"
tags: [code-review, quality, state-management]
dependencies: []
---

# YouTube Modal Uses 3 Independent Booleans Instead of Discriminated Union

## Problem Statement

The YouTube upload modal state is managed via `uploadingToYoutube` (boolean), `youtubeUploadSuccess` (boolean), and `youtubeUploadError` (string|null). This creates 8 possible combinations but only 4 are valid (form, uploading, success, error). Nothing prevents invalid states like `success=true AND error="something"`.

## Findings

- **Source**: Code Simplicity Reviewer, TypeScript Reviewer
- **File**: `src/components/video/VideoStudio.tsx`

## Proposed Solutions

### Option A: Single state variable with discriminated union
```typescript
type YoutubeModalState =
  | { phase: 'form' }
  | { phase: 'uploading' }
  | { phase: 'success' }
  | { phase: 'error'; message: string }
```
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Impossible states are unrepresentable
- [ ] Modal rendering uses single state check

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
