---
status: ready
priority: p2
issue_id: "299"
tags: [code-review, architecture, plan-review, mission-control]
dependencies: []
---

# Define NOT NULL Cutover Gate for client_workspace_id

## Problem Statement

The plan makes `client_workspace_id` nullable on existing tables for backward compatibility. But does not specify when or how it becomes NOT NULL. Without a deadline, every query against workspace-scoped tables will need `WHERE client_workspace_id IS NOT NULL` guards indefinitely.

**Agents:** Architecture Strategist (A1)

## Proposed Solutions

Add explicit Phase 1B deliverable:
1. Migration verification script asserting zero NULL `client_workspace_id` rows
2. `ALTER TABLE ... SET NOT NULL` migration to run at cutover
3. Define this as the gate for removing old `dashboard/` routes

**Effort:** Small | **Risk:** Low

## Acceptance Criteria

- [ ] Verification script created
- [ ] NOT NULL migration prepared (run at cutover)
- [ ] Plan defines cutover criteria

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Architecture Strategist) | Nullable migration columns without deadlines become permanent |
