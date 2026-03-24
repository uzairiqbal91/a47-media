---
status: ready
priority: p2
issue_id: "300"
tags: [code-review, performance, plan-review, mission-control]
dependencies: []
---

# Missing Database Indexes + Redundant Index Cleanup

## Problem Statement

The plan defines several indexes but misses key query patterns and includes one redundant index.

**Agents:** Performance Oracle (P10)

## Findings

**Missing:**
- `agent_tasks(status, created_at ASC)` — for drain function pending task pickup
- `agent_tasks(workspace_id, created_at DESC)` — for recent tasks in workspace status
- `agent_conversations(workspace_id, created_at DESC)` — for listing conversations
- `content_outputs(client_workspace_id, created_at DESC)` without review_status filter — for "all content" library view

**Redundant:**
- `idx_cwm_user` (line 164) on `(user_id)` is redundant with `idx_cwm_user_first` (line 227) on `(user_id, workspace_id)` — the latter serves both queries. Drop `idx_cwm_user`.

**Effort:** Small | **Risk:** Low

## Acceptance Criteria

- [ ] Missing indexes added to migration SQL
- [ ] Redundant `idx_cwm_user` removed
- [ ] Plan updated

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Performance Oracle) | Define indexes alongside the queries they serve |
