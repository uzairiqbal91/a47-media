-- ENG-561 U1 + U2 — re-onboarding a live client, and stamping content with the voice that made it.
--
-- Two things that only make sense together. U1 lets staff replace a live client's brand voice,
-- rules or look when the client changes direction; U2 is what makes that replacement legible
-- afterwards, by recording on every new piece which version of those documents produced it.
-- Without U2 a direction change is a silent discontinuity in a client's feed: six months and three
-- re-onboardings later, "why does this old post sound different?" has no answer in the system.
--
-- ── 1. `content_outputs.lens_version_id` / `.guideline_version_id` (ENG-563) ──
--
-- Both NULLABLE and never required. A NULL means "not recorded" — either the piece predates this
-- migration (the 116 existing THR rows and every other historical row keep their NULL), or it was
-- made by a path where the document genuinely did not apply: agent media and clip reels are pinned
-- to a voice but are not written against an editorial guideline, so they stamp the lens and leave
-- the guideline NULL. Guessing a version for a historical row would put a claim in the database
-- that nobody established.
--
-- All FOUR `content_outputs` insert sites stamp the lens, not just the daily pipeline. Stamping one
-- of four would have made "this piece has no recorded voice" mean two different things depending on
-- which code path made it, and the difference is invisible in the row.
--
-- A generation path that started FAILING because it could not resolve a version would be a far
-- worse bug than a missing stamp, so nothing here is NOT NULL and nothing is back-filled.
--
-- ── 2. `runs.guideline_version_id` (the honest source for the stamp above) ──
--
-- `runs.lens_version_id` already exists: `prepareRun` resolves the approved lens ONCE and pins it,
-- which is why a piece started this morning finishes in this morning's voice even if the lens is
-- replaced at noon. The guideline had no such pin — `prepareRun` resolved
-- `EditorialGuidelineSnapshot.versionId`, used its markdown, and threw the id away into
-- `brand_context_cache` as flattened text.
--
-- So the guideline version a piece was written against was genuinely UNRECOVERABLE. The column is
-- added here rather than re-resolving the guideline at insert time on purpose: re-resolving would
-- stamp whichever version is current when the piece FINISHES, which after a direction change is
-- exactly the wrong answer and would look right.
--
-- ── 3. `workspace_reonboardings` (ENG-562) ──
--
-- One row per re-onboarding: which parts were rebuilt, how, by whom, and the state of each part
-- BEFORE it was replaced. The before-state is the promise that nothing is destroyed.
--
-- For voice and rules that promise is already kept by `lens_versions` and
-- `editorial_guideline_versions`, so `before_state` records their version ids and the rows stay
-- where they are. The BRAND KIT is different and this is the reason the column holds documents
-- rather than only ids: `brand_kits.visual_identity` is written by
-- `storeVisualIdentityFromIngest` with a plain `.update()` — overwritten in place, no version
-- table, no history of any kind. Re-reading a client's site would otherwise destroy their previous
-- palette, typography and logo with no way back, which is the one thing this epic promises never
-- to do. The snapshot taken here IS the old brand kit's only copy.
--
-- No rollback columns yet. U3 (ENG-564) owns the undo and will add what it actually writes; a
-- `rolled_back_at` declared here would be a column with no writer.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- 1 + 2. Version stamps.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.content_outputs
  ADD COLUMN IF NOT EXISTS lens_version_id uuid REFERENCES public.lens_versions (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS guideline_version_id uuid REFERENCES public.editorial_guideline_versions (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.content_outputs.lens_version_id IS
  'ENG-563 — the master lens version this piece was written against, copied from the run''s pin. NULL = made before we recorded this.';
COMMENT ON COLUMN public.content_outputs.guideline_version_id IS
  'ENG-563 — the editorial guideline version this piece was written against. NULL = made before we recorded this, OR made by a path with no guideline (agent media, reels).';

ALTER TABLE public.runs
  ADD COLUMN IF NOT EXISTS guideline_version_id uuid REFERENCES public.editorial_guideline_versions (id) ON DELETE SET NULL;

COMMENT ON COLUMN public.runs.guideline_version_id IS
  'ENG-563 — the guideline version pinned at prepareRun, mirroring lens_version_id. Work in flight finishes on the rules it started with.';

-- Answers "which pieces were made in the old voice?" in one indexed pass after a direction change.
CREATE INDEX IF NOT EXISTS content_outputs_lens_version_idx
  ON public.content_outputs (client_workspace_id, lens_version_id)
  WHERE lens_version_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. The re-onboarding record.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.workspace_reonboardings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces (id) ON DELETE CASCADE,

  -- Which parts the operator ticked. A part absent from this array was not written AT ALL — not
  -- re-saved with the same value, not touched. That is the difference the confirmation screen
  -- promises and the only thing making "leave the rest alone" checkable after the fact.
  parts text[] NOT NULL CHECK (
    array_length(parts, 1) >= 1
    AND parts <@ ARRAY['voice', 'rules', 'look']::text[]
  ),

  -- 'quick'     — the operator described the new direction in a sentence or two and the voice was
  --               re-synthesised from it plus everything already known about the client.
  -- 'interview' — the operator re-ran the interview first, so the Q&A lens underneath had already
  --               changed before this ran. Same apply, different upstream.
  mode text NOT NULL CHECK (mode IN ('quick', 'interview')),

  -- What the operator typed. NULL for 'interview', where the transcript is the input and lives in
  -- `client_interviews`.
  direction_note text,

  -- Per part, the state being replaced. Version ids for voice and rules; for 'look' the ACTUAL
  -- previous brand kit document, because nothing else in the database keeps one.
  before_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Filled in as each part lands. A part that failed is absent here but present in `parts`, which
  -- is how a partial apply stays visible instead of reading as a clean run.
  after_state jsonb NOT NULL DEFAULT '{}'::jsonb,

  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'partial', 'failed')),
  -- Per-part failure detail, so "the look did not rebuild" survives the toast that said so.
  failure_detail jsonb,

  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workspace_reonboardings_workspace_idx
  ON public.workspace_reonboardings (client_workspace_id, created_at DESC);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- Security — the house pattern for editorial tables (see 20260907_01_editorial_routine_events.sql).
