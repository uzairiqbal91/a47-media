-- O5 · Brand deep-research runs — the ledger for the staff-triggered multi-source research pass.
--
-- APPLIED TO PROD 2026-07-16 (verified: RLS on; authenticated has SELECT but NOT TRUNCATE/INSERT;
-- anon denied). Applied after 20260716_client_onboarding_status.sql. This file is the record.
--
-- ─── What it is ───
--
-- One row per "Run deep research" click. The research route is bounded, poll-based, and
-- fire-and-forget on Vercel (NOT the deferred durable runtime): it inserts a 'running' row,
-- kicks the async work, and returns the run id; the client polls this row until it is
-- 'completed' | 'failed'. A closed tab is recovered by the same poll on next open. Concurrency
-- is serialized by withAdvisoryLock (row-lease on api_lease_locks, 360s TTL) — NOT a partial
-- unique index on status='running', which would have no TTL and permanently wedge future runs
-- behind a crashed one.
--
-- `sources` holds the cited source list the pass gathered (url + title + which §section it seeded);
-- `cost_usd` accumulates the OpenRouter/Tavily spend so the per-run cost cap can be enforced.
--
-- ─── RLS + grants (sec-new-01 footprint for a NEW table) ───
--
-- Staff read; every write goes through the service-role client behind a route check. On THIS
-- project `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public` grants ALL to anon AND
-- authenticated on every new table — enabling RLS does not undo it, and neither does
-- REVOKE ... FROM PUBLIC (the grants are held by role name). TRUNCATE is NOT subject to RLS, so
-- leaving the default grant hands authenticated a straight-through wipe. Revoke to zero, grant
-- back exactly SELECT, and let RLS narrow that SELECT to staff.

BEGIN;

CREATE TABLE IF NOT EXISTS public.brand_research_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  actor_user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,

  status              text NOT NULL DEFAULT 'running'
                        CHECK (status IN ('running', 'completed', 'failed')),
  -- Cited sources gathered this run: [{ url, title, section }]. UNTRUSTED web content —
  -- wrapped before it reaches any model, and only ever written to INFERRED/NEEDS_VALIDATION
  -- guideline targets (never over a human-confirmed field).
  sources             jsonb NOT NULL DEFAULT '[]'::jsonb,
  cost_usd            numeric(12,6),
  -- Populated on a 'failed' run for the poll UI ('cost_cap' | 'no_sources' | provider error).
  error               text,

  created_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz
);

-- The poll reads the latest run for a workspace; the roster/Brand tab shows research history.
CREATE INDEX IF NOT EXISTS brand_research_runs_workspace_idx
  ON public.brand_research_runs (client_workspace_id, created_at DESC);

-- ─── RLS ───

ALTER TABLE public.brand_research_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_research_runs_staff_select ON public.brand_research_runs;
CREATE POLICY brand_research_runs_staff_select
  ON public.brand_research_runs FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- ─── The grant surface, not just the policies ───

REVOKE ALL ON public.brand_research_runs FROM anon, authenticated;
GRANT SELECT ON public.brand_research_runs TO authenticated;

COMMENT ON TABLE public.brand_research_runs IS
  'One staff-triggered brand deep-research pass. Poll-based on Vercel (not the durable runtime); serialized by withAdvisoryLock. sources is UNTRUSTED web content, wrapped before any model and merged only onto INFERRED/NEEDS_VALIDATION guideline targets.';

COMMIT;

-- ─── Verify ───
--   SELECT relrowsecurity FROM pg_class WHERE relname='brand_research_runs';        -> t
--   SET ROLE anon;          SELECT * FROM public.brand_research_runs;               -> permission denied
--   SET ROLE authenticated; SELECT has_table_privilege('brand_research_runs','TRUNCATE'); -> f
