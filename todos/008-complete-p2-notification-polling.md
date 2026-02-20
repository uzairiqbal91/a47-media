---
status: pending
priority: p2
issue_id: "008"
tags: [code-review, performance]
dependencies: []
---

# Notification Polling Runs Unconditionally Every 30 Seconds

## Problem Statement

`NotificationBell` fires API requests every 30s regardless of tab visibility, user activity, or dropdown state. With 100 concurrent users, this produces 200 requests/minute.

## Findings

- **Source**: Performance Oracle (CRITICAL-3)
- **File**: `src/components/notifications/NotificationBell.tsx` (line 33)

## Proposed Solutions

### Option A: Visibility-gated polling
- Only poll when `document.visibilityState === 'visible'`
- Increase interval to 60s
- Fetch immediately on visibility change (tab focus)
- **Effort**: Small (15 min)

### Option B: Supabase Realtime subscriptions
- Replace polling with real-time channel subscription
- **Pros**: Zero polling, instant updates
- **Cons**: More complex setup
- **Effort**: Medium (1 hr)

## Acceptance Criteria

- [ ] No requests fired when tab is hidden
- [ ] Polling interval reasonable (60s+)
- [ ] Immediate fetch on tab focus

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-20 | Created from PR #24 code review | |
