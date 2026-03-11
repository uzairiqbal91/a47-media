---
status: pending
priority: p2
issue_id: "140"
tags: [code-review, quality, error-handling]
dependencies: []
---

# Empty catch {} Silently Swallows Polling Errors for 3 Minutes

## Problem Statement

The polling loop in `VideoStudio.tsx` has `catch { // Polling error — continue }`. If Supabase queries fail consistently (network down, auth expired), this silently polls for 3 minutes doing nothing useful.

## Findings

- **Source**: TypeScript Reviewer
- **File**: `src/components/video/VideoStudio.tsx`, poll function catch block

## Proposed Solutions

### Option A: Count consecutive failures, bail after N
After 5 consecutive failures, set error state and stop polling.
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] Consecutive polling failures trigger error state after threshold
- [ ] Polling errors logged to console

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
