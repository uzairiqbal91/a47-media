---
status: ready
priority: p2
issue_id: "298"
tags: [code-review, architecture, plan-review, mission-control]
dependencies: []
---

# Agent Tasks Need True CAS State Transition (Intermediate Status)

## Problem Statement

The codebase has a proven learning: CAS transitions must use a REAL state change. Setting a column to the same value (`processing → processing`) is a no-op — both concurrent handlers match the WHERE clause. The video system learned this the hard way and introduced `downloading` as an intermediate status.

Agent tasks will face the same race: webhook completion callback + cron polling can both try to claim a `processing` task simultaneously.

**Agents:** Learnings Researcher (L2, L8)

## Proposed Solutions

Agent task status flow should be:
```
pending → processing → executing → completed/failed/cancelled
```

- `processing`: task picked up by worker, building context
- `executing`: agent loop running (CAS transition from processing)
- Only one handler wins `processing → executing`; loser gets null from `.maybeSingle()` and bails
- On transient failure: catch block resets to `processing` for retry

Also apply TOCTOU fix from learnings: stale cleanup must re-fetch after UPDATE to verify which rows actually transitioned before refunding credits.

**Effort:** Small | **Risk:** Low (proven pattern)

## Acceptance Criteria

- [ ] Agent tasks use intermediate `executing` status for CAS claims
- [ ] Stale cleanup verifies transitions before refunding
- [ ] Status CHECK constraint includes `executing`
- [ ] DELETE handler includes all intermediate statuses

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Learnings Researcher) | Same race condition as video webhook/polling — same fix |

## Resources

- `docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`
- `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`
