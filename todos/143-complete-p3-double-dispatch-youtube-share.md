---
status: pending
priority: p3
issue_id: "143"
tags: [code-review, quality, simplification]
dependencies: []
---

# Double-Dispatch for YouTube Share Handler

## Problem Statement

`handlePlatformClick` in VideoLibraryGrid checks `platformId === 'youtube' && onShareToYoutube` to call the old handler. `onShareToPlatform` in VideoStudio also re-routes YouTube back to `handleShareToYoutube`. This is redundant — YouTube goes through two different code paths.

## Findings

- **Source**: Code Simplicity Reviewer
- **File**: `src/components/video/VideoLibraryGrid.tsx`, `src/components/video/VideoStudio.tsx`

## Proposed Solutions

### Option A: Remove onShareToYoutube, use onShareToPlatform as single handler
Route all platforms through `onShareToPlatform`. VideoStudio handles YouTube internally.
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Single handler for all platform share actions
- [ ] No backward-compat code path for YouTube

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
