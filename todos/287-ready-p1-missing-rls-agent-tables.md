---
status: ready
priority: p1
issue_id: "287"
tags: [code-review, security, plan-review, mission-control]
dependencies: []
---

# Missing RLS Policies on agent_tasks and agent_conversations Tables

## Problem Statement

The plan defines RLS policies for `content_outputs` and `runs` using the IN-subquery pattern, and mentions RLS for `agent_messages` as a Phase 3 security bullet point. However, `agent_tasks` has **no RLS policy defined anywhere**, and `agent_conversations` RLS is only mentioned in a requirement bullet — not in the Phase 3 migration list. Neither table has `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` in the migration steps.

These tables contain sensitive data: `agent_tasks.input` (function arguments with article content, brand details), `agent_tasks.output` (generated content), `agent_tasks.error` (diagnostics), and full conversation histories.

**Agents:** Security Sentinel (C1, C2)

## Findings

- `agent_tasks` table (plan lines 257-276): No RLS policy in schema or migration list
- `agent_conversations` table (plan lines 293-297): RLS mentioned in security requirements (line 886) but not in Phase 3 migration steps (lines 827-830)
- `workspace_content_stats` table (plan lines 373-382): No RLS defined — any authenticated user could read aggregate stats for all workspaces
- Without RLS, any authenticated user with direct Supabase client access reads all agent data cross-workspace

## Proposed Solutions

### Option A: Add explicit RLS to migration list (Recommended)
- Add `ENABLE ROW LEVEL SECURITY` + IN-subquery SELECT policies for all 4 tables: `agent_tasks`, `agent_conversations`, `agent_messages`, `workspace_content_stats`
- Add INSERT/UPDATE/DELETE policies using helper functions
- **Effort:** Small | **Risk:** Low

## Acceptance Criteria

- [ ] All new tables have `ENABLE ROW LEVEL SECURITY` in migration SQL
- [ ] IN-subquery SELECT policies defined for: agent_tasks, agent_conversations, agent_messages, workspace_content_stats
- [ ] INSERT/UPDATE/DELETE policies use `is_workspace_member()` / `is_workspace_owner()` helpers
- [ ] Plan document updated with explicit RLS migration steps in Phase 3

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from plan review (Security Sentinel) | Every new table must have RLS in its CREATE migration, not as a separate requirement |

## Resources

- Plan: `docs/plans/2026-03-16-002-feat-mission-control-ux-redesign-plan.md` lines 257-382, 827-830, 886
- Existing RLS pattern: `supabase/migrations/20260310_create_ai_video_generations.sql`
