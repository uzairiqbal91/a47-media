-- ENG-19: global WorkflowAgent cutover cleanup.
--
-- This migration intentionally removes only the obsolete spike/LangGraph runtime surface.
-- Production WorkflowAgent columns, public SELECT policies, credit idempotency, and the
-- agent_runtime.effects/effect_operations ledger are retained as the rollback-safe substrate.

BEGIN;

-- The 2026-07-21 spike wrote message idempotency through metadata JSON predicates. Production
-- messages are keyed by (task_id, event_key), so these indexes are no longer authoritative.
DROP INDEX IF EXISTS public.agent_messages_workflow_task_input_unique;
DROP INDEX IF EXISTS public.agent_messages_workflow_task_output_unique;

-- external_run_id remains server-managed by production RPCs, but the old trigger depended on
-- auth.role() session claims and duplicated checks now enforced by revoked client writes/RPCs.
DROP TRIGGER IF EXISTS agent_tasks_block_external_run_id_writes_trg ON public.agent_tasks;
DROP FUNCTION IF EXISTS public.agent_tasks_block_external_run_id_writes();

-- After the maintenance window, any nonterminal legacy request-bound tasks must be terminalized
-- by operations before this migration is applied. Keep historical terminal rows readable.
ALTER TABLE public.agent_tasks DROP CONSTRAINT IF EXISTS agent_tasks_status_check;
ALTER TABLE public.agent_tasks
  ADD CONSTRAINT agent_tasks_status_check CHECK (
    status IN (
      'completed','failed','cancelled',
      'queued','dispatching','running','waiting','cancelling','needs_reconciliation'
    )
  );

-- Remove LangGraph/spike-era ledger tables. The production ledger is
-- agent_runtime.effects plus agent_runtime.effect_operations.
DROP TABLE IF EXISTS agent_runtime.deliverables CASCADE;
DROP TABLE IF EXISTS agent_runtime.agent_tool_calls CASCADE;

-- LangGraph checkpointer/store tables may have been created dynamically by the spike role.
DROP TABLE IF EXISTS agent_runtime.checkpoint_blobs CASCADE;
DROP TABLE IF EXISTS agent_runtime.checkpoint_writes CASCADE;
DROP TABLE IF EXISTS agent_runtime.checkpoints CASCADE;
DROP TABLE IF EXISTS agent_runtime.store_vectors CASCADE;
DROP TABLE IF EXISTS agent_runtime.store CASCADE;

-- Lock the legacy raw-Postgres role down to read-only inspection of the production ledger.
REVOKE CREATE ON SCHEMA agent_runtime FROM agent_runtime_role;
REVOKE ALL ON ALL TABLES IN SCHEMA agent_runtime FROM agent_runtime_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA agent_runtime FROM agent_runtime_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent_runtime
  REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES
  FROM agent_runtime_role;

GRANT USAGE ON SCHEMA agent_runtime TO agent_runtime_role;
GRANT SELECT ON agent_runtime.effects, agent_runtime.effect_operations TO agent_runtime_role;

REVOKE ALL ON SCHEMA agent_runtime FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA agent_runtime FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA agent_runtime FROM PUBLIC, anon, authenticated;

COMMENT ON SCHEMA agent_runtime IS
  'Private WorkflowAgent runtime ledger schema. Not PostgREST-exposed. Production state lives in effects/effect_operations; legacy LangGraph/spike checkpoint tables are removed.';

COMMIT;
