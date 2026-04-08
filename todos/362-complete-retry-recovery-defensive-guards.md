---
status: complete
priority: p2
issue_id: "362"
tags: [code-review, quality, pr-177]
dependencies: []
---

# Retry recovery missing defensive null check and CAS guard

## Problem Statement
1. `row.external_task_id!` non-null assertion — query filters null but TypeScript doesn't narrow from PostgREST filters. Add `if (!row.external_task_id) continue` guard.
2. No CAS transition on retry recovery rows — two overlapping cron invocations could both claim the same failed row. Main reupload loop uses CAS (`pending → uploading`) but retry doesn't.

## Proposed Solutions
### Option A: Add both guards (Recommended)
- Add null check before pollWanJob call
- Add CAS transition: `failed → uploading` before re-polling
- **Effort**: Small (10 min)

## Acceptance Criteria
- [ ] No non-null assertions on external_task_id
- [ ] Retry recovery uses CAS to prevent duplicate work
