-- ENG-1144 (pricing step 5). Mission Control bills the client account.
--
-- APPLY TO PROD ONLY AT THE ENG-1142 PROMOTION, together with the step-3 migrations it depends on
-- (20261007_02_usage_allowances.sql, 20261007_03_usage_rpcs_in_cents.sql: usage_take, usage_summary,
-- usage_remaining). Applied to staging first.
--
-- 1. client_workspaces.billing_publisher_id — the client's EXISTING account that pays for everything
--    the workspace does (weekly limit first, then extra usage). Staff pick it; there is no client
--    acceptance step. It grants NO access: workspace access stays `created_by = actor OR
--    is_staff(actor)` plus the external allowlist. Nothing here reads it for authorization.
--    The three columns are server-managed (staff route, service role): the owner_all RLS policy is
--    column-blind, so without the trigger arm below a workspace owner could point billing at any
--    account, or clear it.
-- 2. client_workspace_audit_log may record a billing-account change ('billing_publisher_id').
-- 3. workspace_usage_events — one row per workspace charge decision: who paid (the client account
--    or A47) and why A47 paid (no account picked, test client, staff account, staff chose to run on
--    A47 while the client was out of usage, the free first brand setup). It is a RECORD, not a gate:
--    each charge is made idempotent by deduct_credits' own dedupe id first.
-- 4. workspace_usage_notices — the "client is out of usage" email goes out ONCE per billing account
--    per weekly window (whichever of its workspaces hits it first): the INSERT that wins the primary
--    key sends it.

BEGIN;

-- ── 1. The billing account ───────────────────────────────────────────────────────────────
ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS billing_publisher_id uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS billing_set_by uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS billing_set_at timestamptz;

COMMENT ON COLUMN public.client_workspaces.billing_publisher_id IS
  'ENG-1144: the client account that pays for this workspace (weekly limit, then extra usage). NULL = A47 pays (cost recorded, nobody charged). Grants NO access. Server-managed: written only by the staff billing-account route (service role).';
COMMENT ON COLUMN public.client_workspaces.billing_set_by IS 'ENG-1144: staff member who last set billing_publisher_id.';
COMMENT ON COLUMN public.client_workspaces.billing_set_at IS 'ENG-1144: when billing_publisher_id was last set.';

CREATE INDEX IF NOT EXISTS idx_cw_billing_publisher_id
  ON public.client_workspaces (billing_publisher_id)
  WHERE billing_publisher_id IS NOT NULL;

-- The write guard, as live on staging (20260914_01) plus the three billing columns.
CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.onboarding_status  IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
        OR NEW.is_personal      IS DISTINCT FROM false
        OR NEW.content_languages IS NOT NULL
        OR NEW.website_url      IS NOT NULL
        OR NEW.workspace_kind   IS DISTINCT FROM 'standard'
        OR NEW.billing_publisher_id IS NOT NULL
        OR NEW.billing_set_by   IS NOT NULL
        OR NEW.billing_set_at   IS NOT NULL
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status   IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at      IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by      IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language  IS DISTINCT FROM OLD.content_language
        OR NEW.is_personal       IS DISTINCT FROM OLD.is_personal
        OR NEW.content_languages IS DISTINCT FROM OLD.content_languages
        OR NEW.website_url       IS DISTINCT FROM OLD.website_url
        OR NEW.workspace_kind    IS DISTINCT FROM OLD.workspace_kind
        OR NEW.billing_publisher_id IS DISTINCT FROM OLD.billing_publisher_id
        OR NEW.billing_set_by    IS DISTINCT FROM OLD.billing_set_by
        OR NEW.billing_set_at    IS DISTINCT FROM OLD.billing_set_at
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() TO service_role;

-- ── 2. Audit log may record the billing account ────────────────────────────────────────────
ALTER TABLE public.client_workspace_audit_log
  DROP CONSTRAINT IF EXISTS client_workspace_audit_log_field_check;
ALTER TABLE public.client_workspace_audit_log
  ADD CONSTRAINT client_workspace_audit_log_field_check
  CHECK (field = ANY (ARRAY[
    'am_user_id',
    'editorial_owner_name',
    'next_refresh_due',
    'definitive_transition',
    'editorial_guideline_generated',
    'editorial_guideline_approved',
    'editorial_guideline_rolled_back',
    'claim_check_override',
    'name',
    'guideline_gate_override',
    'onboarding_source_skipped',
    'is_test',
    'billing_publisher_id'
  ]));

