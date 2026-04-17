---
name: Webhook silently ACKs unknown event types with no logging
description: Makes debugging Post for Me integration regressions harder and hides schema drift
type: observability
status: pending
priority: p3
issue_id: 373
tags: [code-review, pr-196, observability]
dependencies: []
---

# Webhook silently ACKs unknown event types with no logging

## Problem Statement

`src/app/api/social/webhook/route.ts:67-70` returns 200 for unknown events without logging. If Post for Me adds new event types or changes naming, regressions go undetected. Same file at `74`: `console.error` fires on failure but no observability beyond the log line.

Low-priority polish; worth fixing while the code is new.

## Findings

- `src/app/api/social/webhook/route.ts:67-70` — default branch silently returns.
- No Sentry / structured logging elsewhere in the handler.

## Proposed Solutions

**Option 1 — Log unknown events with event name and keys (recommended).**
`console.warn('[social-webhook] Unknown event', { event, dataKeys: Object.keys(data) })`. Opens the door to metric-based alerting later.
Effort: S.

**Option 2 — Send to Sentry with tag `webhook:unknown_event`.**
If Sentry is wired up for the app, add a breadcrumb or captureMessage. Confirm Sentry is configured first.
Effort: S.

## Recommended Action

Option 1.

## Technical Details

- **Affected files**:
  - `src/app/api/social/webhook/route.ts`

## Acceptance Criteria

- [ ] Unknown events produce a `console.warn` with event name.

## Work Log

_2026-04-17_ — Finding raised in PR #196 review.

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/196
