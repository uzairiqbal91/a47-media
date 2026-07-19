-- U13 (R16) — ops_alerts: a generic staff-only operational-alert table with dedupe-upsert.
--
-- APPLIED TO PROD 2026-07-19 — run via MCP execute_sql with explicit operator authorization;
-- verified both ways (RLS enabled, anon denied, authenticated SELECT-only, zero TRUNCATE grant, the
-- staff-select policy present). The reporting code tolerates this table being absent, so
-- deploy-before-DDL is safe either way.
--
-- WHY: refund failures are log-only today — a failure class that went unnoticed for months (616
-- unrefunded generations, the FK-violating refund_credits p_related_id bug). Every refund site now
-- writes a deduplicated alert here (best-effort, never masking the refund path), surfaced staff-only
-- in Mission Control with ack/resolve. `kind` has NO CHECK constraint — evolving vocabulary, the
-- `camera_move` precedent — so future alert classes need no migration.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ops_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL,              -- 'refund_failure' | future classes (no CHECK — evolving)
  dedupe_key       text NOT NULL,              -- e.g. the generation/shot id the refund was for
  message          text NOT NULL,
  context          jsonb NOT NULL DEFAULT '{}'::jsonb,  -- amount, user, table, error text, …
  occurrence_count integer NOT NULL DEFAULT 1,
  first_seen_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acked', 'resolved')),
  resolved_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at      timestamptz,
  CONSTRAINT ops_alerts_kind_dedupe_key UNIQUE (kind, dedupe_key)
);

CREATE INDEX IF NOT EXISTS ops_alerts_status_last_seen_idx
  ON public.ops_alerts (status, last_seen_at DESC);

-- ── Posture (repo law; mirrors 20260714_workspace_cost_ledger.sql + the TRUNCATE lesson) ──
--
-- The dump's `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` hands every new table's full grant set
-- (including TRUNCATE, which RLS does NOT police) to anon/authenticated at creation. Assert the
-- grants explicitly: anon gets NOTHING, authenticated is trimmed to SELECT (RLS then narrows rows
-- to staff), service_role holds everything (it is the only writer).
REVOKE ALL ON public.ops_alerts FROM PUBLIC;
REVOKE ALL ON public.ops_alerts FROM anon;
REVOKE ALL ON public.ops_alerts FROM authenticated;
GRANT SELECT ON public.ops_alerts TO authenticated;
GRANT ALL ON public.ops_alerts TO service_role;

ALTER TABLE public.ops_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ops_alerts_staff_select ON public.ops_alerts;
CREATE POLICY ops_alerts_staff_select
  ON public.ops_alerts
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- No INSERT/UPDATE/DELETE policy for `authenticated` — by design. Every write (the dedupe upsert,
-- ack/resolve) goes through the service-role client behind a staff-checked route.
-- NOT added to the supabase_realtime publication (operational data; polling the panel is enough).

COMMENT ON TABLE public.ops_alerts IS
  'Deduplicated operational alerts (kind + dedupe_key), fed by best-effort reporters (first: refund failures via reportRefundFailure). Staff-readable via is_staff RLS; service-role-writable only; anon denied everything; authenticated trimmed to SELECT (TRUNCATE is not policed by RLS — never leave the default grant).';

COMMIT;

-- Verify (both ways):
--   SELECT relrowsecurity FROM pg_class WHERE relname='ops_alerts';                          -> t
--   SELECT grantee, privilege_type FROM information_schema.role_table_grants
--     WHERE table_name='ops_alerts' AND grantee IN ('anon','authenticated');                 -> authenticated/SELECT only
--   SET ROLE anon; SELECT * FROM public.ops_alerts;                                          -> permission denied
