---
status: pending
priority: p1
issue_id: "237"
tags: [code-review, performance, security, social-posting, pr-116]
dependencies: []
---

# X video processing poll loop has no timeout guard

## Problem Statement

In `src/app/api/x/post-video/route.ts` (lines 357-370), the `while` loop that polls X's media processing status has no maximum iteration count or elapsed time guard. If X's API returns `in_progress` indefinitely (or `check_after_secs` is 0/missing), the loop runs until Vercel kills the function at `maxDuration=300`. The post is then left in `uploading` status with no error recorded until the 15-minute stale cleanup runs.

Additionally, the loop does not validate the terminal state is `"succeeded"` before proceeding to tweet creation -- an unexpected state string would exit the loop silently.

## Findings

- Security, performance, and architecture agents all flagged this
- Instagram's `pollUntilReady` at `/api/instagram/post-carousel/route.ts` already uses `maxRetries=20` + `intervalMs=5000` -- good pattern to follow
- Worst-case budget analysis: download (30s) + upload (120s) + poll (unbounded) + tweet (2s) = only 30s headroom before 300s timeout

## Proposed Solutions

### Option A: Add iteration count + elapsed time guard (Recommended)
```typescript
const MAX_POLL_ITERATIONS = 30
const MAX_POLL_MS = 240_000 // 4 min, leaving 1 min for tweet creation
const pollStart = Date.now()
let iterations = 0

while (processingInfo.state === "pending" || processingInfo.state === "in_progress") {
    if (++iterations > MAX_POLL_ITERATIONS || Date.now() - pollStart > MAX_POLL_MS) {
        throw new Error("Video processing timed out on X")
    }
    // ... existing poll logic
}

// Validate terminal state
if (processingInfo.state !== "succeeded") {
    throw new Error(`Video processing ended with unexpected state: ${processingInfo.state}`)
}
```
- **Pros**: Simple, safe, follows Instagram pattern
- **Cons**: None
- **Effort**: Small (15 min)
- **Risk**: None

## Acceptance Criteria
- [ ] Poll loop has max iteration count
- [ ] Poll loop has max elapsed time check
- [ ] Terminal state validated before proceeding to tweet creation
- [ ] Error produces a clear message that triggers `handlePostFailure`

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | Instagram pattern is good reference |

## Resources
- PR #116
- Instagram poll pattern: `src/app/api/instagram/post-carousel/route.ts`
