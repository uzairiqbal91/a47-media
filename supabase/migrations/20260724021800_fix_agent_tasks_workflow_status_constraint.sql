-- Restore the union of legacy task states and the production WorkflowAgent states.
-- The live constraint drifted after the WorkflowAgent migration and rejected the
-- acquire_agent_compute_slot transition from dispatching -> running.
BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE public.agent_tasks
  DROP CONSTRAINT IF EXISTS agent_tasks_status_check;

ALTER TABLE public.agent_tasks
  ADD CONSTRAINT agent_tasks_status_check CHECK (
    status IN (
      -- Legacy/historical task states. These remain readable until their rows
      -- are naturally retired; workflow rows are narrowed by the separate
      -- agent_tasks_workflow_status_check constraint.
      'pending',
      'processing',
      'executing',
      'paused',
      'in_flight',
      'done',
      'incomplete',
      -- Shared terminal and production WorkflowAgent states.
      'completed',
      'failed',
      'cancelled',
      'queued',
      'dispatching',
      'running',
      'waiting',
      'cancelling',
      'needs_reconciliation'
    )
  );

COMMIT;
