-- ENG-2377 — only the server adds or changes automation rows.
--
-- STAGING first. Production (touches spending) needs Andre's explicit written OK.
--
-- Why: `anon` and `authenticated` held INSERT and UPDATE on every column of `automations`, and RLS let the
-- owner use them. The checks that matter (may this person generate, 10 per client, the spend
-- confirmation) are in the app, so a direct write skipped them.
--
-- The app writes this table with the service role only, after its own checks: the website, MCP and chat
-- through src/lib/automation/manage.ts, and the crons. `client_workspaces_pause_automations_on_archive`
-- is SECURITY DEFINER, and foreign-key actions run as the table owner: both unchanged.
-- Kept: SELECT and DELETE of a person's own rows, as today.
--
-- DEPLOY ORDER: the app change that ships with this file FIRST, then this file. The website's create used
-- to insert with the person's session; with the old code and this migration, creating an automation on the
-- website answers "Failed to create automation" (nothing else is affected). New code works either way.
--
-- A branch preview shares staging's database: a preview built from code older than this change cannot create
-- automations on the website once this is applied there. Rebase it, or use MCP or stg.a47media.com.
-- A Vercel rollback to a deployment before this change does the same to production: run the rollback file
-- too, or roll forward. MCP creates, edits, pauses and runs are never affected.
--
-- No data change, idempotent, brief locks.
-- Rollback: supabase/prepared/ROLLBACK_20261125_02_automations_server_written.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.automations FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS automations_insert_own ON public.automations;
DROP POLICY IF EXISTS automations_update_own ON public.automations;

COMMIT;
