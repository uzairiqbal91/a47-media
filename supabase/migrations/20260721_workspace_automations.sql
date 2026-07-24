-- dashboard-consolidation Phase 2, U12 — relax `automations.format_spec_id` NOT NULL for the
-- agent-driven automation engine.
--
-- APPLIED TO PROD 2026-07-21 (hand-run via MCP under operator authorization during the PR #416 review;
-- verified `information_schema.columns.is_nullable = YES`). Graduated from
-- `supabase/prepared/PREPARED_20260721_workspace_automations.sql` so the replay/integration harnesses
-- match prod (else the test schema keeps NOT NULL where prod has dropped it).
--
-- Agent-driven automations store their instruction in `selection_criteria.instruction` and use the
-- workspace's own approved brand identity as the lens, so `POST /api/automations` writes NULL for both
-- `lens_id` (already nullable in baseline) and `format_spec_id`. This relaxation is BACKWARD-COMPATIBLE
-- (the old code always supplied a non-null `format_spec_id`) and idempotent (DROP NOT NULL is a no-op
-- the second time).
--
-- `agent_tasks.trigger_type` needed no widening: its CHECK already admits 'automation'
-- (chat | automation | cron, verified via pg_constraint), and `task_type` carries no CHECK.

ALTER TABLE automations ALTER COLUMN format_spec_id DROP NOT NULL;
