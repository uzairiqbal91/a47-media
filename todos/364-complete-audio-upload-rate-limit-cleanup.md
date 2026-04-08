---
status: complete
priority: p3
issue_id: "364"
tags: [code-review, security, pr-177]
dependencies: []
---

# Audio upload: no rate limiting, no orphan cleanup, dead config

## Problem Statement
Three minor issues consolidated:

1. **No rate limiting**: An authenticated user can upload unlimited 15MB audio files. No per-user cap like `MAX_USER_CONCURRENT_IMAGES`.
2. **No orphan cleanup**: Uploaded audio persists even if never used for generation. Pre-existing pattern (same as upload-frame).
3. **audioMinDuration/audioMaxDuration in model config never validated**: Config fields exist but neither upload endpoint nor POST handler checks audio duration against bounds. Either implement validation or remove dead config with a TODO comment.

## Proposed Solutions
### Option A: Follow-up ticket
Track as future work — credits are the natural rate limiter for generations, and storage costs are low for an internal tool.
- **Effort**: None now

### Option B: Add rate limit + cleanup cron
- **Effort**: Medium (1-2 hours)

## Acceptance Criteria
- [ ] Either validation added for audioMinDuration/audioMaxDuration, or TODO comment explaining they're for future use
