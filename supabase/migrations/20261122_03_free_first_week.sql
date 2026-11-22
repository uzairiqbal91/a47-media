-- ENG-2254. PRODUCTION BILLING MIGRATION. Andre gave his written OK on 22 Nov 2026 (via the
-- question tool, recorded on ENG-2254) to apply this to production once it has passed on staging.
--
-- A new free account's FIRST week is $3 of usage (300 cents) instead of $1, so the default first
-- video plus a few images fit (ENG-2248: every free user who made something used up the whole $1
-- week in one sitting). From the first weekly reset it is the normal free week again.
--
-- "First week" = the allowance's first window: period_start is still anchor_at and less than
-- 7 days have passed. The row is created once per person, so an existing account never gets it,
-- and the free-plan gate (is_free_plan_eligible) still decides who gets 'free' at all.
--
-- 1. usage_free_limit_cents(anchor_at, period_start): 300 in the first window, else the free limit.
-- 2. ensure_usage_allowance: the 'free' insert and the 'none' -> 'free' lift use it.
-- 3. usage_lock_and_roll: when a free week rolls, the limit goes back to the free limit.
-- TS mirror: FREE_FIRST_WEEK_CENTS in src/lib/usage/prices.ts (a test checks they match).
-- Deliberately unchanged: billing_apply_subscription and the other paths that put an ended or
-- cancelled paid plan back on 'free' still give the normal free week. Someone who paid and then
-- left is not a brand-new free user, so the first-week amount is only for the first sign-up.
-- Undo: re-run ensure_usage_allowance from 20261020_01_free_plan_gate_after_signup_policy.sql and
-- usage_lock_and_roll from 20261014_02_staff_unlimited_switch.sql, then
--   UPDATE usage_allowances SET weekly_limit_cents = 100 WHERE plan = 'free' AND weekly_limit_cents = 300;
BEGIN;

CREATE OR REPLACE FUNCTION public.usage_free_limit_cents(p_anchor_at timestamptz, p_period_start timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN p_period_start = p_anchor_at AND now() < p_anchor_at + interval '604800 seconds' THEN 300
    ELSE public.usage_plan_limit_cents('free')
  END
$$;
REVOKE ALL ON FUNCTION public.usage_free_limit_cents(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_free_limit_cents(timestamptz, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.ensure_usage_allowance(p_publisher_id uuid)
RETURNS public.usage_allowances
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_confirmed boolean;
  v_row public.usage_allowances%ROWTYPE;
BEGIN
  IF p_publisher_id IS NULL THEN RAISE EXCEPTION 'Publisher is required'; END IF;
  INSERT INTO public.credits (publisher_id, balance) VALUES (p_publisher_id, 0)
    ON CONFLICT (publisher_id) DO NOTHING;
  -- Preserve the existing global lock order: credits, then allowance.
  PERFORM 1 FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  -- ENG-1362: a confirmed email alone is not enough. Keep this call (critical-invariants.md).
  v_confirmed := public.is_free_plan_eligible(p_publisher_id);
  -- A brand-new row starts its first window now, so a free one gets the first-week amount.
  INSERT INTO public.usage_allowances (publisher_id, plan, weekly_limit_cents)
    VALUES (p_publisher_id, CASE WHEN v_confirmed THEN 'free' ELSE 'none' END,
      CASE WHEN v_confirmed THEN public.usage_free_limit_cents(now(), now()) ELSE 0 END)
    ON CONFLICT (publisher_id) DO NOTHING;

  IF v_confirmed THEN
    UPDATE public.usage_allowances AS a
      SET plan = 'free', weekly_limit_cents = public.usage_free_limit_cents(a.anchor_at, a.period_start), updated_at = now()
      WHERE a.publisher_id = p_publisher_id AND a.plan = 'none'
        AND NOT EXISTS (SELECT 1 FROM public.billing_subscriptions AS b
          WHERE b.publisher_id = p_publisher_id AND b.plan_state = 'paused');
  ELSE
    UPDATE public.usage_allowances AS a
      SET plan = 'none', weekly_limit_cents = 0, updated_at = now()
      WHERE a.publisher_id = p_publisher_id AND a.plan = 'free';
  END IF;
  SELECT * INTO v_row FROM public.usage_allowances WHERE publisher_id = p_publisher_id;
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_usage_allowance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_usage_allowance(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.usage_lock_and_roll(p_publisher_id uuid)
 RETURNS TABLE(balance integer, weekly_left integer, staff boolean, period_start timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_balance integer;
  v_allowance public.usage_allowances%ROWTYPE;
  v_start timestamptz;
BEGIN
  PERFORM public.ensure_usage_allowance(p_publisher_id);
  SELECT c.balance INTO v_balance FROM public.credits AS c
   WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  SELECT * INTO v_allowance FROM public.usage_allowances AS a
   WHERE a.publisher_id = p_publisher_id FOR UPDATE;
  IF now() >= v_allowance.period_start + interval '604800 seconds' THEN
    v_start := public.usage_window_start(v_allowance.anchor_at, now());
    -- ENG-2254: a free account's first-week amount ends with its first week.
    IF v_allowance.plan = 'free' THEN
      v_allowance.weekly_limit_cents := public.usage_plan_limit_cents('free');
    END IF;
    UPDATE public.usage_allowances AS a
       SET period_start = v_start, used_cents = 0,
           weekly_limit_cents = v_allowance.weekly_limit_cents, updated_at = now()
     WHERE a.publisher_id = p_publisher_id;
    v_allowance.used_cents := 0;
    v_allowance.period_start := v_start;
  END IF;
  balance := COALESCE(v_balance, 0);
  weekly_left := greatest(0, v_allowance.weekly_limit_cents - v_allowance.used_cents);
  -- `staff` = never blocked or charged (publishers.unlimited_usage), not admin access.
  staff := public.has_unlimited_usage(p_publisher_id);
  period_start := v_allowance.period_start;
  RETURN NEXT;
END;
$function$;

COMMIT;
