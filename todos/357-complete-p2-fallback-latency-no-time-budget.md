---
status: complete
priority: p2
issue_id: "357"
tags: [code-review, performance, pr-176]
dependencies: []
---

# Fallback path worst-case latency (~44 min) with no cumulative time budget

## Problem Statement
When HeyGen fails, the code retries 3 times (exponential backoff) then falls back to OmniHuman (which also retries). Theoretical worst case: 4 HeyGen attempts x 10min poll timeout + backoff delays + OmniHuman fallback = ~44 minutes for a single scene.

In practice, HeyGen likely fails faster than the 10-min timeout, but there is no cumulative time budget to bound total duration.

## Findings
- **HeyGen retry budget**: 4 attempts x 10min timeout + 35s backoff = ~40min worst case
- **OmniHuman fallback**: ~251s additional
- **No per-scene time budget** to short-circuit
- **Known pattern**: `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md` documents how client timeouts don't free provider-side slots

## Proposed Solutions

### Option A: Add cumulative time budget (Recommended)
Add a 15-minute total budget for `generatePresenterVideo()`. If HeyGen retries consume too much time, skip remaining retries and fall to OmniHuman immediately.
- **Effort**: Medium (30 min)
- **Risk**: Low

### Option B: Reduce maxRetries for timeout failures
Distinguish fast 4xx/5xx failures (retry worth it) from slow poll-timeout failures (retry wastes time). Set `maxRetries: 1` for timeout failures.
- **Effort**: Medium (30 min)
- **Risk**: Low

### Option C: Add per-fetch AbortController
Add 30s timeout per individual fetch call to detect hung connections faster.
- **Effort**: Small (15 min)
- **Risk**: None

## Acceptance Criteria
- [ ] Worst-case scene generation time bounded to a reasonable maximum (e.g., 15 min)
- [ ] Timeout failures don't trigger full retry sequence

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-04-08 | Created from PR #176 code review | Performance reviewer flagged as HIGH |

## Resources
- PR #176
- `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md`
