-- Widen public.agent_tasks_status_check to a superset that covers BOTH status vocabularies present
-- against this database:
--   * the durable-runtime lifecycle the live rows already use (queued/dispatching/cancelling/…), and
--   * the lifecycle this branch's chat + agent-loop code writes (processing/executing/paused/…).
--
-- Symptom: POST /api/agent/[workspaceId]/chat → 500 "Failed to create task", Postgres 23514, because
-- the live constraint rejected status='processing'. A straight realign to the old baseline set also
-- 23514'd — existing rows hold dispatching/queued/cancelling, which that set omits. This UNION keeps
-- every existing row valid (so the ADD validates) and accepts the branch's inserts.
--
-- NOTE: this is a pragmatic unblock. The real fix is rebasing this branch onto the updated agent-task
-- lifecycle; until then, a superset constraint lets both code paths coexist without a double-charge
-- risk (it only widens the allowed set — it changes no row and drops no guard the app relies on).

ALTER TABLE public.agent_tasks
  DROP CONSTRAINT IF EXISTS agent_tasks_status_check;

ALTER TABLE public.agent_tasks
  ADD CONSTRAINT agent_tasks_status_check
  CHECK (status IN (
    -- this-branch lifecycle
    'pending', 'processing', 'executing', 'paused', 'completed', 'failed', 'cancelled',
    -- durable-runtime lifecycle already present in live rows
    'queued', 'dispatching', 'cancelling', 'in_flight', 'done', 'incomplete'
  ));
