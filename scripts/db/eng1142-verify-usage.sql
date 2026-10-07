-- ENG-1142 (a) — verify weekly usage on a database that has 20261007_02/_03 applied.
-- STAGING (or a local replay) ONLY. Creates three throwaway publishers named
-- eng1142-*-test@a47media.test and leaves them in place. Safe to re-run (it resets them).
--
--   psql "$SUPABASE_STAGING_DB_URL" -f scripts/db/eng1142-verify-usage.sql
--
-- Every check prints PASS or raises; ON_ERROR_STOP stops at the first failure.
\set ON_ERROR_STOP on

DO $$
DECLARE
  v_free constant uuid := '11420000-0000-4000-8000-000000000001';
  v_unv constant uuid := '11420000-0000-4000-8000-000000000002';
  v_staff constant uuid := '11420000-0000-4000-8000-000000000003';
  v_dedupe constant uuid := '11420000-0000-4000-8000-0000000000d1';
  v_hold constant uuid := '11420000-0000-4000-8000-0000000000d2';
  v_media constant uuid := '11420000-0000-4000-8000-0000000000e1';
  v_got integer;
  v_used integer;
  v_extra integer;
  v_text text;
BEGIN
  INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, created_at, updated_at)
  VALUES (v_free, 'eng1142-free-test@a47media.test', 'authenticated', 'authenticated', now(), now(), now()),
         (v_unv, 'eng1142-unverified-test@a47media.test', 'authenticated', 'authenticated', NULL, now(), now()),
         (v_staff, 'eng1142-staff-test@a47media.test', 'authenticated', 'authenticated', now(), now(), now())
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.publishers (id, name, is_staff) VALUES
    (v_free, 'ENG-1142 free test', false), (v_unv, 'ENG-1142 unverified test', false), (v_staff, 'ENG-1142 staff test', true)
  ON CONFLICT (id) DO NOTHING;
  DELETE FROM public.usage_allowances WHERE publisher_id IN (v_free, v_unv, v_staff);
  DELETE FROM public.usage_charges WHERE publisher_id IN (v_free, v_unv, v_staff);
  DELETE FROM public.credit_transactions WHERE publisher_id IN (v_free, v_unv, v_staff);
  DELETE FROM public.media_generation_requests WHERE id = v_media;
  INSERT INTO public.credits (publisher_id, balance) VALUES (v_free, 50), (v_unv, 0), (v_staff, 0)
  ON CONFLICT (publisher_id) DO UPDATE SET balance = EXCLUDED.balance;

  -- 1. Allowance rows: confirmed → free 100, unconfirmed → none 0.
  IF (public.ensure_usage_allowance(v_free)).weekly_limit_cents <> 100 THEN RAISE EXCEPTION 'FAIL 1a free plan'; END IF;
  IF (public.ensure_usage_allowance(v_unv)).plan <> 'none' THEN RAISE EXCEPTION 'FAIL 1b unverified plan'; END IF;
  RAISE NOTICE 'PASS 1 allowance rows';

  -- 2. Deduct from the week, then dedupe -1, then week + extra.
  v_got := public.deduct_credits(v_free, 60, 'ENG-1142 verify deduct', NULL, v_dedupe);
  IF v_got <> 90 THEN RAISE EXCEPTION 'FAIL 2a expected 90 got %', v_got; END IF;
  v_got := public.deduct_credits(v_free, 60, 'ENG-1142 verify deduct', NULL, v_dedupe);
  IF v_got <> -1 THEN RAISE EXCEPTION 'FAIL 2b dedupe expected -1 got %', v_got; END IF;
  INSERT INTO public.media_generation_requests (id, publisher_id, kind, prompt, settings)
  VALUES (v_media, v_free, 'video', 'ENG-1142 verify', '{}');
  v_got := public.deduct_credits(v_free, 60, 'ENG-1142 verify video', NULL, NULL, v_media);
  SELECT used_cents INTO v_used FROM public.usage_allowances WHERE publisher_id = v_free;
  SELECT balance INTO v_extra FROM public.credits WHERE publisher_id = v_free;
  IF v_got <> 30 OR v_used <> 100 OR v_extra <> 30 THEN RAISE EXCEPTION 'FAIL 2c got % used % extra %', v_got, v_used, v_extra; END IF;
  RAISE NOTICE 'PASS 2 deduct (week first, then extra) + dedupe';

  -- 3. Insufficient: deduct raises, usage_take returns -2, nothing changes.
  BEGIN
    PERFORM public.deduct_credits(v_free, 31, 'ENG-1142 verify too much');
    RAISE EXCEPTION 'FAIL 3a deduct went through';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_text = MESSAGE_TEXT;
    IF v_text NOT LIKE '%Insufficient credits%' THEN RAISE; END IF;
  END;
  IF public.usage_take(v_free, 31) <> -2 OR public.usage_remaining(v_free) <> 30 THEN RAISE EXCEPTION 'FAIL 3b'; END IF;
  RAISE NOTICE 'PASS 3 insufficient';

  -- 4. Refund goes back to the bucket it came from: the video charge was 40 week + 20 extra.
  --    A 30-cent refund is 20 to extra, then 10 to the week.
  v_got := public.refund_credits(v_free, 30, 'ENG-1142 verify refund', NULL, NULL, v_media);
  SELECT used_cents INTO v_used FROM public.usage_allowances WHERE publisher_id = v_free;
  SELECT balance INTO v_extra FROM public.credits WHERE publisher_id = v_free;
  IF v_got <> 60 OR v_used <> 90 OR v_extra <> 50 THEN RAISE EXCEPTION 'FAIL 4a got % used % extra %', v_got, v_used, v_extra; END IF;
  -- Never more than the charge recorded: 30 left of it, a 100-cent refund returns 30.
  v_got := public.refund_credits(v_free, 100, 'ENG-1142 verify over-refund', NULL, NULL, v_media);
  SELECT used_cents INTO v_used FROM public.usage_allowances WHERE publisher_id = v_free;
  IF v_got <> 90 OR v_used <> 60 THEN RAISE EXCEPTION 'FAIL 4b got % used %', v_got, v_used; END IF;
  RAISE NOTICE 'PASS 4 refund to the bucket it came from, never above the charge';

  -- 5. Exact-cost settle is tied to its hold: once, never above the hold, never without one.
  v_got := public.deduct_credits(v_free, 20, 'ENG-1142 verify hold', NULL, v_hold);
  IF public.refund_usage_difference(v_free, v_hold::text, 5, 'ENG-1142 verify settle') <> 75 THEN RAISE EXCEPTION 'FAIL 5a'; END IF;
  IF public.refund_usage_difference(v_free, v_hold::text, 5, 'ENG-1142 verify settle') <> -1 THEN RAISE EXCEPTION 'FAIL 5b double refund'; END IF;
  BEGIN
    PERFORM public.refund_usage_difference(v_free, 'eng1142-other-key', 16, 'ENG-1142 verify over', NULL, 'dd:' || v_hold::text);
    RAISE EXCEPTION 'FAIL 5c settle above the hold went through';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_text = MESSAGE_TEXT;
    IF v_text NOT LIKE '%exceeds the unreturned hold%' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.refund_usage_difference(v_free, 'eng1142-verify-no-hold', 5, 'ENG-1142 verify free money');
    RAISE EXCEPTION 'FAIL 5d settle without a hold went through';
  EXCEPTION WHEN raise_exception THEN
    GET STACKED DIAGNOSTICS v_text = MESSAGE_TEXT;
    IF v_text NOT LIKE '%No recorded hold%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS 5 settle once, never above the hold, never without one';

  -- 6. Weekly roll: window 8 days old → used resets, start advances by whole weeks. A weekly part
  --    refunded after its week ended expires; it never turns into extra usage.
  v_got := public.deduct_credits(v_free, 25, 'ENG-1142 verify before reset', NULL, '11420000-0000-4000-8000-0000000000d3');
  UPDATE public.usage_allowances SET anchor_at = now() - interval '8 days', period_start = now() - interval '8 days', used_cents = 95
   WHERE publisher_id = v_free;
  UPDATE public.usage_charges SET period_start = now() - interval '8 days'
   WHERE publisher_id = v_free AND ref = 'dd:11420000-0000-4000-8000-0000000000d3';
  SELECT balance INTO v_extra FROM public.credits WHERE publisher_id = v_free;
  IF public.usage_take(v_free, 1) <> 100 + v_extra - 1 THEN RAISE EXCEPTION 'FAIL 6a'; END IF;
  SELECT used_cents INTO v_used FROM public.usage_allowances WHERE publisher_id = v_free
     AND period_start BETWEEN now() - interval '1 day 1 minute' AND now() - interval '1 day' + interval '1 minute';
  IF v_used IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'FAIL 6b used %', v_used; END IF;
  PERFORM public.refund_credits(v_free, 25, 'ENG-1142 verify refund after reset', NULL, NULL, NULL,
    'dd:11420000-0000-4000-8000-0000000000d3');
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_free) <> v_extra
     OR (SELECT used_cents FROM public.usage_allowances WHERE publisher_id = v_free) <> 1
     OR (SELECT expired_weekly FROM public.usage_charges WHERE publisher_id = v_free AND ref = 'dd:11420000-0000-4000-8000-0000000000d3') <> 25 THEN
    RAISE EXCEPTION 'FAIL 6c last week''s allowance became usage';
  END IF;
  RAISE NOTICE 'PASS 6 weekly roll; a refund after the reset does not mint extra usage';

  -- 7. Staff: never blocked or decremented, still on the ledger, nothing recorded as a charge.
  PERFORM public.deduct_credits(v_staff, 100000, 'ENG-1142 verify staff');
  SELECT balance INTO v_extra FROM public.credits WHERE publisher_id = v_staff;
  SELECT used_cents INTO v_used FROM public.usage_allowances WHERE publisher_id = v_staff;
  IF v_extra <> 0 OR v_used <> 0 OR NOT EXISTS (
    SELECT 1 FROM public.credit_transactions WHERE publisher_id = v_staff AND amount = -100000
  ) OR EXISTS (SELECT 1 FROM public.usage_charges WHERE publisher_id = v_staff) THEN RAISE EXCEPTION 'FAIL 7 staff'; END IF;
  RAISE NOTICE 'PASS 7 staff unlimited, charge recorded';

  -- 8. Unverified gets nothing; a pack top-up is extra usage and idempotent.
  IF public.usage_take(v_unv, 1) <> -2 THEN RAISE EXCEPTION 'FAIL 8a'; END IF;
  IF public.add_credits(v_unv, 300, 'ENG-1142 verify pack', 'pi_eng1142_verify') <> 300 THEN RAISE EXCEPTION 'FAIL 8b'; END IF;
  IF public.add_credits(v_unv, 300, 'ENG-1142 verify pack', 'pi_eng1142_verify') <> -1 THEN RAISE EXCEPTION 'FAIL 8c'; END IF;
  RAISE NOTICE 'PASS 8 unverified + pack';

  -- 9. Service role only; the conversion ran exactly once (marker) and the switch is pinned.
  IF has_function_privilege('authenticated', 'public.usage_take(uuid,integer,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.usage_give_back(uuid,integer,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.usage_convert_old_credits()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL 9a grants';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usage_conversions WHERE id = 'eng-1142-credits-x15') THEN RAISE EXCEPTION 'FAIL 9b no conversion marker'; END IF;
  IF public.usage_convert_old_credits() <> 'already converted' THEN RAISE EXCEPTION 'FAIL 9c conversion re-ran'; END IF;
  RAISE NOTICE 'PASS 9 grants + conversion marker';

  -- 10. Layer split hold covers five large layers; a settle never goes above the hold.
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'image_layer_billing_reserved_credits_check') NOT LIKE '%55%' THEN
    RAISE EXCEPTION 'FAIL 10 layer hold';
  END IF;
  RAISE NOTICE 'PASS 10 layer hold is 55 cents';
END
$$;
