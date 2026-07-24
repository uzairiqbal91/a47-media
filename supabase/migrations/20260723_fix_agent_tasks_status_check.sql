-- Re-assert public.agent_tasks_status_check as a TRUE SUPERSET of BOTH status vocabularies that can
-- exist against this database, so neither code path 23514s:
--   * this branch's chat + agent-loop lifecycle (pending/processing/executing/paused/completed/
--     failed/cancelled), and
--   * the durable-runtime lifecycle already present in live prod rows (queued/dispatching/cancelling/
--     in_flight/done/incomplete/running/waiting/needs_reconciliation).
--
-- Symptom this addresses: on an environment whose committed/baseline constraint predates the durable
-- runtime, POST /api/agent/[workspaceId]/chat can 500 ("Failed to create task", Postgres 23514) if
-- the constraint rejects a status the branch writes.
--
-- IMPORTANT — this list is the EMPIRICALLY-VERIFIED UNION of the live prod constraint and this branch's
-- writes (probe: SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname =
-- 'agent_tasks_status_check'). The live prod constraint already allows all 16 values below, so this is
-- a NO-OP on prod and drops NOTHING an active runtime writes; on a narrower baseline it widens to the
-- full set. An earlier draft listed only 13 values (omitting running/waiting/needs_reconciliation),
-- which would have NARROWED the live constraint and 23514'd the durable runtime — do not remove values
-- without re-probing prod.
--
-- Wrapped in a single DO block so the DROP + ADD execute atomically as ONE statement: even under a
-- manual, per-statement apply there is never a window where agent_tasks has no status guard (if the
-- ADD ever fails validation, the DROP rolls back with it).
--
-- NOTE: pragmatic unblock; the real fix is rebasing this branch onto the updated agent-task lifecycle.

DO $$
BEGIN
  ALTER TABLE public.agent_tasks
    DROP CONSTRAINT IF EXISTS agent_tasks_status_check;

  ALTER TABLE public.agent_tasks
    ADD CONSTRAINT agent_tasks_status_check
    CHECK (status IN (
      -- this-branch lifecycle
      'pending', 'processing', 'executing', 'paused', 'completed', 'failed', 'cancelled',
      -- durable-runtime lifecycle present in live prod rows
      'queued', 'dispatching', 'cancelling', 'in_flight', 'done', 'incomplete',
      'running', 'waiting', 'needs_reconciliation'
    ));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
