-- Nobody has unlimited usage any more (Andre, 24 Oct 2026, ENG-1636).
--
-- 20261014_02 turned unlimited off for every staff account except five (andreteow01@gmail.com,
-- ken@, uzair@, haris@, fish@a47.ae). This turns it off for those five too, the same way: the old
-- credit balance — never converted, ENG-1142 skipped staff — becomes extra usage at ×15 less $1,000,
-- but never below $100 (10,000 cents). Andre's floor: the plain rule would leave some with almost
-- nothing. The plan is the one any account gets (Free once the email is confirmed); an existing
-- plan row (a paid subscription) is left alone. Admin access (is_staff) is unchanged.
--
-- The `unlimited_usage` switch stays: it can be turned on again for one person by service_role.
-- No code change goes with this file, so it is safe to apply at merge on staging and production.
--
-- Holds started while unlimited were never recorded (usage_take took nothing). If one settles
-- after this runs, the refund is refused ("No recorded hold") or a release adds a few cents back.
-- Apply when the Verify query "holds in flight" returns nothing.

BEGIN;

-- A function (service-role only, not SECURITY DEFINER) so the real-Postgres tests can exercise it.
CREATE OR REPLACE FUNCTION public.usage_end_unlimited_for_everyone()
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_id constant text := 'unlimited-off-everyone-x15-less-1000-min-100';
  v_rate constant integer := 15;
  v_less constant integer := 100000;
  v_floor constant integer := 10000;
  v_publishers integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.usage_conversions WHERE id = v_id) THEN
    RETURN 'already converted';
  END IF;

  CREATE TEMP TABLE usage_unlimited_targets ON COMMIT DROP AS
    SELECT p.id FROM public.publishers AS p WHERE p.unlimited_usage IS TRUE;

  INSERT INTO public.usage_conversions (id, note)
  VALUES (v_id, CASE WHEN EXISTS (SELECT 1 FROM usage_unlimited_targets)
    THEN 'unlimited usage ended for everyone: old credits ×15 less $1,000, at least $100 → extra usage (24 Oct 2026)'
    ELSE 'nothing to convert (nobody had unlimited usage)' END);
  IF NOT EXISTS (SELECT 1 FROM usage_unlimited_targets) THEN RETURN 'nothing to convert'; END IF;

  UPDATE public.publishers AS p
     SET unlimited_usage = false
    FROM usage_unlimited_targets AS t
   WHERE p.id = t.id;

  -- Credits and allowance rows (Free once the email is confirmed) for anyone who never had one.
  PERFORM public.ensure_usage_allowance(t.id) FROM usage_unlimited_targets AS t;

  WITH targets AS (
    SELECT c.publisher_id, c.balance AS old_balance
      FROM public.credits AS c
      JOIN usage_unlimited_targets AS t ON t.id = c.publisher_id
     FOR UPDATE OF c
  ), updated AS (
    UPDATE public.credits AS c
       SET balance = least(10000000, greatest(v_floor, greatest(0, t.old_balance) * v_rate - v_less)),
           updated_at = now()
      FROM targets AS t
     WHERE c.publisher_id = t.publisher_id
    RETURNING c.publisher_id, t.old_balance, c.balance AS new_balance
  ), audit AS (
    INSERT INTO public.credit_transactions (publisher_id, type, amount, description, dedupe_id, balance_after)
    SELECT u.publisher_id, 'bonus', u.new_balance - u.old_balance,
           'Unlimited usage ended: ' || u.old_balance || ' old credits became $'
             || to_char(u.new_balance / 100.0, 'FM9999990.00') || ' of extra usage (×15, less $1,000, at least $100)',
           md5(v_id || ':' || u.publisher_id::text)::uuid, u.new_balance
      FROM updated AS u
    RETURNING 1
  )
  SELECT count(*) INTO v_publishers FROM audit;

  RETURN 'converted ' || v_publishers || ' balances';
END;
$function$;

REVOKE ALL ON FUNCTION public.usage_end_unlimited_for_everyone() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_end_unlimited_for_everyone() TO service_role;

SELECT public.usage_end_unlimited_for_everyone();

COMMIT;

-- Verify (both databases):
--   Before applying — holds in flight for people about to lose unlimited (expect none):
--     SELECT 'layer' AS kind, b.publisher_id FROM image_layer_billing b JOIN publishers p ON p.id = b.publisher_id
--      WHERE p.unlimited_usage AND b.status IN ('reserved', 'reconciliation_required')
--     UNION ALL
--     SELECT 'edit', b.publisher_id FROM seedream_image_edit_billing b JOIN publishers p ON p.id = b.publisher_id
--      WHERE p.unlimited_usage AND b.status IN ('reserved', 'reconciliation_required')
--     UNION ALL
--     SELECT 'video', v.publisher_id FROM ai_video_generations v JOIN publishers p ON p.id = v.publisher_id
--      WHERE p.unlimited_usage AND v.status IN ('pending', 'processing') AND v.credits_refunded = false
--     UNION ALL
--     SELECT 'upscale', u.publisher_id FROM video_upscales u JOIN publishers p ON p.id = u.publisher_id
--      WHERE p.unlimited_usage AND u.status IN ('charging', 'submitting', 'processing', 'checking', 'finishing')
--        AND u.credits_refunded = false;
--   After:
--     SELECT count(*) FROM publishers WHERE unlimited_usage;  -- expect 0
--     SELECT u.email, c.balance, a.plan
--       FROM publishers p JOIN auth.users u ON u.id = p.id
--       LEFT JOIN credits c ON c.publisher_id = p.id LEFT JOIN usage_allowances a ON a.publisher_id = p.id
--      WHERE lower(u.email) IN ('andreteow01@gmail.com', 'ken@a47.ae', 'uzair@a47.ae', 'haris@a47.ae', 'fish@a47.ae');
--     SELECT * FROM usage_conversions WHERE id = 'unlimited-off-everyone-x15-less-1000-min-100';
