-- Rolls back 20261125_05_pieces_and_runs_server_written.sql (ENG-2383). Idempotent, no data change.
-- Reopens the hole: a signed-in person can again write the columns the triggers do not block.

BEGIN;

SET LOCAL lock_timeout = '3s';

GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.content_outputs TO anon, authenticated;
GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.runs TO anon, authenticated;
-- Redundant once the table grant is back; removing it restores the exact ACL.
REVOKE UPDATE (is_current) ON TABLE public.content_outputs FROM authenticated;

DROP POLICY IF EXISTS content_outputs_insert_own ON public.content_outputs;
CREATE POLICY content_outputs_insert_own ON public.content_outputs
  FOR INSERT TO authenticated WITH CHECK ((run_id IN ( SELECT runs.id FROM runs WHERE (runs.publisher_id = auth.uid()))));
DROP POLICY IF EXISTS runs_insert_own ON public.runs;
CREATE POLICY runs_insert_own ON public.runs
  FOR INSERT WITH CHECK ((auth.uid() = publisher_id));
DROP POLICY IF EXISTS runs_update_own ON public.runs;
CREATE POLICY runs_update_own ON public.runs
  FOR UPDATE USING ((auth.uid() = publisher_id));

COMMIT;
