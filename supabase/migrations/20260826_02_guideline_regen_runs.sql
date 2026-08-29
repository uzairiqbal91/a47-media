-- ENG-421 U3 (R6, R8, R13, R14; KTD4) — the rulebook regeneration's own state.
--
-- APPLIED TO PROD 2026-08-26. The one-running index and the failed-needs-a-reason CHECK were both
-- exercised against production immediately after, in a self-aborting DO block.
--
-- ─── What this is for ───
--
-- Every Master Lens save now regenerates the whole editorial guideline (R14). An operator editing
-- six sections of a lens saves six times in a minute, and the regeneration is a 60-90 second
-- frontier-model call. Without coalescing that is six overlapping regenerations racing to insert
-- versions of the same document, and the last one to finish wins by accident.
--
-- ─── Why `rerun_requested` and not a queue ───
--
-- The one-running index means the 2nd..6th save cannot start a run. Dropping them would be wrong:
-- the run in flight is seeding from the lens as it was at save #1, so the operator's later edits
-- would silently not reach the rulebook. A boolean the blocked enqueue sets, which the finishing
-- run and the reaper both honour, collapses all of them into exactly ONE trailing re-run against
-- the final lens — which is the document the operator actually meant.
--
-- The flag is cleared by the run that acts on it, so a re-run that is itself blocked can set it
-- again. That is the loop terminating correctly, not a missed wake-up.

BEGIN;

CREATE TABLE IF NOT EXISTS public.guideline_regen_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- WHICH lens version this regeneration seeded from. Recorded because "the rulebook is derived
  -- from an older lens than the one you are looking at" is a state the Rules chapter has to be
  -- able to state out loud (R15/KTD10), and it cannot be re-derived after the fact.
  lens_version_id uuid REFERENCES public.lens_versions(id) ON DELETE SET NULL,

  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  failure_reason text,

  -- Set by an enqueue the one-running index turned away. The finishing run and the reaper both
  -- check it; whichever acts on it clears it first, so the trailing re-run happens exactly once.
  rerun_requested boolean NOT NULL DEFAULT false,

  -- R8: on every row, not just finished ones — the board flips a `working` row to a retryable
  -- failure after a stated timeout rather than waiting for the hourly reaper to notice.
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,

  -- The staff member whose save triggered this. Attribution, not authorisation.
  started_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL,

  CHECK (status <> 'failed' OR failure_reason IS NOT NULL)
);

COMMENT ON TABLE public.guideline_regen_runs IS
  'ENG-421 U3 — one regeneration of one client''s editorial guideline. One running per workspace; a blocked enqueue sets rerun_requested so a burst of lens saves collapses into one trailing re-run.';

-- ONE running regeneration per workspace. This index IS the coalescing mechanism: the enqueue path
-- inserts and reads 23505 rather than asking "is one running?" and then writing.
CREATE UNIQUE INDEX IF NOT EXISTS guideline_regen_runs_one_running_per_workspace
  ON public.guideline_regen_runs (client_workspace_id)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS guideline_regen_runs_workspace_started_idx
  ON public.guideline_regen_runs (client_workspace_id, started_at DESC);

-- The reaper's index: a run left `running` by a crashed worker must be findable, or the Rules
-- chapter shows "regenerating" forever and the writer keeps reading a rulebook nobody knows is old.
CREATE INDEX IF NOT EXISTS guideline_regen_runs_stale_idx
  ON public.guideline_regen_runs (started_at)
  WHERE status = 'running';

-- ─── RLS: service-role writes, creator-or-staff read ───
--
-- Same shape and same effective resolution as `lens_review_runs` and `onboarding_chain_runs`.

ALTER TABLE public.guideline_regen_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS guideline_regen_runs_creator_or_staff_select ON public.guideline_regen_runs;
CREATE POLICY guideline_regen_runs_creator_or_staff_select
  ON public.guideline_regen_runs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = guideline_regen_runs.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );

-- No INSERT/UPDATE/DELETE policy for `authenticated`, on purpose. RLS denies by default.

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Table + indexes + policy:
--      SELECT count(*) FROM information_schema.tables
--       WHERE table_name = 'guideline_regen_runs';                                  -> 1
--      SELECT count(*) FROM pg_indexes WHERE tablename = 'guideline_regen_runs';    -> 4
--      SELECT polrelid::regclass, polcmd FROM pg_policy
--       WHERE polrelid = 'public.guideline_regen_runs'::regclass;                    -> one 'r'
-- 2. One running regeneration per workspace (the six-saves-in-a-minute case):
--      BEGIN;
--      INSERT INTO public.guideline_regen_runs (client_workspace_id) VALUES ('<ws>');
--      INSERT INTO public.guideline_regen_runs (client_workspace_id) VALUES ('<ws>');  -> ERROR 23505
--      ROLLBACK;
-- 3. A finished run frees the slot:
--      BEGIN;
--      INSERT INTO public.guideline_regen_runs (client_workspace_id) VALUES ('<ws>') RETURNING id;
--      UPDATE public.guideline_regen_runs SET status='completed', finished_at=now() WHERE id='<id>';
--      INSERT INTO public.guideline_regen_runs (client_workspace_id) VALUES ('<ws>');  -> OK
--      ROLLBACK;
-- 4. A failed run must name its reason:
--      BEGIN;
--      UPDATE public.guideline_regen_runs SET status='failed' WHERE id='<id>';   -> ERROR 23514
--      ROLLBACK;
-- 5. A client cannot write one (ALWAYS-ROLLED-BACK txn under forged claims):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      SET LOCAL ROLE authenticated;
--      INSERT INTO public.guideline_regen_runs (client_workspace_id) VALUES ('<own ws>');  -> ERROR 42501
--      ROLLBACK;
