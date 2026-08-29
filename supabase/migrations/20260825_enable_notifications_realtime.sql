-- ENG-380: deliver notification INSERT/UPDATE events to the signed-in owner.
-- RLS on public.notifications remains the authorization boundary; the browser filter only narrows delivery.
-- The publication may not exist in the local public-schema replay harness, so this is intentionally a no-op there.
-- Rollback: ALTER PUBLICATION supabase_realtime DROP TABLE public.notifications;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END$$;

-- The guardrail every other realtime-published table in this schema carries (see the comments on
-- `credits` and `content_outputs`). Publishing a table ships EVERY column of the changed row to the
-- authorized browser session, so the comment is the thing that makes a future column author stop
-- and check. Today's columns are all the owner's own: id, publisher_id, type, title, message,
-- related_run_id, related_automation_id, preview_data, is_read, created_at.
COMMENT ON TABLE public.notifications IS
  'Realtime-published via supabase_realtime (INSERT + UPDATE, ENG-380). Every column of the changed row is shipped to the owning browser session, RLS-filtered to publisher_id = auth.uid() by notifications_select_own. Do NOT add columns containing sensitive data (tokens, internal notes, another user’s identifiers) without first dropping this table from the publication.';
