---
status: pending
priority: p1
issue_id: "190"
tags: [code-review, performance, ai-videos, pr-105]
dependencies: []
---

# maxDuration=60 Insufficient for Multi-Quantity Sequential Submissions

## Problem Statement

`src/app/api/ai-videos/route.ts` exports `maxDuration = 60`. Each `submitSeedanceJob` call has a 30s timeout. With quantity=4, worst case is 4 x 30s = 120s of sequential API calls, exceeding the 60s Vercel function limit. Vercel will kill the function mid-submission, creating orphaned external tasks.

## Findings

- **File**: `src/app/api/ai-videos/route.ts`, line 8
- Sequential loop at lines 137-148 with `AbortSignal.timeout(30_000)` per call
- Flagged by: performance-oracle, architecture-strategist, code-simplicity-reviewer

## Proposed Solutions

### Option A: Increase maxDuration to 120 (Simple)
- **Pros**: One-line fix
- **Effort**: Small
- **Risk**: Low — the poll route already uses `maxDuration = 120`

### Option B: Parallelize API submissions with Promise.all
```typescript
const taskIds = await Promise.all(
  Array.from({ length: quantity }, () =>
    submitSeedanceJob(prompt.trim(), seedanceOpts, negativePromptStr)
  )
)
```
- **Pros**: Faster (4 calls in ~30s instead of ~120s), better UX
- **Effort**: Small
- **Risk**: Low — but check if BytePlus rate-limits concurrent submissions per account

### Option C: Both (Recommended)
Increase maxDuration to 120 AND parallelize submissions.

## Acceptance Criteria
- [ ] `maxDuration` sufficient for worst-case quantity=4
- [ ] No Vercel timeout during multi-quantity submissions

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | |

## Resources
- PR #105: https://github.com/andreteow/a47-newsroom-platform-andre/pull/105
- Past solution: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` (maxDuration=120 pattern)
