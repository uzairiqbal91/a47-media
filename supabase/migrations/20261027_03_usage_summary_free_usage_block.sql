-- ENG-1417. PRODUCTION BILLING MIGRATION: Andre's explicit written approval
-- is required before applying this, even if staging has passed.
--
-- The usage bar said "No active plan — your plan is paused or ended" to everyone the ENG-1362
-- gate turned away, including people who never had a plan. usage_summary now also says WHY an
-- account on plan 'none' gets no free usage, so the bar can say what to do:
--   'email_domain' — not a Google sign-in and the domain is not on email_domain_allowlist
--                    (confirming the email would not unlock it either)
--   'inbox_taken'  — an earlier account already uses the same inbox (normalize_email_inbox)
--   null           — anything else: free usage, a paid plan, only the email still to confirm,
--                    or a paid plan that was paused or ended (that wording stays)
--
-- 1. free_plan_block_reason() holds the identity half of the gate, and is_free_plan_eligible()
--    is rewritten as "confirmed email AND no block reason", so the two can never disagree.
--    Same rules as 20261016_02: grandfathered before 10 Oct, then Google or an allowlisted
--    domain, then first account per inbox.
-- 2. usage_summary gains a free_usage_block column. Adding a column changes its return type, so
--    it is dropped and recreated (no views or functions depend on it); the body is otherwise the
--    live one. Callers read columns by name, so the deployed code keeps working.
--
-- Who can call what does not change: both functions stay service role only.
-- Undo: re-run 20261016_02_free_plan_email_alias_gate.sql (is_free_plan_eligible), recreate
-- usage_summary from 20261007_02_usage_allowances.sql, DROP FUNCTION free_plan_block_reason(uuid).
BEGIN;

CREATE OR REPLACE FUNCTION public.free_plan_block_reason(p_publisher_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    -- Grandfather every account created before the farming started.
    WHEN u.created_at < '2026-10-10T00:00:00Z' THEN NULL
    -- COALESCE: with no 'provider' the test is NULL, and NOT NULL would skip this branch.
    WHEN NOT COALESCE(
      COALESCE(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
      OR u.raw_app_meta_data ->> 'provider' = 'google'
      OR EXISTS (
        SELECT 1 FROM public.email_domain_allowlist AS d
         WHERE d.domain = lower(split_part(u.email, '@', 2))
      ),
      false
    ) THEN 'email_domain'
    -- One free allowance per inbox: an earlier account on the same normalised inbox wins.
    WHEN EXISTS (
      SELECT 1 FROM auth.users AS o
       WHERE o.id <> u.id
         AND (o.created_at, o.id) < (u.created_at, u.id)
         AND public.normalize_email_inbox(o.email) = public.normalize_email_inbox(u.email)
    ) THEN 'inbox_taken'
  END
    FROM auth.users AS u
   WHERE u.id = p_publisher_id;
$function$;

REVOKE ALL ON FUNCTION public.free_plan_block_reason(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_plan_block_reason(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.is_free_plan_eligible(p_publisher_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE((
    SELECT u.email_confirmed_at IS NOT NULL
       AND public.free_plan_block_reason(u.id) IS NULL
      FROM auth.users AS u
     WHERE u.id = p_publisher_id
  ), false);
$function$;

REVOKE ALL ON FUNCTION public.is_free_plan_eligible(uuid) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public.usage_summary(uuid);

CREATE FUNCTION public.usage_summary(p_publisher_id uuid)
RETURNS TABLE (
  plan text,
  weekly_limit_cents integer,
  used_cents integer,
  period_start timestamptz,
  resets_at timestamptz,
  extra_cents integer,
  is_staff boolean,
  free_usage_block text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_state record;
  v_allowance public.usage_allowances%ROWTYPE;
BEGIN
  SELECT * INTO v_state FROM public.usage_lock_and_roll(p_publisher_id);
  SELECT * INTO v_allowance FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id;
  plan := v_allowance.plan;
  weekly_limit_cents := v_allowance.weekly_limit_cents;
  used_cents := v_allowance.used_cents;
  period_start := v_allowance.period_start;
  resets_at := v_allowance.period_start + interval '604800 seconds';
  extra_cents := greatest(0, v_state.balance);
  is_staff := v_state.staff;
  -- ENG-1417: only for plan 'none', and never for a paid plan that was paused or ended.
  free_usage_block := CASE
    WHEN v_allowance.plan = 'none' AND NOT v_state.staff
      AND NOT EXISTS (
        SELECT 1 FROM public.billing_subscriptions AS b
         WHERE b.publisher_id = p_publisher_id AND b.plan_state IN ('paused', 'ended')
      )
    THEN public.free_plan_block_reason(p_publisher_id)
  END;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.usage_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_summary(uuid) TO service_role;

COMMIT;
