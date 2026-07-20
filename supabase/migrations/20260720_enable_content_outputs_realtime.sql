-- =============================================================
-- #348 (R5) · Enable Realtime on public.content_outputs so a workspace browser can subscribe to
-- INSERTs on its own rows and refresh the feed live (no manual reload).
--
-- OPERATOR-APPLIED (a realtime-publication change — NOT the story_* hand-run convention). After
-- applying to prod, verify: content_outputs appears in pg_publication_tables for supabase_realtime.
--
-- INSERT-only is the delivery model the subscriber uses (WorkspaceProvider) — it avoids the
-- video_progress heartbeat UPDATE firehose and re-shipping the large `content` jsonb. REPLICA
-- IDENTITY DEFAULT is sufficient: on INSERT, payload.new carries every column regardless (only
-- payload.old on UPDATE/DELETE is PK-truncated, which this feature doesn't read).
--
-- RLS is what restricts delivery: browser realtime runs as `authenticated`, so Supabase evaluates the
-- existing `content_outputs_select_own` policy (run_id IN (SELECT runs.id WHERE runs.publisher_id =
-- auth.uid())) PER EVENT and delivers only rows whose run the VIEWER personally owns. Do NOT relax
-- that policy here — a co-viewer seeing a colleague's automation content live is the deferred Option B
-- and needs a security-reviewed workspace-membership arm on the SELECT policy.
--
-- ─── Harness note (why the extra publication-existence guard vs the credits precedent) ───
-- The 2026-07-14 baseline is a public-only pg_dump; `supabase_realtime` is a cluster-level object and
-- is NOT in it. The integration harness (and CI fresh-replay) globs and replays every file in
-- supabase/migrations/, so a bare `ALTER PUBLICATION supabase_realtime …` would ERROR on the missing
-- publication and break the whole suite. `pg_publication_tables` alone does not protect against this
-- (a missing publication yields NO rows, so a NOT-EXISTS guard proceeds to the failing ALTER). So we
-- also gate on `pg_publication` existence: absent (harness/CI) → safe no-op; present (prod) → additive.
--
-- Rollback:
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.content_outputs;
-- =============================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'content_outputs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.content_outputs;
  END IF;
END$$;

COMMENT ON TABLE public.content_outputs IS
  'Realtime-published via supabase_realtime (INSERT-only, per #348). Every column of the new row is shipped to the owning browser session on INSERT (RLS-filtered by content_outputs_select_own: run.publisher_id = auth.uid()). Do NOT add columns containing sensitive data without first revisiting the publication.';
