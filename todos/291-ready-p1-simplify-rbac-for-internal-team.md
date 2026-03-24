---
status: ready
priority: p1
issue_id: "291"
tags: [code-review, architecture, simplicity, plan-review, mission-control]
dependencies: []
---

# Simplify: Remove Members/RBAC System — Internal Team Only

## Problem Statement

The plan builds a full RBAC system with `client_workspace_members` table, `owner`/`member` roles, role-specific SECURITY DEFINER helpers, IN-subquery RLS patterns, members CRUD API, and RLS benchmarking. A47 is a service-as-software agency with a small internal team of operators. Everyone who can log in is trusted. This is ~500 lines of SQL + TS for a problem that does not exist.

**Agents:** Code Simplicity Reviewer (S1), confirmed by business context in memory

## Findings

- `client_workspace_members` + role-based helpers = ~300 SQL + ~200 TS
- Members CRUD API (`/api/workspaces/[id]/members`) = ~150 TS
- RLS benchmarking exercise for join-based policies = weeks of testing
- Current users: small internal team, all trusted operators
- Plan itself is designed as multi-tenant SaaS when product serves <10 operators

## Proposed Solutions

### Option A: Single owner per workspace (Recommended)
- `client_workspaces.publisher_id` as the single owner (already has `created_by` field)
- RLS: simple `auth.uid() = created_by` on workspaces, existing `publisher_id` pattern on content
- No members table, no role helpers, no members API
- If operator B needs access to operator A's workspace later, add it as a feature request

**Savings:** ~500 lines SQL/TS, eliminate RLS benchmarking, simplify Phase 1 by weeks
- **Effort:** Negative (less work) | **Risk:** Low

### Option B: Keep members table but remove roles
Single role (member), no owner/member distinction. Simpler RLS.
- **Effort:** Medium | **Risk:** Low

## Acceptance Criteria

- [ ] Decision made: single-owner or simplified members
- [ ] Plan updated to reflect simplified data ownership model
- [ ] RLS policies simplified accordingly

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Simplicity + Business Context) | Build for the users you have, not hypothetical future scale |
