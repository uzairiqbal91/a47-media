-- ENG-2383 — only the server writes pieces (`content_outputs`) and runs.
--
-- STAGING first. Production needs Andre's explicit written OK.
--
-- Why: `anon` and `authenticated` held INSERT and UPDATE on every column of both tables, and RLS let a run's
-- owner use them. The triggers block some columns, but a person could still write `client_workspace_id`,
-- `review_status`, `reviewed_by`, `approval_note`, `content`, picture and video addresses on their own pieces,
-- and a storyboard on a run when adding it. So a forged "approved" piece could show in another client's feed.
--
-- The app writes both tables with the service role, after its own checks. One signed-in write exists: the
-- history page's "Make current" sets `is_current` on the person's own pieces. It keeps exactly that column.
-- 8 days of production API logs show no signed-in write to either table. Every database function that writes
-- them is SECURITY DEFINER and service role only; foreign-key actions run as the table owner. The triggers stay.
-- Kept: SELECT on both and DELETE of a person's own runs, as today. (Pieces have no delete policy.)
--
-- Deploy order: any. Branch previews and a Vercel rollback are unaffected: no deployed version needs more than
-- `is_current`. No data change, idempotent, brief locks.
-- Rollback: supabase/prepared/ROLLBACK_20261125_05_pieces_and_runs_server_written.sql

BEGIN;

SET LOCAL lock_timeout = '3s';

-- A table-level REVOKE also removes any column-level grant of the same kind.
REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.content_outputs FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, TRIGGER, REFERENCES ON TABLE public.runs FROM PUBLIC, anon, authenticated;

GRANT UPDATE (is_current) ON TABLE public.content_outputs TO authenticated;

DROP POLICY IF EXISTS content_outputs_insert_own ON public.content_outputs;
DROP POLICY IF EXISTS runs_insert_own ON public.runs;
DROP POLICY IF EXISTS runs_update_own ON public.runs;
-- content_outputs_update_own stays: it scopes `is_current` to the person's own runs.

COMMIT;
