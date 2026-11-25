-- Rolls back 20261125_04_social_connections_server_written.sql (ENG-2382). Idempotent, no data change.
-- Reopens the hole: a signed-in person can again write every column of their own connection rows.

BEGIN;

SET LOCAL lock_timeout = '3s';

GRANT INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.social_connections TO anon, authenticated;

DROP POLICY IF EXISTS "Users can insert own connections" ON public.social_connections;
CREATE POLICY "Users can insert own connections" ON public.social_connections
  FOR INSERT WITH CHECK ((publisher_id = auth.uid()));
DROP POLICY IF EXISTS "Users can update own connections" ON public.social_connections;
CREATE POLICY "Users can update own connections" ON public.social_connections
  FOR UPDATE USING ((publisher_id = auth.uid()));

COMMIT;
