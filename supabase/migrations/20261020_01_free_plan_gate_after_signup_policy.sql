-- ENG-1452. PRODUCTION BILLING MIGRATION: Andre's explicit written approval
-- is required before applying this, even if staging has passed.
-- 20261019122543 (ENG-1448) rewrote ensure_usage_allowance from a copy that predates
-- the ENG-1362 gate, so any confirmed email got the free plan again. This keeps that
-- function exactly and only asks is_free_plan_eligible (confirmed email AND Google,
-- an allowlisted domain or created before 10 Oct, AND first account per inbox) instead
-- of a confirmed email alone. Undo: re-run 20261019122543_require_verified_free_usage.sql.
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
  -- ENG-1362: a confirmed email alone is not enough. Keep this call (critical-invariants.md).
  v_confirmed := public.is_free_plan_eligible(p_publisher_id);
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
