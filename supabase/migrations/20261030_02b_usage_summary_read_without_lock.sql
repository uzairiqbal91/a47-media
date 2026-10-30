-- ENG-1781 #5. PRODUCTION BILLING MIGRATION: Andre's explicit written approval
-- is required before applying this, even if staging has passed.
--
-- usage_summary (dashboard, workspace and Mission Control layouts, /api/credits, the realtime
-- refetch) went through usage_lock_and_roll -> ensure_usage_allowance every time: credits
-- FOR UPDATE plus the free-plan check, so every page load queued behind, and in front of, the
-- user's own charges (deduct_credits needs the same row lock).
--
-- Now it first reads credits and usage_allowances in ONE plain SELECT (one snapshot, no lock,
-- no writes). It answers from that read when nothing needs to change:
--   - both rows exist, and
--   - the plan is not 'none', and
--   - the week has not ended (the locked path would roll it).
-- Otherwise it takes the old locked path, unchanged. 'none' always takes it, because
-- ensure_usage_allowance is what lifts 'none' to 'free' once the email is confirmed; skipping it
-- would leave a new account on 'none' and every generator would refuse it.
--
-- The one thing the fast path no longer does on a read: take a stale 'free' plan away from an
-- account the free-plan gate now rejects. The next charge still does it first, under the lock
-- (usage_lock_and_roll -> ensure_usage_allowance), so no usage can be spent on it.
-- free_usage_block is only ever set for plan 'none', so it is NULL on the fast path, as before.
--
-- deduct_credits, usage_take, the refund functions and ensure_usage_allowance are unchanged.
-- Same return type, so CREATE OR REPLACE; grants stay service role only.
-- Undo: re-run usage_summary from 20261027_03_usage_summary_free_usage_block.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.usage_summary(p_publisher_id uuid)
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
  -- ENG-1781: read without locking; fall through to the locked path only when it must write.
  SELECT a.plan, a.weekly_limit_cents, a.used_cents, a.period_start, greatest(0, c.balance)
    INTO plan, weekly_limit_cents, used_cents, period_start, extra_cents
    FROM public.credits AS c
    JOIN public.usage_allowances AS a ON a.publisher_id = c.publisher_id
   WHERE c.publisher_id = p_publisher_id;
  IF FOUND AND plan <> 'none' AND now() < period_start + interval '604800 seconds' THEN
    resets_at := period_start + interval '604800 seconds';
    is_staff := public.has_unlimited_usage(p_publisher_id);
    free_usage_block := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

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
