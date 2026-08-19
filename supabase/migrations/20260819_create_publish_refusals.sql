-- ENG-298 U4 (R8) — publish_refusals: an insert-only record of every publish-gate refusal.
--
-- WHY: refusals are ephemeral today. The sources gate and the claim check each return a string to
-- the caller and leave nothing behind, so "how often does the gate refuse editorial-backed work?"
-- — the question R6 has to answer two weeks after ship, and the one that decides whether a
-- warn-only mode is worth building — can only be estimated. ENG-274/275 measured ~46% refusal on
-- real drafts by hand; this is the same number, queryable.
--
-- WHAT IT IS NOT: this table is MEASUREMENT, never a gate input. No publish path, gate, or
-- precondition may read it (KTD5) — an advisory record that acquires a reader becomes a gate
-- nobody designed, and this one is written best-effort, so a gate reading it would be a gate whose
-- evidence is allowed to be missing. `docs/solutions/conventions/an-advisory-flag-must-be-
-- structurally-prevented-from-becoming-a-gate.md`. The isolation is enforced by a test, not by
-- this comment.
--
-- `news_id` is the editorial-backed discriminator: non-null means the refused output was built
-- from a library article, which is the population R6 reports on.

BEGIN;

CREATE TABLE IF NOT EXISTS public.publish_refusals (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- Which publish surface refused. No CHECK — the surface list grows (six today, and a seventh
  -- was the one missed last time), and a new surface must never fail its INSERT and lose the
  -- measurement it was added to provide.
  surface           text NOT NULL,
  -- Which gate refused: 'sources' | 'claim_check'. No CHECK, same reason.
  gate              text NOT NULL,
  reason            text,
  content_output_id uuid REFERENCES public.content_outputs(id) ON DELETE SET NULL,
  workspace_id      uuid,
  -- The backing library article, when the output has a run linking to one. NULL for a piece with
  -- no article behind it.
  news_id           uuid,
  content_class     text
);

CREATE INDEX IF NOT EXISTS publish_refusals_created_at_idx
  ON public.publish_refusals (created_at DESC);
-- The R6 report reads editorial-backed refusals in a window; partial index keeps it cheap as the
-- table grows without the report having to filter the whole history.
CREATE INDEX IF NOT EXISTS publish_refusals_news_created_idx
  ON public.publish_refusals (news_id, created_at DESC)
  WHERE news_id IS NOT NULL;

-- ── Posture (mirrors 20260719_create_ops_alerts.sql, one notch tighter) ──
--
-- The dump's `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` hands every new table's full grant set
-- (including TRUNCATE, which RLS does NOT police) to anon/authenticated at creation. Assert the
-- grants explicitly. Unlike ops_alerts, `authenticated` gets NOTHING here, not even SELECT: the
-- only reader is the operator-run report script on the service client, and a table with no
-- in-app reader is the cheapest possible proof that no gate reads it.
REVOKE ALL ON public.publish_refusals FROM PUBLIC;
REVOKE ALL ON public.publish_refusals FROM anon;
REVOKE ALL ON public.publish_refusals FROM authenticated;
GRANT ALL ON public.publish_refusals TO service_role;

ALTER TABLE public.publish_refusals ENABLE ROW LEVEL SECURITY;
-- Zero policies, deliberately. RLS with no policy denies every row to every non-bypassing role;
-- service_role bypasses RLS, so the single writer still works.

COMMENT ON TABLE public.publish_refusals IS
  'ENG-298 R8 — insert-only log of publish-gate refusals (sources gate / claim check) across every refusing surface. MEASUREMENT ONLY: no gate, publish path or precondition may read it (KTD5); written best-effort, so a missing row never means a publish succeeded. Service-role-only; anon and authenticated denied everything.';

COMMIT;

-- Verify (both ways):
--   SELECT relrowsecurity FROM pg_class WHERE relname='publish_refusals';                     -> t
--   SELECT count(*) FROM pg_policies WHERE tablename='publish_refusals';                      -> 0
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name='publish_refusals' AND grantee IN ('anon','authenticated');            -> 0 rows
--   SET ROLE authenticated; SELECT * FROM public.publish_refusals;                            -> permission denied
