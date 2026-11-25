-- ENG-2368 — only the server adds or changes API key rows.
--
-- STAGING first. Production needs Andre's explicit written OK.
--
-- Why: `authenticated` held INSERT and UPDATE on every column of `api_keys`, and RLS let the owner use
-- them. So a key with any scopes could be made, renewed or un-revoked without the API keys page.
--
-- The app writes this table with the service role only: POST /api/api-keys, POST /api/api-keys/:id/revoke,
-- scripts/mint-api-key.mjs, and `touch_api_key_last_used` (SECURITY DEFINER, service role only). MCP OAuth
-- has its own tables, which no user role can write. No code change ships with this.
-- Staging still let every role run `touch_api_key_last_used`; production does not. Revoked here so both match.
-- Kept: SELECT and DELETE of a person's own keys, as today.
--
-- Deploy order: any. Previews and a Vercel rollback are unaffected: every deployed version writes keys with the
-- service role. No data change, idempotent, brief locks.
-- Rollback: supabase/prepared/ROLLBACK_20261125_03_api_keys_server_written.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.api_keys FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Publishers insert own api keys" ON public.api_keys;
DROP POLICY IF EXISTS "Publishers update own api keys" ON public.api_keys;

REVOKE ALL ON FUNCTION public.touch_api_key_last_used(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_api_key_last_used(text) TO service_role;

COMMIT;