-- ── 3. Who paid for each workspace charge ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.workspace_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  -- Unique per charged thing (a turn id, a piece id, a morning plan id...). Same key = same charge.
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 300),
  kind text NOT NULL CHECK (kind IN (
    'chat_turn', 'automation_run', 'piece', 'research', 'trend_scan', 'read_social_account',
    'read_social_post', 'watch_video', 'read_image', 'morning_run', 'reel', 'brand_research',
    'agent_video', 'media'
  )),
  cents integer NOT NULL CHECK (cents >= 0),
  -- Vendor cost behind an exact-cost charge (chat turns), when known.
  cost_usd numeric,
  paid_by text NOT NULL CHECK (paid_by IN ('client', 'a47')),
  billing_publisher_id uuid REFERENCES public.publishers(id) ON DELETE SET NULL,
  -- Why A47 paid. NULL when the client paid.
  a47_reason text CHECK (a47_reason IS NULL OR a47_reason IN (
    'no_billing_account', 'test_workspace', 'staff_account', 'preview_workspace',
    'staff_confirmed', 'first_brand_setup', 'client_out_of_usage'
  )),
  actor_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((paid_by = 'client') = (a47_reason IS NULL)),
  UNIQUE (workspace_id, dedupe_key)
);

COMMENT ON TABLE public.workspace_usage_events IS
  'ENG-1144: one row per Mission Control workspace charge — who paid (client account or A47) and why A47 paid. A record, not a gate: deduct_credits dedupe ids make each charge idempotent. Service role only.';

CREATE INDEX IF NOT EXISTS idx_workspace_usage_events_workspace_created
  ON public.workspace_usage_events (workspace_id, created_at DESC);

ALTER TABLE public.workspace_usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_usage_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.workspace_usage_events TO service_role;

-- ── 4. One "out of usage" email per billing account per weekly window ──────────────────────
CREATE TABLE IF NOT EXISTS public.workspace_usage_notices (
  -- The workspace whose work first hit the limit this window (the email names it).
  workspace_id uuid NOT NULL REFERENCES public.client_workspaces(id) ON DELETE CASCADE,
  billing_publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  -- The billing account's weekly window (usage_allowances.period_start) the notice is for.
  period_start timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('out_of_usage')),
  recipients text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (billing_publisher_id, period_start, kind)
);

COMMENT ON TABLE public.workspace_usage_notices IS
  'ENG-1144: the client-out-of-usage email, at most once per billing account per weekly window. The INSERT that wins the primary key sends. Service role only.';

ALTER TABLE public.workspace_usage_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.workspace_usage_notices FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.workspace_usage_notices TO service_role;

-- ── 5. Staff find an existing account by email ──────────────────────────────────────────────
-- Emails live in auth.users, which PostgREST cannot reach. Service role only: the staff route
-- checks is_staff before calling it. Matches the start of an address or the whole address.
CREATE OR REPLACE FUNCTION public.staff_find_accounts_by_email(p_query text, p_limit integer DEFAULT 10)
RETURNS TABLE (publisher_id uuid, email text, display_name text, is_staff boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT p.id, u.email::text, p.display_name, COALESCE(p.is_staff, false)
    FROM auth.users AS u
    JOIN public.publishers AS p ON p.id = u.id
   WHERE length(btrim(COALESCE(p_query, ''))) >= 3
     AND u.email IS NOT NULL
     AND lower(u.email) LIKE replace(replace(replace(lower(btrim(p_query)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
   ORDER BY lower(u.email)
   LIMIT least(greatest(COALESCE(p_limit, 10), 1), 25)
$function$;

REVOKE ALL ON FUNCTION public.staff_find_accounts_by_email(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_find_accounts_by_email(text, integer) TO service_role;

COMMIT;

-- Verify (staging):
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'client_workspaces' AND column_name LIKE 'billing_%';          -> 3 rows
--   SELECT pg_get_functiondef('public.client_workspaces_block_client_writes()'::regprocedure)
--          LIKE '%billing_publisher_id%';                                             -> t
--   SELECT has_table_privilege('authenticated', 'public.workspace_usage_events', 'SELECT');  -> f
--   SELECT has_table_privilege('authenticated', 'public.workspace_usage_notices', 'SELECT'); -> f
