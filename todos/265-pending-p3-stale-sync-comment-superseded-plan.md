---
status: pending
priority: p3
issue_id: "265"
tags: [code-review, cleanup, pr-118]
dependencies: []
---

# Cleanup: Stale Sync Comment + Superseded Plan Doc

## Problem Statement

1. The webhook route file header (lines 9-10) says "Keep in sync if that logic changes" but the upload logic is now shared via `uploadVideoToStorage`. Comment is stale.

2. `docs/plans/2026-03-13-feat-byteplus-tos-video-storage-migration-plan.md` (370 lines) is explicitly superseded by the 2026-03-15 plan. Shipping both is confusing.

3. `docs/hackathon.md` (499 lines) is operational planning, not code documentation. Should be a separate commit.

4. `src/lib/carousel/template-layers.ts` change (9 lines) is unrelated to the PR scope.

## Proposed Solutions

- Remove or update the stale sync comment in webhook route
- Remove superseded plan doc from this PR
- Move `hackathon.md` to a separate commit
- Move `template-layers.ts` change to a separate commit

## Technical Details

- **Affected files**: `src/app/api/webhook/byteplus-video/route.ts`, `docs/plans/`, `docs/hackathon.md`, `src/lib/carousel/template-layers.ts`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | Architecture + Simplicity reviewers flagged |
