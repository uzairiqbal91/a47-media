-- Staff unlimited usage, part 2 of 2: the switch (Andre, 14 Oct 2026).
--
-- APPLY TO PROD ONLY AT THE PROMOTION, AFTER the code that reads `publishers.unlimited_usage`
-- (workspace billing) is live. Applied to staging first. Before it, A47-paid Mission Control work
-- is written against the staff member who ran it — harmless only while every staff member is
-- unlimited. Run it with the switch:
--
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -c "SET a47.staff_unlimited_switch = 'on'" -f <this file>
--
-- 1. Five accounts keep unlimited usage: andreteow01@gmail.com, ken@, uzair@, haris@, fish@a47.ae.
--    Every other staff account turns it off. Admin access (is_staff) is unchanged for everyone.
-- 2. The usage functions read has_unlimited_usage() instead of is_staff(): usage_lock_and_roll
--    (so usage_take, usage_give_back and usage_summary), refund_usage_difference,
--    auto_reload_maybe_enqueue and claim_usage_limit_emails. Bodies are otherwise the live ones.
--    usage_summary keeps its `is_staff` column name (the deployed code reads it); it now means
--    unlimited usage. usage_lock_and_roll keeps its `staff` column name for the same reason.
-- 3. A staff account that loses unlimited moves to the plan any account gets (Free once the email
--    is confirmed), and its old credit balance — never converted by ENG-1142, which skipped staff —
--    becomes extra usage: ×15 (the ENG-1142 rate) less $1,000 (100,000 cents), never below 0.
--    Once (marker in usage_conversions), with one audit row each.
--
-- Holds a staff member started while unlimited were never recorded (usage_take took nothing). If
-- one settles after this runs, the refund is refused ("No recorded hold") or a release adds a few
-- cents back. Apply when the Verify query "holds in flight" returns nothing.

BEGIN;

-- ── 1. Who keeps unlimited ───────────────────────────────────────────────────────────────
UPDATE public.publishers AS p
   SET unlimited_usage = (lower(u.email) IN (
         'andreteow01@gmail.com', 'ken@a47.ae', 'uzair@a47.ae', 'haris@a47.ae', 'fish@a47.ae'
       ))
  FROM auth.users AS u
 WHERE u.id = p.id
   AND p.is_staff IS TRUE;

-- ── 2. The usage functions read unlimited usage ─────────────────────────────────────────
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
    UPDATE public.usage_allowances AS a
       SET period_start = v_start, used_cents = 0, updated_at = now()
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

