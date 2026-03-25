---
status: pending
priority: p3
issue_id: "302"
tags: [code-review, security, plan-review, mission-control]
dependencies: []
---

# schedule_publish Must Validate Social Connections Belong to Workspace

## Problem Statement

The `schedule_publish` tool takes `content_output_id` and `platforms`. The plan correctly requires joining content against `client_workspace_id` (IDOR prevention), but does not specify validating that the social connections for each platform also belong to the workspace. Without this, content from workspace A could theoretically be published to workspace B's social accounts.

**Agents:** Security Sentinel (H3)

## Proposed Solutions

Executor must verify both:
1. `content_output_id` belongs to current workspace
2. Each platform's social connection belongs to current workspace

Single query: `WHERE content_output_id = $1 AND client_workspace_id = $2` + social connection ownership check.

**Effort:** Small | **Risk:** Low

## Acceptance Criteria

- [ ] schedule_publish validates content AND social connection ownership
- [ ] Both checks in workspace-scoped query

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Security Sentinel) | Validate both sides of a publish operation |
