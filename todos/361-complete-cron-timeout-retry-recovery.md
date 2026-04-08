---
status: complete
priority: p2
issue_id: "361"
tags: [code-review, performance, pr-177]
dependencies: []
---

# Reupload cron may exceed 120s maxDuration with retry recovery

## Problem Statement
The reupload cron now does 4 jobs: stale reset, expire old, batch reupload (up to 10), and retry recovery (2 DashScope re-polls + downloads). With REUPLOAD_BATCH_SIZE=10, main batch can take 80-100s. Adding 2 retries pushes past 120s maxDuration. Flagged by 3 agents.

## Proposed Solutions
### Option A: Time budget guard (Recommended)
Record `Date.now()` at start. Before retry recovery, check if elapsed > 90s. If so, skip retries this cycle.
- **Effort**: Small (5 min)

### Option B: Separate cron for retries
Extract retry recovery to `/api/cron/ai-video-retry` on a 5-min schedule.
- **Effort**: Medium (30 min)

## Acceptance Criteria
- [ ] Cron cannot exceed 120s maxDuration even under peak load
- [ ] Retry recovery skipped gracefully when time budget exhausted
