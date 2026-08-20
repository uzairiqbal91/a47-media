BEGIN;

-- Which Vercel environment started this task's workflow run.
--
-- The Vercel Workflow backend isolates run data per environment (production, preview, development),
-- and Vercel runs crons on production deployments only. With one database shared across
-- environments, `/api/cron/agent-reconcile` — running as production — reads a preview-started task,
-- asks *production's* run store for its run, gets `WorkflowRunNotFoundError`, and settles the task
-- `failed` with `workflow_run_not_found` while the agent is still working. Measured 2026-08-18:
-- task ef9d6ab1… was settled 52s after creation and kept writing step events for another 17s.
--
-- NULLABLE, NO DEFAULT, NO BACKFILL — all three deliberate. Every row written before this column
-- existed, and every row started from a local machine (no VERCEL_ENV), legitimately has no
-- environment. Readers treat NULL as own-environment, which keeps production behaviour identical to
-- what it was before the stamp: the guard can only ever REMOVE a foreign row from a candidate set,
-- never add one. A DEFAULT would silently misattribute the rows that already exist.
--
-- No CHECK constraint: the writer validates against the known Vercel values before writing, and a
-- constraint here would turn a stamp failure into a failed chat turn, which is strictly worse than
-- an unstamped row that simply behaves the way it did last week.
ALTER TABLE public.agent_tasks
  ADD COLUMN IF NOT EXISTS origin_env text;

COMMENT ON COLUMN public.agent_tasks.origin_env IS
  'The Vercel environment (production | preview | development) whose Workflow store owns this '
  'task''s run. Written once at dispatch, first-writer-wins. Read ONLY by the reconcile and reap '
  'crons, to skip tasks they do not own — a run in another environment''s store is indistinguishable '
  'from a deleted run. NULL means pre-stamp or local, and is treated as own-environment.';

COMMIT;
