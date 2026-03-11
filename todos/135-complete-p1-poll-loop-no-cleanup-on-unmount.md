---
status: pending
priority: p1
issue_id: "135"
tags: [code-review, performance, react, memory-leak]
dependencies: []
---

# Poll Loop Has No Cleanup on Unmount — Memory Leak + Racing Polls

## Problem Statement

The `poll()` function in `VideoStudio.tsx` is launched as fire-and-forget (`poll()` without `await`) inside `handleYoutubeUpload`. If the user closes the modal or navigates away, the `while` loop continues running for up to 3 minutes, calling `setState` on a potentially unmounted component. If the user clicks "Try Again", a second polling loop starts while the first is still running, causing conflicting state updates.

## Findings

- **Source**: Performance Oracle, TypeScript Reviewer, Code Simplicity Reviewer (all flagged independently)
- **File**: `src/components/video/VideoStudio.tsx`, `poll()` function inside `handleYoutubeUpload`
- **Impact**: Multiple concurrent polling loops each making Supabase queries every 5s for up to 3 minutes. State updates on unmounted components.
- **Known Pattern**: `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md` recommends extending `useVideoPolling` hook with abort support.

## Proposed Solutions

### Option A: AbortController ref (Recommended)
Use a `useRef<AbortController>` to track the active poll. Cancel on modal close and before starting new polls.
- **Pros**: Simple, idiomatic, abort signal is checked per iteration
- **Cons**: Minimal
- **Effort**: Small
- **Risk**: Low

### Option B: Remove polling entirely, rely on notifications
The server already creates notifications on success/failure. The old code showed "Upload started!" without polling. Notifications are a better UX for long-running operations.
- **Pros**: Removes ~30 lines of complexity, no state management issues
- **Cons**: User doesn't see real-time status in the modal
- **Effort**: Small
- **Risk**: Low

## Recommended Action
<!-- Filled during triage -->

## Technical Details
- **Affected files**: `src/components/video/VideoStudio.tsx`
- **Components**: `VideoStudio` — `handleYoutubeUpload`, `handleCloseYoutubeModal`

## Acceptance Criteria
- [ ] Closing the YouTube modal stops any active polling loop
- [ ] Clicking "Try Again" cancels previous poll before starting new one
- [ ] No `setState` calls after component unmount
- [ ] No concurrent polling loops possible

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | Multiple agents flagged independently |

## Resources
- PR #97
- `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md`
