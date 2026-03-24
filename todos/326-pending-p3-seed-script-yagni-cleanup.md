---
status: pending
priority: p3
issue_id: 326
tags: [code-review, simplicity, pr-131]
dependencies: []
---

# YAGNI: Seed Script Video Rows + Asset Uploads

## Problem Statement

`scripts/stress-test/seed-test-users.ts` lines 122-192 seed 5 dummy completed video rows and upload test video/frame assets. These are for "playback tests" that don't exist in this PR. The `byteplus60` scenario only submits new videos via the API — it doesn't read existing completed rows.

Additionally, the cleanup script has:
- Redundant stuck job reset (Step 2) before unconditional row delete (Step 3)
- SQL verification dump that could be inline checks

## Proposed Solutions

Remove video row seeding + asset uploads from seed script (~70 lines). Remove redundant cleanup steps (~37 lines). Keep them if playback test scenarios are planned for a future PR.

## Acceptance Criteria

- [ ] Seed script only creates auth users + credits (actual stress test prerequisites)
- [ ] OR: Comment documenting which future scenario needs the video seeding

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | ~107 lines of speculative infrastructure |
