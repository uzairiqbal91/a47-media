-- ENG-404 U12 (R20, R21, R24, R25; KD12, KD15, KD22, KTD10) — the Master Lens review.
--
-- APPLIED TO PROD 2026-08-25.
--
-- ─── What this stores ───
--
-- An AI reads a client's Master Lens and reports where it contradicts itself, where the client's own
-- writing samples disprove it, where an interview answer was dropped or twisted, and where the
-- guidance is too vague to steer a writer. Each finding carries VERBATIM evidence quotes and a
-- proposed rewrite, and an operator walks them card by card.
--
-- ─── Why the evidence is stored as text, when nothing else in this plan copies values ───
--
-- The writer-inputs record deliberately stores references, never copies (KTD5). This table is the
-- opposite on purpose: a finding's evidence is a QUOTE — the specific words that contradict each
-- other. A reference to "the lens version" would not tell an operator which sentence to look at, and
-- re-deriving the quote later from a version that has since changed would show them something the
-- reviewer never saw. The quote is the finding.
--
-- ─── Retention (KD22) ───
--
-- Those quotes come from a client's lens, samples and interview answers, so the runs are deleted
-- with the workspace (ON DELETE CASCADE) and findings cascade from the run. A scheduled cleanup
-- drops runs older than 12 months — a finding nobody acted on a year ago has no value and its quotes
-- are still client material. Deleting an individual sample deliberately does NOT blank quotes already
-- stored: that was considered and declined, because a finding stripped of its evidence is unreadable
-- and the retention above already bounds how long any of it lives.

BEGIN;

-- ─── Runs ───

CREATE TABLE IF NOT EXISTS public.lens_review_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- WHICH version was reviewed. Recorded so the apply path can refuse to write a new version on top
  -- of a lens that has changed since the review ran (KTD10) — a merge onto newer text would silently
  -- reapply findings about wording that no longer exists.
  lens_id uuid NOT NULL REFERENCES public.lenses(id) ON DELETE CASCADE,
  lens_version_id uuid NOT NULL REFERENCES public.lens_versions(id) ON DELETE CASCADE,

  -- 'auto' fires after Master Lens generation (KD12); 'on_demand' is the operator asking.
  trigger text NOT NULL CHECK (trigger IN ('auto', 'on_demand')),

  -- running → completed | failed. `failed` is a REAL outcome and must stay visible: R24 makes the
  -- review advisory, so a failed review must never look like a review that found nothing.
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  failure_reason text,

  model text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,

  -- Set when the operator finishes the card walk-through (U13). Until then the lens page shows an
  -- in-progress badge and reopening rehydrates the per-card decisions.
  walkthrough_finished_at timestamptz,
  applied_lens_version_id uuid REFERENCES public.lens_versions(id) ON DELETE SET NULL,

  CHECK (status <> 'failed' OR failure_reason IS NOT NULL)
);

COMMENT ON TABLE public.lens_review_runs IS
  'ENG-404 U12 — one AI review of one Master Lens version. Advisory: never blocks promotion (R24). Deleted with its workspace; cleaned up after 12 months (KD22).';

-- ONE running review per lens. The auto-trigger fires on generation completion and an operator can
-- press the on-demand button at the same moment; without this they would both run, both persist, and
-- the lens page would show two conflicting in-progress reviews.
CREATE UNIQUE INDEX IF NOT EXISTS lens_review_runs_one_running_per_lens
  ON public.lens_review_runs (lens_id)
  WHERE status = 'running';

CREATE INDEX IF NOT EXISTS lens_review_runs_workspace_started_idx
  ON public.lens_review_runs (client_workspace_id, started_at DESC);

CREATE INDEX IF NOT EXISTS lens_review_runs_version_idx
  ON public.lens_review_runs (lens_version_id);

-- The stale-run reaper's index: a run left `running` by a crashed worker must be findable, or R25's
-- badge shows "in progress" forever and an operator waits on something that will never finish.
CREATE INDEX IF NOT EXISTS lens_review_runs_stale_idx
  ON public.lens_review_runs (started_at)
  WHERE status = 'running';

-- ─── Findings ───

