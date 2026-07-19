-- U6 · workspace_cost_ledger
--
-- No cost ledger exists anywhere in this project (verified by grep across src/**
-- and supabase/migrations/**). The only money-shaped tables are `credits` and
-- `credit_transactions`. This is greenfield.
--
-- It RECORDS. It does not ENFORCE. Enforcement is U22's per-task spend ceiling,
-- which reads this table.
--
-- `provider` MUST be able to hold 'trigger'. KTD7: a spend ceiling that counts
-- only provider dollars is blind to billed wall-clock, so an agent looping on
-- free-failing tool calls burns compute forever and never trips it.
--
-- Do NOT hang cost columns off `credits` — that table is in the supabase_realtime
-- publication, so every column of an updated row ships to the owning browser.

BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_cost_ledger (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid REFERENCES public.client_workspaces(id) ON DELETE SET NULL,
  actor_user_id       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  provider            text NOT NULL,          -- 'openrouter' | 'byteplus' | 'dashscope' | 'apify' | 'trigger' | ...
  operation           text NOT NULL,          -- 'generate_image' | 'agent_turn_compute' | 'ingest_instagram' | ...
  cost_usd            numeric(12,6) NOT NULL CHECK (cost_usd >= 0),
  external_id         text,                   -- provider's own id: apify runId, trigger runId, generation row id
  task_id             uuid,                   -- agent_tasks.id when the spend came from an agent turn
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Idempotency: the same provider event must never be billed to a workspace twice.
-- Partial, because external_id is NULL for spends with no provider-side id.
CREATE UNIQUE INDEX IF NOT EXISTS workspace_cost_ledger_provider_external_uidx
  ON public.workspace_cost_ledger (provider, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS workspace_cost_ledger_workspace_time_idx
  ON public.workspace_cost_ledger (client_workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS workspace_cost_ledger_task_idx
  ON public.workspace_cost_ledger (task_id) WHERE task_id IS NOT NULL;

-- RLS. This table holds per-client cost_usd — the agency's MARGIN — on a database
-- whose anon key ships to the marketing site and 300+ Studio users.
ALTER TABLE public.workspace_cost_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_cost_ledger_staff_select ON public.workspace_cost_ledger;
CREATE POLICY workspace_cost_ledger_staff_select
  ON public.workspace_cost_ledger
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- No INSERT/UPDATE/DELETE policy for `authenticated` — by design.
-- Every write goes through the service-role client behind a route check.
REVOKE ALL ON public.workspace_cost_ledger FROM anon;

COMMENT ON TABLE public.workspace_cost_ledger IS
  'Provider AND Trigger.dev compute spend, attributed to a client workspace. Records for margin; does not enforce. U22''s per-task spend ceiling reads this — and it must count `provider = ''trigger''` rows, or the brake is blind to the resource the durable runtime uncaps. Staff-readable, service-role-writable, anon denied.';

COMMIT;

-- Verify:
--   SELECT relrowsecurity FROM pg_class WHERE relname='workspace_cost_ledger';           -> t
--   SELECT polname FROM pg_policy WHERE polrelid='public.workspace_cost_ledger'::regclass;
--   SET ROLE anon; SELECT * FROM public.workspace_cost_ledger;                           -> permission denied