CREATE OR REPLACE FUNCTION public.refund_usage_difference(p_publisher_id uuid, p_dedupe_id text, p_amount integer, p_description text DEFAULT 'Unused usage returned'::text, p_media_request_id uuid DEFAULT NULL::uuid, p_usage_ref text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_dedupe uuid;
  v_ref text;
  v_remainder integer;
  v_total integer;
BEGIN
  IF p_publisher_id IS NULL THEN RAISE EXCEPTION 'Publisher is required'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_dedupe_id IS NULL OR btrim(p_dedupe_id) = '' THEN RAISE EXCEPTION 'Dedupe id is required'; END IF;
  v_dedupe := md5('usage-difference:' || p_dedupe_id)::uuid;
  v_ref := COALESCE(p_usage_ref, 'mr:' || p_media_request_id::text, 'dd:' || p_dedupe_id);

  PERFORM public.ensure_usage_allowance(p_publisher_id);
  IF EXISTS (
    SELECT 1 FROM public.credit_transactions AS t
     WHERE t.publisher_id = p_publisher_id AND t.type = 'refund' AND t.dedupe_id = v_dedupe
  ) THEN RETURN -1; END IF;

  IF NOT public.has_unlimited_usage(p_publisher_id) THEN
    SELECT sum(u.weekly_cents + u.extra_cents - u.returned_weekly - u.expired_weekly - u.returned_extra)::integer
      INTO v_remainder
      FROM public.usage_charges AS u
     WHERE u.publisher_id = p_publisher_id AND u.ref = v_ref;
    IF v_remainder IS NULL THEN
      RAISE EXCEPTION 'No recorded hold for %', v_ref;
    END IF;
    IF p_amount > v_remainder THEN
      RAISE EXCEPTION 'Refund of % cents exceeds the unreturned hold (% cents) for %', p_amount, v_remainder, v_ref;
    END IF;
  END IF;

  BEGIN
    v_total := public.usage_give_back(p_publisher_id, p_amount, v_ref);
    INSERT INTO public.credit_transactions (
      publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
    ) VALUES (
      p_publisher_id, 'refund', p_amount, left(COALESCE(p_description, 'Unused usage returned'), 500),
      NULL, v_dedupe, p_media_request_id, v_total
    );
  EXCEPTION WHEN unique_violation THEN
    RETURN -1;
  END;
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_reload_maybe_enqueue(p_publisher_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_billing public.billing_subscriptions%ROWTYPE;
  v_allowance public.usage_allowances%ROWTYPE;
  v_balance integer;
  v_month integer;
  v_weekly_left integer;
  v_id uuid;
  c_amount constant integer := 2000;
  c_threshold constant integer := 200;
BEGIN
  SELECT * INTO v_billing FROM public.billing_subscriptions AS b WHERE b.publisher_id = p_publisher_id;
  IF NOT FOUND OR NOT v_billing.auto_reload_enabled OR v_billing.plan_state <> 'active' THEN RETURN NULL; END IF;
  IF public.has_unlimited_usage(p_publisher_id) THEN RETURN NULL; END IF;

  SELECT * INTO v_allowance FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id;
  IF NOT FOUND OR v_allowance.plan NOT IN ('creator', 'editor', 'producer', 'publisher') THEN RETURN NULL; END IF;
  IF now() >= v_allowance.period_start + interval '7 days' THEN
    v_weekly_left := v_allowance.weekly_limit_cents; -- a new week started (not rolled yet)
  ELSE
    v_weekly_left := greatest(0, v_allowance.weekly_limit_cents - v_allowance.used_cents);
  END IF;
  IF v_weekly_left > 0 THEN RETURN NULL; END IF;

  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
  IF COALESCE(v_balance, 0) >= c_threshold THEN RETURN NULL; END IF;

  SELECT COALESCE(sum(t.amount_cents), 0) INTO v_month FROM public.auto_reload_attempts AS t
   WHERE t.publisher_id = p_publisher_id AND t.status IN ('pending', 'submitted', 'succeeded')
     AND t.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  IF v_month + c_amount > v_billing.auto_reload_monthly_cap_cents THEN RETURN NULL; END IF;

  INSERT INTO public.auto_reload_attempts (publisher_id, amount_cents)
  VALUES (p_publisher_id, c_amount)
  ON CONFLICT (publisher_id) WHERE status IN ('pending', 'submitted') DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_usage_limit_emails(p_publisher_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_min_age interval DEFAULT '00:10:00'::interval)
 RETURNS TABLE(publisher_id uuid, period_start timestamp with time zone, resets_at timestamp with time zone, extra_cents integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT a.publisher_id
      FROM public.usage_allowances AS a
     WHERE (p_publisher_id IS NULL OR a.publisher_id = p_publisher_id)
       AND a.weekly_limit_cents > 0
       AND a.used_cents >= a.weekly_limit_cents
       AND a.limit_reached_at IS NOT NULL
       AND a.limit_reached_at <= now() - greatest(COALESCE(p_min_age, interval '10 minutes'), interval '0')
       AND now() < a.period_start + interval '7 days'
       AND a.limit_email_sent_for_period IS DISTINCT FROM a.period_start
       AND NOT public.has_unlimited_usage(a.publisher_id)
     ORDER BY a.limit_reached_at
     LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.usage_allowances AS a
       SET limit_email_sent_for_period = a.period_start
      FROM due
     WHERE a.publisher_id = due.publisher_id
       -- Re-checked under the row lock: still used up.
       AND a.used_cents >= a.weekly_limit_cents
    RETURNING a.publisher_id, a.period_start
  )
  SELECT c.publisher_id,
         c.period_start,
         c.period_start + interval '7 days',
         greatest(0, COALESCE(cr.balance, 0))
    FROM claimed AS c
    LEFT JOIN public.credits AS cr ON cr.publisher_id = c.publisher_id;
END;
$function$;

-- ── 3. The old balance of staff without unlimited usage → extra usage ───────────────────
-- A function (service-role only, not SECURITY DEFINER) so the real-Postgres tests can exercise it.
CREATE OR REPLACE FUNCTION public.usage_convert_staff_without_unlimited()
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_id constant text := 'staff-unlimited-off-x15-less-1000';
  v_rate constant integer := 15;
  v_less constant integer := 100000;
  v_has_data boolean;
  v_publishers integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.usage_conversions WHERE id = v_id) THEN
    RETURN 'already converted';
  END IF;

  v_has_data := EXISTS (SELECT 1 FROM public.publishers WHERE is_staff IS TRUE AND NOT unlimited_usage);
  IF v_has_data AND COALESCE(current_setting('a47.staff_unlimited_switch', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Staff unlimited switch: apply at the promotion, after the code that reads publishers.unlimited_usage is live. Run it with: SET a47.staff_unlimited_switch = ''on'';';
  END IF;

  INSERT INTO public.usage_conversions (id, note)
  VALUES (v_id, CASE WHEN v_has_data
    THEN 'staff without unlimited usage: old credits ×15 less $1,000 → extra usage (14 Oct 2026)'
    ELSE 'nothing to convert (no staff without unlimited usage)' END);
  IF NOT v_has_data THEN RETURN 'nothing to convert'; END IF;

  -- Credits and allowance rows (Free once the email is confirmed) for anyone who never had one.
  PERFORM public.ensure_usage_allowance(p.id)
     FROM public.publishers AS p
    WHERE p.is_staff IS TRUE AND NOT p.unlimited_usage;

  WITH targets AS (
    SELECT c.publisher_id, c.balance AS old_balance
      FROM public.credits AS c
      JOIN public.publishers AS p ON p.id = c.publisher_id
     WHERE p.is_staff IS TRUE AND NOT p.unlimited_usage
     FOR UPDATE OF c
  ), updated AS (
    UPDATE public.credits AS c
       SET balance = least(10000000, greatest(0, greatest(0, t.old_balance) * v_rate - v_less)), updated_at = now()
      FROM targets AS t
     WHERE c.publisher_id = t.publisher_id
    RETURNING c.publisher_id, t.old_balance, c.balance AS new_balance
  ), audit AS (
    INSERT INTO public.credit_transactions (publisher_id, type, amount, description, dedupe_id, balance_after)
    SELECT u.publisher_id, 'bonus', u.new_balance - u.old_balance,
           'Unlimited usage ended: ' || u.old_balance || ' old credits became $'
             || to_char(u.new_balance / 100.0, 'FM9999990.00') || ' of extra usage (×15, less $1,000)',
           md5(v_id || ':' || u.publisher_id::text)::uuid, u.new_balance
      FROM updated AS u
    RETURNING 1
  )
  SELECT count(*) INTO v_publishers FROM audit;

  RETURN 'converted ' || v_publishers || ' staff balances';
END;
$function$;

REVOKE ALL ON FUNCTION public.usage_convert_staff_without_unlimited() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_convert_staff_without_unlimited() TO service_role;

SELECT public.usage_convert_staff_without_unlimited();

COMMIT;

-- Verify (both databases):
--   Before applying — holds in flight for staff about to lose unlimited (expect none):
--     SELECT 'layer' AS kind, b.publisher_id FROM image_layer_billing b JOIN publishers p ON p.id = b.publisher_id
--      WHERE p.is_staff AND b.status IN ('reserved', 'reconciliation_required')
--     UNION ALL
--     SELECT 'edit', b.publisher_id FROM seedream_image_edit_billing b JOIN publishers p ON p.id = b.publisher_id
--      WHERE p.is_staff AND b.status IN ('reserved', 'reconciliation_required')
--     UNION ALL
--     SELECT 'video', v.publisher_id FROM ai_video_generations v JOIN publishers p ON p.id = v.publisher_id
--      WHERE p.is_staff AND v.status IN ('pending', 'processing') AND v.credits_refunded = false;
--   …and, where public.video_upscales exists (ENG-1250), upscales in flight (expect none):
--     SELECT 'upscale', u.publisher_id FROM video_upscales u JOIN publishers p ON p.id = u.publisher_id
--      WHERE p.is_staff AND u.status IN ('charging', 'submitting', 'processing', 'checking', 'finishing')
--        AND u.credits_refunded = false;
--   After:
--     SELECT u.email, p.unlimited_usage, c.balance, a.plan
--       FROM publishers p JOIN auth.users u ON u.id = p.id
--       LEFT JOIN credits c ON c.publisher_id = p.id LEFT JOIN usage_allowances a ON a.publisher_id = p.id
--      WHERE p.is_staff ORDER BY p.unlimited_usage DESC, u.email;
--     -- prod: 5 unlimited (balances untouched); 10 not, balance = old ×15 − 100000, plan free
--     SELECT * FROM usage_conversions WHERE id = 'staff-unlimited-off-x15-less-1000';
--     SELECT (usage_summary(id)).is_staff FROM publishers WHERE id = '<one of the 10>';  -- expect false
