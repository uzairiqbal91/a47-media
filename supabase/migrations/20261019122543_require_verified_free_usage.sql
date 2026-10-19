-- ENG-1448. PRODUCTION BILLING MIGRATION: Andre's explicit written approval
-- is required before applying this, even if staging has passed.
-- Recheck persisted verification on every allowance read/charge. Keep paid plans,
-- purchased balances, counters, weekly anchors and all refund/idempotency paths.
BEGIN;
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
  SELECT u.email_confirmed_at IS NOT NULL INTO v_confirmed FROM auth.users AS u WHERE u.id = p_publisher_id;
  v_confirmed := COALESCE(v_confirmed, false);
  INSERT INTO public.usage_allowances (publisher_id, plan, weekly_limit_cents)
    VALUES (p_publisher_id, CASE WHEN v_confirmed THEN 'free' ELSE 'none' END,
      CASE WHEN v_confirmed THEN public.usage_plan_limit_cents('free') ELSE 0 END)
    ON CONFLICT (publisher_id) DO NOTHING;

  IF v_confirmed THEN
    UPDATE public.usage_allowances AS a
      SET plan = 'free', weekly_limit_cents = public.usage_plan_limit_cents('free'), updated_at = now()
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
COMMIT;