CREATE TABLE IF NOT EXISTS public.lens_review_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.lens_review_runs(id) ON DELETE CASCADE,

  -- The four checks R21 names. A closed set: a finding that fits none of them is one the operator
  -- has no frame for, and "other" would become the bucket everything vague lands in.
  category text NOT NULL CHECK (category IN (
    'self_contradiction',
    'sample_disproves',
    'interview_dropped',
    'too_vague'
  )),

  summary text NOT NULL CHECK (length(btrim(summary)) > 0 AND length(summary) <= 2000),

  -- Verbatim quotes from the lens / samples / interview. VALIDATED against the supplied sources
  -- before this row is written: a finding whose quote appears nowhere fails the whole run rather
  -- than being stored, because a fabricated quote is indistinguishable from a real one to the
  -- operator reading the card.
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),

  proposed_rewrite text,

  -- The operator's decision (U13). NULL = not yet decided; reopening an unfinished walk-through
  -- rehydrates from these.
  outcome text CHECK (outcome IS NULL OR outcome IN ('accepted', 'accepted_edited', 'rejected')),
  -- Present only for `accepted_edited`: the OPERATOR's wording, never the model's.
  edited_rewrite text,
  decided_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  decided_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),

  CHECK (outcome <> 'accepted_edited' OR edited_rewrite IS NOT NULL)
);

COMMENT ON TABLE public.lens_review_findings IS
  'ENG-404 U12 — one finding from a lens review, with verbatim evidence and the operator''s per-card decision. Evidence is stored as quoted TEXT, unlike writer_input_records: a quote IS the finding.';

CREATE INDEX IF NOT EXISTS lens_review_findings_run_idx
  ON public.lens_review_findings (run_id);

-- ─── RLS: service-role writes, staff read (the agent_route_decisions shape) ───
--
-- The USING clauses below say `created_by = auth.uid() OR is_staff(auth.uid())`, but read what that
-- actually resolves to: the EXISTS runs under the CALLER's row-level security, and
-- `client_workspaces` own policy is `created_by = auth.uid() AND is_staff(auth.uid())`. A non-staff
-- owner therefore cannot see the workspace row at all, so the `created_by` branch never fires on its
-- own and the effective rule is STAFF READ.
--
-- Left as written rather than narrowed to `is_staff` alone: the OR is the workspace predicate this
-- codebase uses everywhere, it fails closed, and hard-coding staff-only here would silently diverge
-- if the parent table is ever widened. `lens-review-retention.test.ts` asserts BOTH halves of the
-- current behaviour, so a future widening shows up there as a changed expectation rather than as a
-- surprise.

ALTER TABLE public.lens_review_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lens_review_findings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lens_review_runs_creator_or_staff_select ON public.lens_review_runs;
CREATE POLICY lens_review_runs_creator_or_staff_select
  ON public.lens_review_runs FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = lens_review_runs.client_workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );

DROP POLICY IF EXISTS lens_review_findings_creator_or_staff_select ON public.lens_review_findings;
CREATE POLICY lens_review_findings_creator_or_staff_select
  ON public.lens_review_findings FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.lens_review_runs r
      JOIN public.client_workspaces w ON w.id = r.client_workspace_id
       WHERE r.id = lens_review_findings.run_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );

-- No INSERT/UPDATE/DELETE policy for `authenticated`, on purpose. RLS denies by default, so writes
-- are service-role only. The per-card decisions record WHO accepted a change to a client's voice;
-- a client-writable path would let that record be authored by the party it is about.

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Tables + indexes + policies:
--      SELECT count(*) FROM information_schema.tables
--       WHERE table_name IN ('lens_review_runs','lens_review_findings');            -> 2
--      SELECT tablename, count(*) FROM pg_indexes
--       WHERE tablename IN ('lens_review_runs','lens_review_findings') GROUP BY 1;  -> 5 and 2
--      SELECT polrelid::regclass, polcmd FROM pg_policy
--       WHERE polrelid IN ('public.lens_review_runs'::regclass,
--                          'public.lens_review_findings'::regclass);                -> both 'r'
-- 2. One running review per lens (the auto/on-demand collision):
--      BEGIN;
--      INSERT INTO public.lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
--        VALUES ('<ws>', '<lens>', '<version>', 'auto');
--      INSERT INTO public.lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
--        VALUES ('<ws>', '<lens>', '<version>', 'on_demand');   -> ERROR 23505
--      ROLLBACK;
-- 3. A failed run must name its reason:
--      BEGIN;
--      UPDATE public.lens_review_runs SET status='failed' WHERE id='<id>';   -> ERROR 23514
--      ROLLBACK;
-- 4. A client cannot write one (ALWAYS-ROLLED-BACK txn under forged claims):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      SET LOCAL ROLE authenticated;
--      INSERT INTO public.lens_review_runs (client_workspace_id, lens_id, lens_version_id, trigger)
--        VALUES ('<own ws>', '<own lens>', '<own version>', 'auto');   -> ERROR 42501
--      ROLLBACK;
--
-- ─── The 12-month cleanup (KD22) ───
--      DELETE FROM public.lens_review_runs WHERE started_at < now() - interval '12 months';
--    Findings cascade. Run it on the same schedule as the other housekeeping jobs.
