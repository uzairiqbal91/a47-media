-- ENG-1143 — verify plans, extra-usage lots and auto-reload SQL on a database that has
-- 20261007_04_stripe_plans_extra_usage.sql applied. STAGING (or a local replay) ONLY.
-- Runs inside one transaction and ROLLS BACK: it leaves nothing behind.
--
--   psql "$SUPABASE_STAGING_DB_URL" -f scripts/db/eng1143-verify-billing.sql
--
-- Every check prints PASS or raises; ON_ERROR_STOP stops at the first failure.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_p constant uuid := '11430000-0000-4000-8000-000000000001';
  v_lot uuid;
  v_lot2 uuid;
  v_got integer;
  v_int integer;
  v_text text;
  v_ts timestamptz;
  v_anchor timestamptz;
  v_id uuid;
  v_json jsonb;
BEGIN
  INSERT INTO auth.users (id, email, aud, role, email_confirmed_at, created_at, updated_at)
  VALUES (v_p, 'eng1143-billing-test@a47media.test', 'authenticated', 'authenticated', now(), now(), now())
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.publishers (id, name, is_staff) VALUES (v_p, 'ENG-1143 billing test', false)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.credits (publisher_id, balance) VALUES (v_p, 100)
  ON CONFLICT (publisher_id) DO UPDATE SET balance = EXCLUDED.balance;
  PERFORM public.ensure_usage_allowance(v_p);

  -- 1. Plan start: active Creator anchors the week to the subscription start, used reset.
  UPDATE public.usage_allowances SET used_cents = 80 WHERE publisher_id = v_p;
  v_ts := now() - interval '9 days';
  v_text := public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_1', 'active', 'creator', 'price_c',
    now(), now() + interval '1 month', false, v_ts);
  SELECT anchor_at, used_cents, weekly_limit_cents INTO v_anchor, v_int, v_got FROM public.usage_allowances WHERE publisher_id = v_p;
  IF v_text <> 'creator' OR v_anchor <> v_ts OR v_int <> 0 OR v_got <> 375 THEN
    RAISE EXCEPTION 'FAIL 1 plan start: % anchor % used % limit %', v_text, v_anchor, v_int, v_got;
  END IF;
  IF (SELECT period_start FROM public.usage_allowances WHERE publisher_id = v_p) <> v_ts + interval '7 days' THEN
    RAISE EXCEPTION 'FAIL 1b window not counted from the subscription start';
  END IF;
  RAISE NOTICE 'PASS 1 plan start anchors the week';

  -- 2. Upgrade on the same subscription keeps the anchor and this week's use.
  UPDATE public.usage_allowances SET used_cents = 50 WHERE publisher_id = v_p;
  PERFORM public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_1', 'active', 'producer', 'price_p',
    now(), now() + interval '1 month', false, v_ts);
  IF (SELECT row(plan, weekly_limit_cents, used_cents, anchor_at)::text FROM public.usage_allowances WHERE publisher_id = v_p)
     <> row('producer', 2150, 50, v_ts)::text THEN RAISE EXCEPTION 'FAIL 2 upgrade'; END IF;
  RAISE NOTICE 'PASS 2 plan switch keeps the week';

  -- 3. Payment failed → paused: plan none, and ensure_usage_allowance does NOT lift it to free.
  PERFORM public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_1', 'past_due', 'producer', 'price_p',
    now(), now() + interval '1 month', false, v_ts);
  PERFORM public.ensure_usage_allowance(v_p);
  IF (SELECT plan FROM public.usage_allowances WHERE publisher_id = v_p) <> 'none' THEN RAISE EXCEPTION 'FAIL 3 pause lifted'; END IF;
  -- Extra usage still spendable while paused.
  v_got := public.usage_take(v_p, 30);
  IF v_got <> 70 THEN RAISE EXCEPTION 'FAIL 3b paused extra usage take: %', v_got; END IF;
  -- Paid again → restored, same anchor.
  PERFORM public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_1', 'active', 'producer', 'price_p',
    now(), now() + interval '1 month', false, v_ts);
  IF (SELECT row(plan, anchor_at)::text FROM public.usage_allowances WHERE publisher_id = v_p) <> row('producer', v_ts)::text THEN
    RAISE EXCEPTION 'FAIL 3c restore';
  END IF;
  RAISE NOTICE 'PASS 3 pause on failed payment, extra usage usable, restore on paid';

  -- 4. A late "canceled" event for an OLD subscription is ignored while the live one is on file.
  v_text := public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_OLD', 'canceled', 'creator', 'price_c',
    now(), now(), false, v_ts - interval '60 days');
  IF v_text <> 'ignored' OR (SELECT plan FROM public.usage_allowances WHERE publisher_id = v_p) <> 'producer' THEN
    RAISE EXCEPTION 'FAIL 4 stale subscription: %', v_text;
  END IF;
  v_text := public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_OLD', 'past_due', 'creator', 'price_c',
    now(), now(), false, v_ts - interval '60 days');
  IF v_text <> 'ignored' OR (SELECT plan FROM public.usage_allowances WHERE publisher_id = v_p) <> 'producer' THEN
    RAISE EXCEPTION 'FAIL 4b stale paused subscription: %', v_text;
  END IF;
  RAISE NOTICE 'PASS 4 stale (ended or paused) other subscription ignored';

  -- 5. Buying extra usage: +cents, a 12-month lot, idempotent on the payment id.
  UPDATE public.credits SET balance = 0 WHERE publisher_id = v_p;
  v_got := public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_a', 'checkout', now() - interval '1 day');
  IF public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_a', 'checkout') <> -1 THEN RAISE EXCEPTION 'FAIL 5 not idempotent'; END IF;
  SELECT id INTO v_lot FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_a';
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 2000
     OR (SELECT expires_at <> purchased_at + interval '12 months' FROM public.extra_usage_lots WHERE id = v_lot) THEN
    RAISE EXCEPTION 'FAIL 5 add_extra_usage';
  END IF;
  RAISE NOTICE 'PASS 5 add_extra_usage + idempotency';

  -- 6. Charges draw the soonest-expiring lot first (after the week).
  PERFORM public.add_extra_usage(v_p, 5000, 'verify', 'pi_test_1143_b', 'checkout', now());
  SELECT id INTO v_lot2 FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_b';
  UPDATE public.usage_allowances SET used_cents = weekly_limit_cents WHERE publisher_id = v_p;
  PERFORM public.usage_take(v_p, 2500);
  IF (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot) <> 0
     OR (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot2) <> 4500
     OR (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 4500 THEN
    RAISE EXCEPTION 'FAIL 6 oldest-first';
  END IF;
  RAISE NOTICE 'PASS 6 lots drawn soonest-expiry first';

  -- 7. A refund (usage_give_back with the charge's ref) returns extra cents to the lot they came
  --    from; once that lot has expired they are dropped. A refund with no ref returns as before.
  PERFORM public.usage_take(v_p, 300, 'ref-verify-1');
  IF (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot2) <> 4200
     OR NOT EXISTS (SELECT 1 FROM public.extra_usage_lot_draws WHERE ref = 'ref-verify-1' AND lot_id = v_lot2 AND cents = 300) THEN
    RAISE EXCEPTION 'FAIL 7a draw not recorded';
  END IF;
  PERFORM public.usage_give_back(v_p, 300, 'ref-verify-1');
  IF (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot2) <> 4500
     OR (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 4500 THEN
    RAISE EXCEPTION 'FAIL 7b refund to its lot';
  END IF;
  PERFORM public.usage_take(v_p, 200, 'ref-verify-2');
  UPDATE public.extra_usage_lots SET expires_at = now() - interval '1 second', purchased_at = now() - interval '13 months' WHERE id = v_lot2;
  PERFORM public.usage_give_back(v_p, 200, 'ref-verify-2');
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 4300 THEN
    RAISE EXCEPTION 'FAIL 7c expired lot should drop the refund, balance %', (SELECT balance FROM public.credits WHERE publisher_id = v_p);
  END IF;
  IF public.extra_usage_lots_return(v_p, 50, NULL) <> 50 THEN RAISE EXCEPTION 'FAIL 7d no-ref return'; END IF;
  RAISE NOTICE 'PASS 7 refunds return to their lot; expired lot drops';

  -- 8. Expiry sweep removes the unspent remainder from the balance, once, with a ledger row.
  UPDATE public.credits SET balance = 5000 WHERE publisher_id = v_p;
  v_int := (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot2);
  PERFORM public.sweep_expired_extra_usage(1000);
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 5000 - v_int
     OR (SELECT remaining_cents FROM public.extra_usage_lots WHERE id = v_lot2) <> 0
     OR NOT EXISTS (SELECT 1 FROM public.credit_transactions WHERE publisher_id = v_p AND dedupe_id = md5('extra-usage-expiry:' || v_lot2::text)::uuid) THEN
    RAISE EXCEPTION 'FAIL 8 sweep';
  END IF;
  PERFORM public.sweep_expired_extra_usage(1000);
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 5000 - v_int THEN RAISE EXCEPTION 'FAIL 8b sweep twice'; END IF;
  RAISE NOTICE 'PASS 8 expiry sweep';

  -- 9. Auto-reload enqueue: only when on, week used up, extra < $2, within the monthly cap; one open attempt.
  UPDATE public.credits SET balance = 150 WHERE publisher_id = v_p;
  UPDATE public.usage_allowances SET used_cents = weekly_limit_cents, period_start = now() - interval '1 day' WHERE publisher_id = v_p;
  IF public.auto_reload_maybe_enqueue(v_p) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 9a enqueued while off'; END IF;
  UPDATE public.billing_subscriptions SET auto_reload_enabled = true, auto_reload_monthly_cap_cents = 4000 WHERE publisher_id = v_p;
  v_id := public.auto_reload_maybe_enqueue(v_p);
  IF v_id IS NULL THEN RAISE EXCEPTION 'FAIL 9b not enqueued'; END IF;
  IF public.auto_reload_maybe_enqueue(v_p) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 9c second open attempt'; END IF;
  UPDATE public.auto_reload_attempts SET status = 'succeeded' WHERE id = v_id;
  IF public.auto_reload_maybe_enqueue(v_p) IS NULL THEN RAISE EXCEPTION 'FAIL 9d second within cap'; END IF;
  UPDATE public.auto_reload_attempts SET status = 'succeeded' WHERE publisher_id = v_p;
  IF public.auto_reload_maybe_enqueue(v_p) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 9e over the $40 cap'; END IF;
  UPDATE public.billing_subscriptions SET auto_reload_monthly_cap_cents = 100000 WHERE publisher_id = v_p;
  UPDATE public.credits SET balance = 200 WHERE publisher_id = v_p;
  IF public.auto_reload_maybe_enqueue(v_p) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 9f enqueued at $2'; END IF;
  UPDATE public.credits SET balance = 0 WHERE publisher_id = v_p;
  UPDATE public.usage_allowances SET used_cents = 0 WHERE publisher_id = v_p;
  IF public.auto_reload_maybe_enqueue(v_p) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 9g enqueued with week left'; END IF;
  RAISE NOTICE 'PASS 9 auto-reload enqueue rules';

  -- 12. Ceiling: a purchase that does not fully fit is credited up to $100k, recorded, and returns -3.
  UPDATE public.credits SET balance = 9999000 WHERE publisher_id = v_p;
  v_got := public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_cap', 'checkout');
  IF v_got <> -3 OR (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 10000000
     OR (SELECT cents FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_cap') <> 1000 THEN
    RAISE EXCEPTION 'FAIL 12 ceiling: %', v_got;
  END IF;
  IF public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_cap', 'checkout') <> -1 THEN RAISE EXCEPTION 'FAIL 12b replay'; END IF;
  UPDATE public.extra_usage_lots SET remaining_cents = 0 WHERE stripe_payment_id = 'pi_test_1143_cap';
  RAISE NOTICE 'PASS 12 ceiling caps, records and reports';

  -- 13. Refund/dispute: the unspent part leaves the lot and the balance, once.
  UPDATE public.credits SET balance = 5000 WHERE publisher_id = v_p;
  PERFORM public.add_extra_usage(v_p, 5000, 'verify', 'pi_test_1143_rev', 'checkout');
  UPDATE public.usage_allowances SET used_cents = weekly_limit_cents, period_start = now() - interval '1 day' WHERE publisher_id = v_p;
  -- Only this lot has usage left (step 7d's ref-less return refilled lot A), so the charge draws from it.
  UPDATE public.extra_usage_lots SET remaining_cents = 0 WHERE publisher_id = v_p AND stripe_payment_id <> 'pi_test_1143_rev';
  PERFORM public.usage_take(v_p, 2000, 'ref-verify-rev');
  v_json := public.reverse_extra_usage('pi_test_1143_rev', 5000, 'verify refund');
  IF (v_json->>'removed')::int <> 3000 OR (v_json->>'short')::int <> 2000
     OR (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 5000
     OR (SELECT row(remaining_cents, reversed_cents)::text FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_rev') <> row(0, 5000)::text THEN
    RAISE EXCEPTION 'FAIL 13 reversal: %', v_json;
  END IF;
  v_json := public.reverse_extra_usage('pi_test_1143_rev', 5000, 'verify refund');
  IF (v_json->>'removed')::int <> 0 THEN RAISE EXCEPTION 'FAIL 13b reversal twice'; END IF;
  IF (public.reverse_extra_usage('pi_not_a_lot', 100, 'x')->>'found')::boolean THEN RAISE EXCEPTION 'FAIL 13c unknown payment'; END IF;
  RAISE NOTICE 'PASS 13 refund/dispute reversal';

  -- 14. A refund with no ref refills a valid lot's spent room, so it cannot become never-expiring.
  PERFORM public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_null', 'checkout');
  PERFORM public.usage_take(v_p, 500, NULL);
  IF (SELECT remaining_cents FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_null') <> 1500 THEN RAISE EXCEPTION 'FAIL 14a'; END IF;
  v_int := (SELECT sum(remaining_cents) FROM public.extra_usage_lots WHERE publisher_id = v_p AND expires_at > now());
  PERFORM public.usage_give_back(v_p, 500, NULL);
  -- Every lot here was bought in this one transaction (same expiry), so check the lots in total.
  IF (SELECT sum(remaining_cents) FROM public.extra_usage_lots WHERE publisher_id = v_p AND expires_at > now()) <> v_int + 500 THEN
    RAISE EXCEPTION 'FAIL 14b NULL-ref refund did not refill a lot';
  END IF;
  RAISE NOTICE 'PASS 14 ref-less refund stays expiring';

  -- 15. $20 lot, $15 charge, $10 Stripe refund, then the charge is given back: the lot ends at $10
  --     (what was paid and not refunded), never $15, and nothing becomes non-expiring.
  UPDATE public.extra_usage_lots SET remaining_cents = 0 WHERE publisher_id = v_p;
  UPDATE public.credits SET balance = 0 WHERE publisher_id = v_p;
  UPDATE public.usage_allowances SET used_cents = weekly_limit_cents, period_start = now() - interval '1 day' WHERE publisher_id = v_p;
  PERFORM public.add_extra_usage(v_p, 2000, 'verify', 'pi_test_1143_clip', 'checkout');
  PERFORM public.usage_take(v_p, 1500, 'ref-verify-clip');
  v_json := public.reverse_extra_usage('pi_test_1143_clip', 1000, 'verify refund');
  PERFORM public.usage_give_back(v_p, 1500, 'ref-verify-clip');
  IF (SELECT balance FROM public.credits WHERE publisher_id = v_p) <> 1000
     OR (SELECT remaining_cents FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_clip') <> 1000 THEN
    RAISE EXCEPTION 'FAIL 15 clipped give-back: balance %, lot %',
      (SELECT balance FROM public.credits WHERE publisher_id = v_p),
      (SELECT remaining_cents FROM public.extra_usage_lots WHERE stripe_payment_id = 'pi_test_1143_clip');
  END IF;
  RAISE NOTICE 'PASS 15 refund after a Stripe refund cannot exceed what was kept';

  -- 10. Cancelled → free (confirmed email); a new subscription later re-anchors.
  v_text := public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_1', 'canceled', 'producer', 'price_p',
    now(), now(), false, v_ts);
  IF v_text <> 'free' OR (SELECT weekly_limit_cents FROM public.usage_allowances WHERE publisher_id = v_p) <> 100 THEN
    RAISE EXCEPTION 'FAIL 10 cancel: %', v_text;
  END IF;
  v_ts := now() - interval '1 hour';
  PERFORM public.billing_apply_subscription(v_p, 'cus_test_1143', 'sub_test_2', 'active', 'editor', 'price_e',
    now(), now() + interval '1 month', false, v_ts);
  IF (SELECT row(plan, anchor_at, used_cents)::text FROM public.usage_allowances WHERE publisher_id = v_p) <> row('editor', v_ts, 0)::text THEN
    RAISE EXCEPTION 'FAIL 10b re-subscribe anchor';
  END IF;
  RAISE NOTICE 'PASS 10 cancel → free, new subscription re-anchors';

  -- 11. Functions are service-role only.
  IF has_function_privilege('authenticated', 'public.add_extra_usage(uuid, integer, text, text, text, timestamptz)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.billing_apply_subscription(uuid, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz)', 'EXECUTE')
     OR has_table_privilege('authenticated', 'public.billing_subscriptions', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL 11 grants';
  END IF;
  RAISE NOTICE 'PASS 11 service-role only';
END
$$;

ROLLBACK;
