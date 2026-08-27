-- ENG-421 U2 (R6, R7, R8, R10, R11; KTD4, KTD7) — the onboarding generation chain's own state.
--
-- APPLIED TO PROD 2026-08-26. Every guard below was exercised against production immediately
-- after, in a self-aborting DO block: all of them fired, and the block left zero rows behind.
--
-- ─── Why a table, when the board could read outcome tables ───
--
-- The build board (R6) has to render four honest states per row: done, working, failed, and
-- "waiting on you". Outcome tables — `lens_versions`, `client_interviews` — can only answer
-- *done*. They cannot distinguish a step that is running from one that died with the operator's
-- tab, and R8 forbids collapsing "couldn't tell" into `queued`: a stuck spinner is never an end
-- state. `lens_review_runs` is the recorded precedent for exactly this gap, and this table is
-- modelled on it.
--
-- ─── needs_input is a first-class outcome, not a failure ───
--
-- A transcript extraction that fills five of six sections is not a robot failure and must never
-- render a retry button (R8, AE9): retrying the same extraction produces the same five answers.
-- It is a human-fixable state that names the missing section, so it is stored as its own status
-- with a mandatory detail string.

BEGIN;

CREATE TABLE IF NOT EXISTS public.onboarding_chain_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The chain, in order. A closed set: a step the board has no row for is a step the operator
  -- cannot see, which is the failure mode this table exists to prevent.
  step text NOT NULL CHECK (step IN (
    'sample_lens',
    'interview_questions',
    'qa_lens',
    'master_lens'
  )),

  -- WHAT this run is for — the interview id for the Q&A/Master steps, the Sample Lens version id
  -- for the question step. It is what makes "this step already completed" answerable without
  -- asking "has this workspace ever run this step", which would refuse the legitimate re-run
  -- after a regenerated Sample Lens or a repaired interview.
  dedupe_key text NOT NULL CHECK (length(btrim(dedupe_key)) > 0),

  -- running → completed | failed | needs_input.
  -- `failed` is retryable and says so; `needs_input` is NOT retryable and names the missing thing.
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed', 'needs_input')),
  failure_reason text,
  needs_input_detail text,

  -- R8: a `working` row carries its start time, so the board can flip it to a retryable failure
  -- after a stated timeout rather than waiting for the hourly reaper to notice.
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,

  -- The staff member whose action started the chain. Attribution, not authorisation.
  started_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL,

  CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CHECK (status <> 'needs_input' OR needs_input_detail IS NOT NULL)
);

COMMENT ON TABLE public.onboarding_chain_runs IS
  'ENG-421 U2 — one run of one onboarding generation step. The build board reads these for the states outcome tables cannot express: working, failed, needs_input. Deleted with its workspace.';

-- ONE running run per step per workspace. This index IS the concurrency guard: the enqueue path
-- inserts and treats 23505 as "already running" rather than reading first and then writing, which
-- is the read-your-own-write race this repo has already paid for once.
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_chain_runs_one_running_per_step
  ON public.onboarding_chain_runs (client_workspace_id, step)
  WHERE status = 'running';

-- A step completes ONCE for a given subject. Re-enqueueing a finished step is a no-op, not a
-- second billed generation — and a mount-scoped guard in React is not idempotency.
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_chain_runs_one_completed_per_key
  ON public.onboarding_chain_runs (client_workspace_id, step, dedupe_key)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS onboarding_chain_runs_workspace_started_idx
  ON public.onboarding_chain_runs (client_workspace_id, started_at DESC);

-- The stale-run reaper's index, and the board's timeout read.
CREATE INDEX IF NOT EXISTS onboarding_chain_runs_stale_idx
  ON public.onboarding_chain_runs (started_at)
  WHERE status = 'running';

-- ─── RLS: service-role writes, creator-or-staff read ───
--
-- Same shape and same effective resolution as `lens_review_runs`: the EXISTS runs under the
-- caller's RLS and `client_workspaces` own policy is `created_by = auth.uid() AND is_staff(...)`,
-- so the effective rule is STAFF READ. Written as the workspace predicate this codebase uses
-- everywhere so a future widening of the parent shows up as a changed expectation, not a surprise.

ALTER TABLE public.onboarding_chain_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS onboarding_chain_runs_creator_or_staff_select ON public.onboarding_chain_runs;
CREATE POLICY onboarding_chain_runs_creator_or_staff_select
  ON public.onboarding_chain_runs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = onboarding_chain_runs.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );

-- No INSERT/UPDATE/DELETE policy for `authenticated`, on purpose. RLS denies by default, so every
-- write is service-role. A client-writable row could forge "this step completed" and take the
-- board — and therefore the receipt — past a generation that never ran.

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Table + indexes + policy:
--      SELECT count(*) FROM information_schema.tables
--       WHERE table_name = 'onboarding_chain_runs';                                  -> 1
--      SELECT count(*) FROM pg_indexes WHERE tablename = 'onboarding_chain_runs';    -> 5
--      SELECT polrelid::regclass, polcmd FROM pg_policy
--       WHERE polrelid = 'public.onboarding_chain_runs'::regclass;                    -> one 'r'
-- 2. One running run per step (the double-enqueue):
--      BEGIN;
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key)
--        VALUES ('<ws>', 'master_lens', 'interview:<id>');
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key)
--        VALUES ('<ws>', 'master_lens', 'interview:<id>');   -> ERROR 23505
--      ROLLBACK;
-- 3. One completed run per subject (the re-enqueue no-op):
--      BEGIN;
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
--        VALUES ('<ws>', 'master_lens', 'interview:<id>', 'completed', now());
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key, status, finished_at)
--        VALUES ('<ws>', 'master_lens', 'interview:<id>', 'completed', now());   -> ERROR 23505
--      ROLLBACK;
-- 4. needs_input must name the missing thing:
--      BEGIN;
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key, status)
--        VALUES ('<ws>', 'qa_lens', 'interview:<id>', 'needs_input');   -> ERROR 23514
--      ROLLBACK;
-- 5. A client cannot write one (ALWAYS-ROLLED-BACK txn under forged claims):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      SET LOCAL ROLE authenticated;
--      INSERT INTO public.onboarding_chain_runs (client_workspace_id, step, dedupe_key)
--        VALUES ('<own ws>', 'sample_lens', 'intake');   -> ERROR 42501
--      ROLLBACK;
