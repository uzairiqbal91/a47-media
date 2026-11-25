-- Rolls back 20261125_02_automations_server_written.sql (ENG-2377). Idempotent, no data change.
-- Reopens the hole: a signed-in person can again write every column of their own automation rows.

BEGIN;

SET LOCAL lock_timeout = '3s';

GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.automations TO anon, authenticated;

DROP POLICY IF EXISTS automations_insert_own ON public.automations;
CREATE POLICY automations_insert_own ON public.automations
  FOR INSERT WITH CHECK ((publisher_id = auth.uid()));
DROP POLICY IF EXISTS automations_update_own ON public.automations;
CREATE POLICY automations_update_own ON public.automations
  FOR UPDATE USING ((publisher_id = auth.uid()));

COMMIT;
