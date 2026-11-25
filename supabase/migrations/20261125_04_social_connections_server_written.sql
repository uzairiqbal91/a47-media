-- ENG-2382 — only the server adds or changes social connection rows.
--
-- STAGING first. Production needs Andre's explicit written OK.
--
-- Why: `anon` and `authenticated` held INSERT and UPDATE on every column of `social_connections`, and RLS let
-- the owner use them. A person could file a row under another workspace, or name another account's posting
-- id. Publishing and disconnecting find rows by workspace with full access.
--
-- The app writes this table with the service role only: the Post for Me callback, the Postiz completion, the
-- LinkedIn and X sign-ins, every disconnect, the webhooks, publishing and the workspace migration. Browsers
-- only read it. 8 days of production API logs show no signed-in write.
-- Kept: SELECT and DELETE of a person's own rows, as today. Foreign-key actions run as the table owner.
--
-- Deploy order: any. Branch previews and a Vercel rollback are unaffected: every deployed version writes with
-- the service role. No data change, idempotent, brief locks.
-- Rollback: supabase/prepared/ROLLBACK_20261125_04_social_connections_server_written.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.social_connections FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Users can insert own connections" ON public.social_connections;
DROP POLICY IF EXISTS "Users can update own connections" ON public.social_connections;

COMMIT;
