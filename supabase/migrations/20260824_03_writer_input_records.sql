-- ENG-404 U6 (R9, R10, R12; KTD5) — which versioned inputs fed each generated piece.
--
-- APPLIED TO PROD 2026-08-24 — verified in place (columns/constraints/policies + backfill counts).
-- Graduated from supabase/prepared/ on the same day; the replay tooling must apply it, or the
-- test schemas silently diverge from prod.

--
-- ─── What this stores, and what it deliberately does not ───
--
-- REFERENCES, never value copies. Each manifest entry names a source row and its version; it never
-- copies the prompt text. Two reasons, and the second is the one this codebase has already paid for:
--
--   1. A JSONB copy of the prompt would be a second, silently diverging record of the same thing.
--      Caches here drift within a day — the Definitive-flag incident is the precedent.
--   2. The panel's question is "did my edit reach the writer?". A version id can be compared against
--      what is current; a text blob answers a different question and cannot.
--
-- The one exception is a CONTENT HASH, stored for two kinds of input that have no comparable
-- version of their own: the editorial guideline (its row mutates in place, so the id is not a
-- content anchor) and the recent-production block (computed at assembly time from a query, so it has
-- no row at all). A hash is still a reference — it identifies content without reproducing it.
--
-- ─── RLS shape ───
--
-- Mirrors `agent_route_decisions` (20260728120000): service-role writes only, workspace creator or
-- staff may SELECT. No INSERT/UPDATE policy for `authenticated` exists, so a client cannot forge a
-- record of what the writer read — which matters, because this table is the evidence behind
-- "your edit did/did not reach the writer".

BEGIN;

CREATE TABLE IF NOT EXISTS public.writer_input_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,

  -- The piece this record describes. `run_id` is the key the writer seam has in hand and the one
  -- the upsert is idempotent on; `content_output_id` is filled when the output row exists, so the
  -- per-piece panel can look up by either.
  run_id uuid NOT NULL REFERENCES public.runs(id) ON DELETE CASCADE,
  content_output_id uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,

  -- Which assembly produced the manifest. The panel says so, because chat and the automation
  -- pipeline genuinely read different things and an operator comparing two pieces needs to know.
  surface text NOT NULL CHECK (surface IN ('chat_turn', 'pipeline_writer')),

  -- Bumped when the manifest's own shape changes, so an old record is never read as a new one.
  manifest_version integer NOT NULL DEFAULT 1 CHECK (manifest_version >= 1),

  -- [{ section, label, present, sourceTable?, sourceId?, version?, savedAt?, contentHash? }]
  entries jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(entries) = 'array'),

  recorded_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.writer_input_records IS
  'ENG-404 U6 — the versioned inputs that fed one generated piece. References + content hashes only, never value copies. Service-role writes; creator/staff read.';

-- ONE record per run. The durable effect ledger''s checkpointing is NOT exactly-once — a replayed
-- step can re-enter the writer stage — so the write carries its own idempotency rather than
-- trusting the runtime for it. Without this a replay silently doubles a piece''s history.
CREATE UNIQUE INDEX IF NOT EXISTS writer_input_records_run_unique
  ON public.writer_input_records (run_id);

CREATE INDEX IF NOT EXISTS writer_input_records_workspace_recorded_idx
  ON public.writer_input_records (workspace_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS writer_input_records_output_idx
  ON public.writer_input_records (content_output_id)
  WHERE content_output_id IS NOT NULL;

ALTER TABLE public.writer_input_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS writer_input_records_creator_or_staff_select ON public.writer_input_records;
CREATE POLICY writer_input_records_creator_or_staff_select
  ON public.writer_input_records FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_workspaces w
       WHERE w.id = writer_input_records.workspace_id
         AND w.archived_at IS NULL
         AND (w.created_by = (SELECT auth.uid()) OR public.is_staff((SELECT auth.uid())))
    )
  );

-- No INSERT / UPDATE / DELETE policy for `authenticated`, on purpose. RLS denies by default, so
-- writes are service-role only. Adding one later would let a client author the record of what the
-- writer read — the one thing this table must not permit.

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Table + indexes:
--      SELECT count(*) FROM information_schema.tables WHERE table_name='writer_input_records';  -> 1
--      SELECT indexname FROM pg_indexes WHERE tablename='writer_input_records';                 -> 3 rows
-- 2. RLS on, SELECT-only for authenticated:
--      SELECT relrowsecurity FROM pg_class WHERE oid='public.writer_input_records'::regclass;   -> t
--      SELECT polname, polcmd FROM pg_policy WHERE polrelid='public.writer_input_records'::regclass;
--        -> exactly one row, polcmd = 'r'
-- 3. A client cannot write one (ALWAYS-ROLLED-BACK txn under forged claims):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      SET LOCAL ROLE authenticated;
--      INSERT INTO public.writer_input_records (workspace_id, run_id, surface)
--        VALUES ('<own ws>', '<own run>', 'chat_turn');   -> ERROR 42501
--      ROLLBACK;
-- 4. Idempotency: two inserts for the same run_id -> the second raises 23505 (the upsert relies on it).