--
-- RLS on, one SELECT policy, and REVOKE ALL from anon and authenticated. The policy is STAFF-ONLY
-- rather than the usual creator-or-staff: a re-onboarding is a staff action for v1 (ENG-562), and
-- `before_state` carries a client's replaced brand documents. The policy is inert while the revoke
-- stands; it is written now so the correct predicate already exists the day a grant is added.
-- Reads reach the browser through service-role routes that reauthorise the human actor.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.workspace_reonboardings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS workspace_reonboardings_staff_select ON public.workspace_reonboardings;
CREATE POLICY workspace_reonboardings_staff_select
  ON public.workspace_reonboardings FOR SELECT TO authenticated
  USING (public.is_staff((SELECT auth.uid())));
REVOKE ALL ON TABLE public.workspace_reonboardings FROM anon, authenticated;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. The stamp columns exist and are nullable:
--      SELECT column_name, is_nullable FROM information_schema.columns
--       WHERE table_schema='public' AND table_name='content_outputs'
--         AND column_name IN ('lens_version_id','guideline_version_id');       -> 2 rows, both YES
-- 2. Historical rows are untouched:
--      SELECT count(*) FROM public.content_outputs WHERE lens_version_id IS NOT NULL;  -> 0
-- 3. The run pin exists:
--      SELECT to_regclass('public.workspace_reonboardings');                   -> workspace_reonboardings
-- 4. RLS is on and there is exactly one SELECT policy:
--      SELECT c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
--       WHERE n.nspname='public' AND c.relname='workspace_reonboardings';      -> true
--      SELECT polname, polcmd FROM pg_policy
--       WHERE polrelid = 'public.workspace_reonboardings'::regclass;           -> 1 row, polcmd 'r'
-- 5. anon/authenticated hold NO table privilege:
--      SELECT grantee, privilege_type FROM information_schema.role_table_grants
--       WHERE table_schema='public' AND table_name='workspace_reonboardings';  -> 0 rows
