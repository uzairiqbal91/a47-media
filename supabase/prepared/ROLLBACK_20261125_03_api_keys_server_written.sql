-- Rolls back 20261125_03_api_keys_server_written.sql (ENG-2368). Idempotent, no data change.
-- Reopens the hole: a signed-in person can again add and change their own API key rows.
-- Production never granted `anon` anything here. Staging did; RLS refused it every row, so it stays off.

BEGIN;

SET LOCAL lock_timeout = '3s';

GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.api_keys TO authenticated;

DROP POLICY IF EXISTS "Publishers insert own api keys" ON public.api_keys;
CREATE POLICY "Publishers insert own api keys" ON public.api_keys
  FOR INSERT WITH CHECK ((publisher_id = auth.uid()));
DROP POLICY IF EXISTS "Publishers update own api keys" ON public.api_keys;
CREATE POLICY "Publishers update own api keys" ON public.api_keys
  FOR UPDATE USING ((publisher_id = auth.uid())) WITH CHECK ((publisher_id = auth.uid()));

COMMIT;
