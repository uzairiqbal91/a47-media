-- ENG-1143. Pricing step 4: plans and extra usage in Stripe.
--
-- Builds on ENG-1142 (20261007_02/_03). Adds:
--   billing_subscriptions  one row per person: Stripe customer, the subscription on file, its plan
--                          state, and the auto-reload settings. NOT on `credits` — that table is
--                          realtime-published to browsers.
--   stripe_events          processed Stripe event ids (webhook idempotency).
--   extra_usage_lots       every bought amount of extra usage, valid 12 months. credits.balance stays
--                          the one extra-usage number; the lots say which cents expire when.
--   extra_usage_lot_draws  which lot a charge's extra cents came from, so a refund goes back there.
--   auto_reload_attempts   one row per off-session $20 top-up.
--
-- Part-A functions changed (each by one hook, marked "ENG-1143"):
--   ensure_usage_allowance  does not lift a PAUSED subscriber ('none' after a failed payment) to free.
--   usage_take              the extra cents it takes are drawn from lots (soonest expiry first),
--                           recorded per charge ref (extra_usage_lot_draws).
--   usage_give_back         the extra cents it returns go back to the lot they came from while it
--                           is valid; cents from a lot that has since expired are dropped (they
--                           would have expired anyway). Cents not from a lot return as before.
-- These are copies of ENG-1142's revised definitions (p_ref + usage_charges) with one hook each.
--
-- Invariant: the unexpired lots' remaining cents never exceed credits.balance. Cents that are not in
-- any lot (old converted balances, legacy packs, refunds of non-lot cents) never expire.

BEGIN;

-- ── Billing account ──────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.billing_subscriptions (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  stripe_customer_id text UNIQUE,
  subscription_id text UNIQUE,
  subscription_status text,
  -- The paid plan the subscription is for (from its price's lookup_key).
  plan text CHECK (plan IS NULL OR plan IN ('creator', 'editor', 'producer', 'publisher')),
  -- What we grant: active = the plan's weekly limit; paused = payment failed (plan 'none' until an
  -- invoice is paid); ended = cancelled (free or none); none = never started / first payment pending.
  plan_state text NOT NULL DEFAULT 'none' CHECK (plan_state IN ('none', 'active', 'paused', 'ended')),
  price_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  started_at timestamptz,
  -- The subscription the weekly window was last anchored to (a new subscription re-anchors once).
  anchored_subscription_id text,
  synced_at timestamptz,
  auto_reload_enabled boolean NOT NULL DEFAULT false,
  auto_reload_monthly_cap_cents integer NOT NULL DEFAULT 10000
    CHECK (auto_reload_monthly_cap_cents BETWEEN 2000 AND 1000000),
  auto_reload_disabled_reason text,
  auto_reload_disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.billing_subscriptions IS
  'ENG-1143: one row per person. Stripe customer + the subscription on file (state read from Stripe, never from event order) + auto-reload settings. Service role only; the app serves what a user may see.';

ALTER TABLE public.billing_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.billing_subscriptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.billing_subscriptions TO service_role;

-- ── Webhook idempotency ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.stripe_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  livemode boolean NOT NULL DEFAULT false,
  stripe_created_at timestamptz,
  processed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.stripe_events IS
  'ENG-1143: Stripe event ids already handled by /api/webhook/stripe. A retry of a recorded id is acknowledged without work. Service role only.';
ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stripe_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.stripe_events TO service_role;

-- ── Extra usage lots ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.extra_usage_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('checkout', 'auto_reload')),
  stripe_payment_id text NOT NULL UNIQUE,
  cents integer NOT NULL CHECK (cents > 0),
  remaining_cents integer NOT NULL CHECK (remaining_cents >= 0 AND remaining_cents <= cents),
  purchased_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  expired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > purchased_at)
);
-- Refunded or disputed on Stripe (cumulative); only the unspent part leaves the balance. Added
-- separately so this file re-runs on a database that has the first version of the table.
ALTER TABLE public.extra_usage_lots
  ADD COLUMN IF NOT EXISTS reversed_cents integer NOT NULL DEFAULT 0
    CHECK (reversed_cents >= 0 AND reversed_cents <= cents);
CREATE INDEX IF NOT EXISTS extra_usage_lots_open_idx
  ON public.extra_usage_lots (publisher_id, expires_at) WHERE remaining_cents > 0;
CREATE INDEX IF NOT EXISTS extra_usage_lots_due_idx
  ON public.extra_usage_lots (expires_at) WHERE remaining_cents > 0;
COMMENT ON TABLE public.extra_usage_lots IS
  'ENG-1143: bought extra usage, US cents, valid 12 months from purchase. Charges draw the soonest-expiring lot first; at expires_at the unspent remainder leaves credits.balance (sweep_expired_extra_usage).';
ALTER TABLE public.extra_usage_lots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.extra_usage_lots FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.extra_usage_lots TO service_role;

CREATE TABLE IF NOT EXISTS public.extra_usage_lot_draws (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ref text NOT NULL,
  lot_id uuid NOT NULL REFERENCES public.extra_usage_lots(id) ON DELETE CASCADE,
  cents integer NOT NULL CHECK (cents > 0),
  returned_cents integer NOT NULL DEFAULT 0 CHECK (returned_cents >= 0 AND returned_cents <= cents),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS extra_usage_lot_draws_ref_idx ON public.extra_usage_lot_draws (publisher_id, ref);
COMMENT ON TABLE public.extra_usage_lot_draws IS
  'ENG-1143: which lot a charge (ref) took extra cents from, so a refund of that charge returns them to the same lot.';
ALTER TABLE public.extra_usage_lot_draws ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.extra_usage_lot_draws FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.extra_usage_lot_draws TO service_role;

-- ── Auto-reload attempts ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.auto_reload_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'submitted', 'succeeded', 'failed')),
  payment_intent_id text UNIQUE,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- At most one open attempt per person: the enqueue is idempotent.
CREATE UNIQUE INDEX IF NOT EXISTS auto_reload_attempts_one_open
  ON public.auto_reload_attempts (publisher_id) WHERE status IN ('pending', 'submitted');
CREATE INDEX IF NOT EXISTS auto_reload_attempts_month_idx ON public.auto_reload_attempts (publisher_id, created_at);
COMMENT ON TABLE public.auto_reload_attempts IS
  'ENG-1143: one off-session $20 extra-usage top-up. pending → submitted (PaymentIntent created with idempotency key = id) → succeeded (webhook/inline credit) | failed (auto-reload turned off).';
ALTER TABLE public.auto_reload_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auto_reload_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.auto_reload_attempts TO service_role;

-- ── Lot hooks (called by usage_take / usage_give_back) ──────────────────────────────────
-- Draw p_cents of EXTRA usage from the person's lots, soonest expiry first. Cents beyond the lots
-- come from the non-expiring part of credits.balance (nothing to record). Caller holds the
-- credits row lock. p_ref (the charge's reference) records the draw so a refund can find it.
CREATE OR REPLACE FUNCTION public.extra_usage_lots_take(p_publisher_id uuid, p_cents integer, p_ref text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_left integer := COALESCE(p_cents, 0);
  v_lot record;
  v_take integer;
BEGIN
  IF v_left <= 0 THEN RETURN 0; END IF;
  FOR v_lot IN
    SELECT l.id, l.remaining_cents
      FROM public.extra_usage_lots AS l
     WHERE l.publisher_id = p_publisher_id AND l.remaining_cents > 0 AND l.expires_at > now()
     ORDER BY l.expires_at, l.id
     FOR UPDATE
  LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(v_left, v_lot.remaining_cents);
    UPDATE public.extra_usage_lots SET remaining_cents = remaining_cents - v_take WHERE id = v_lot.id;
    IF p_ref IS NOT NULL THEN
      INSERT INTO public.extra_usage_lot_draws (publisher_id, ref, lot_id, cents)
      VALUES (p_publisher_id, p_ref, v_lot.id, v_take);
    END IF;
    v_left := v_left - v_take;
  END LOOP;
  RETURN p_cents - v_left; -- cents drawn from lots
END;
$function$;

-- Return p_cents of EXTRA usage that a charge (p_ref) took. Lot cents go back to the lot they came
-- from while it is still valid; cents whose lot has EXPIRED are dropped (they would have left the
-- balance anyway), and so are cents a Stripe refund/dispute has since taken out of the lot. Cents the charge took from the non-expiring part go back to the non-expiring
-- part. A refund with NO ref cannot say where its cents came from, so it refills the valid lots'
-- spent room (latest expiry first) before anything becomes non-expiring: a ref-less refund can
-- never turn expiring usage into usage that never expires. Returns how many cents the caller
-- should add to credits.balance.
CREATE OR REPLACE FUNCTION public.extra_usage_lots_return(p_publisher_id uuid, p_cents integer, p_ref text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_left integer := COALESCE(p_cents, 0);
  v_dropped integer := 0;
  v_draw record;
  v_back integer;
  v_room integer;
  v_restore integer;
BEGIN
  IF v_left <= 0 THEN RETURN 0; END IF;
  IF p_ref IS NULL THEN
    FOR v_draw IN
      SELECT l.id, l.cents - l.reversed_cents - l.remaining_cents AS room
        FROM public.extra_usage_lots AS l
       WHERE l.publisher_id = p_publisher_id AND l.expires_at > now()
         AND l.remaining_cents < l.cents - l.reversed_cents
       ORDER BY l.expires_at DESC, l.id
       FOR UPDATE
    LOOP
      EXIT WHEN v_left <= 0;
      v_back := least(v_left, v_draw.room);
      UPDATE public.extra_usage_lots SET remaining_cents = remaining_cents + v_back WHERE id = v_draw.id;
      v_left := v_left - v_back;
    END LOOP;
    RETURN p_cents;
  END IF;
  FOR v_draw IN
    SELECT d.id, d.lot_id, d.cents - d.returned_cents AS open_cents, l.expires_at
      FROM public.extra_usage_lot_draws AS d
      JOIN public.extra_usage_lots AS l ON l.id = d.lot_id
     WHERE d.publisher_id = p_publisher_id AND d.ref = p_ref AND d.returned_cents < d.cents
     ORDER BY d.id DESC
     FOR UPDATE OF d, l
  LOOP
    EXIT WHEN v_left <= 0;
    v_back := least(v_left, v_draw.open_cents);
    UPDATE public.extra_usage_lot_draws SET returned_cents = returned_cents + v_back WHERE id = v_draw.id;
    IF v_draw.expires_at > now() THEN
      -- A lot refunded/disputed on Stripe since the charge has less room; the part that no longer
      -- fits was paid back to the customer, so it is dropped (never returned as non-expiring cents).
      SELECT l.cents - l.reversed_cents - l.remaining_cents INTO v_room
        FROM public.extra_usage_lots AS l WHERE l.id = v_draw.lot_id;
      v_restore := least(v_back, greatest(0, v_room));
      UPDATE public.extra_usage_lots SET remaining_cents = remaining_cents + v_restore WHERE id = v_draw.lot_id;
      v_dropped := v_dropped + (v_back - v_restore);
    ELSE
      v_dropped := v_dropped + v_back;
    END IF;
    v_left := v_left - v_back;
  END LOOP;
  RETURN greatest(0, p_cents - v_dropped);
END;
$function$;

-- ── Buying extra usage ──────────────────────────────────────────────────────────────────
-- Credit a paid extra-usage purchase: +cents to credits.balance, one lot valid 12 months from
-- p_purchased_at, one 'purchase' ledger row. Idempotent on the Stripe payment id (-1 = already
-- credited); the credits row lock serialises concurrent webhook deliveries, and any unique
-- violation rolls back the whole block. Returns the usage left (weekly left + extra), or -3 when
-- the $100k ceiling (credits_balance_ceiling) let only part of it in: what fits is credited and
-- recorded, so the payment is never retried forever, and the caller raises an ops alert.
CREATE OR REPLACE FUNCTION public.add_extra_usage(
  p_publisher_id uuid,
  p_cents integer,
  p_description text,
  p_stripe_payment_id text,
  p_source text,
  p_purchased_at timestamptz DEFAULT now()
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_total integer;
  v_balance integer;
  v_credit integer;
  v_at timestamptz := least(COALESCE(p_purchased_at, now()), now());
BEGIN
  IF p_publisher_id IS NULL THEN RAISE EXCEPTION 'Publisher is required'; END IF;
  IF p_cents IS NULL OR p_cents <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_stripe_payment_id IS NULL OR btrim(p_stripe_payment_id) = '' THEN RAISE EXCEPTION 'Payment id is required'; END IF;
  IF p_source NOT IN ('checkout', 'auto_reload') THEN RAISE EXCEPTION 'Unknown source %', p_source; END IF;

  PERFORM public.ensure_usage_allowance(p_publisher_id);
  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.credit_transactions AS t WHERE t.stripe_payment_id = p_stripe_payment_id)
     OR EXISTS (SELECT 1 FROM public.extra_usage_lots AS l WHERE l.stripe_payment_id = p_stripe_payment_id) THEN
    RETURN -1;
  END IF;

  v_credit := least(p_cents, greatest(0, 10000000 - greatest(0, COALESCE(v_balance, 0))));
  BEGIN
    IF v_credit > 0 THEN
      UPDATE public.credits AS c SET balance = c.balance + v_credit, updated_at = now()
       WHERE c.publisher_id = p_publisher_id;
      INSERT INTO public.extra_usage_lots (publisher_id, source, stripe_payment_id, cents, remaining_cents, purchased_at, expires_at)
      VALUES (p_publisher_id, p_source, p_stripe_payment_id, v_credit, v_credit, v_at, v_at + interval '12 months');
    END IF;
    v_total := public.usage_remaining(p_publisher_id);
    INSERT INTO public.credit_transactions (publisher_id, type, amount, description, stripe_payment_id, balance_after)
    VALUES (
      p_publisher_id, 'purchase', v_credit,
      left(COALESCE(p_description, 'Extra usage') || CASE WHEN v_credit < p_cents
        THEN format(' (only %s of %s cents fit under the $100,000 limit)', v_credit, p_cents) ELSE '' END, 500),
      p_stripe_payment_id, v_total
    );
  EXCEPTION WHEN unique_violation THEN
    RETURN -1;
  END;
  IF v_credit < p_cents THEN
    RAISE WARNING 'add_extra_usage: % of % cents credited (ceiling) for payment % (publisher %)',
      v_credit, p_cents, p_stripe_payment_id, p_publisher_id;
    RETURN -3;
  END IF;
  RETURN v_total;
END;
$function$;

-- ── Refunds and disputes of bought extra usage ──────────────────────────────────────────
-- Stripe refunded or disputed (part of) an extra-usage payment. p_total_cents is the CUMULATIVE
-- amount reversed on that payment (charge.amount_refunded, or the dispute amount). The newly
-- reversed part leaves the lot and credits.balance as far as it is still unspent; the rest was
-- already used (`short`, for the ops alert). Idempotent: the lot keeps how much was reversed.
-- Returns {found, publisher_id, removed, short}.
CREATE OR REPLACE FUNCTION public.reverse_extra_usage(p_stripe_payment_id text, p_total_cents integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_publisher uuid;
  v_lot public.extra_usage_lots%ROWTYPE;
  v_balance integer;
  v_target integer;
  v_delta integer;
  v_take integer;
BEGIN
  SELECT l.publisher_id INTO v_publisher FROM public.extra_usage_lots AS l WHERE l.stripe_payment_id = p_stripe_payment_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found', false); END IF;
  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = v_publisher FOR UPDATE;
  SELECT * INTO v_lot FROM public.extra_usage_lots AS l WHERE l.stripe_payment_id = p_stripe_payment_id FOR UPDATE;
  v_target := least(v_lot.cents, greatest(0, COALESCE(p_total_cents, 0)));
  v_delta := v_target - v_lot.reversed_cents;
  IF v_delta <= 0 THEN
    RETURN jsonb_build_object('found', true, 'publisher_id', v_publisher, 'removed', 0, 'short', 0);
  END IF;
  v_take := least(v_delta, v_lot.remaining_cents, greatest(0, COALESCE(v_balance, 0)));
  UPDATE public.extra_usage_lots
     SET reversed_cents = v_target, remaining_cents = remaining_cents - v_take
   WHERE id = v_lot.id;
  IF v_take > 0 THEN
    UPDATE public.credits AS c SET balance = c.balance - v_take, updated_at = now() WHERE c.publisher_id = v_publisher;
    INSERT INTO public.credit_transactions (publisher_id, type, amount, description, dedupe_id, balance_after)
    VALUES (
      v_publisher, 'deduction', -v_take,
      left(COALESCE(p_reason, 'Extra usage refunded'), 500),
      md5('extra-usage-reversal:' || v_lot.id::text || ':' || v_target::text)::uuid,
      public.usage_remaining(v_publisher)
    );
  END IF;
  RETURN jsonb_build_object('found', true, 'publisher_id', v_publisher, 'removed', v_take, 'short', v_delta - v_take);
END;
$function$;

-- ── Expiry ──────────────────────────────────────────────────────────────────────────────
-- Remove the unspent cents of every lot past its expiry from credits.balance (never below 0), with
-- one 'deduction' ledger row per lot (dedupe md5('extra-usage-expiry:' || lot id)). Run by the
-- billing cron every minute. Lock order: credits row first, then the lot. Returns cents removed.
CREATE OR REPLACE FUNCTION public.sweep_expired_extra_usage(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_due record;
  v_lot public.extra_usage_lots%ROWTYPE;
  v_balance integer;
  v_take integer;
  v_removed integer := 0;
BEGIN
  FOR v_due IN
    SELECT l.id, l.publisher_id FROM public.extra_usage_lots AS l
     WHERE l.remaining_cents > 0 AND l.expires_at <= now()
     ORDER BY l.expires_at, l.id
     LIMIT greatest(1, COALESCE(p_limit, 500))
  LOOP
    SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = v_due.publisher_id FOR UPDATE;
    SELECT * INTO v_lot FROM public.extra_usage_lots AS l WHERE l.id = v_due.id FOR UPDATE;
    CONTINUE WHEN v_lot.remaining_cents <= 0;
    v_take := least(v_lot.remaining_cents, greatest(0, COALESCE(v_balance, 0)));
    UPDATE public.extra_usage_lots SET remaining_cents = 0, expired_at = now() WHERE id = v_lot.id;
    IF v_take > 0 THEN
      UPDATE public.credits AS c SET balance = c.balance - v_take, updated_at = now()
       WHERE c.publisher_id = v_lot.publisher_id;
      INSERT INTO public.credit_transactions (publisher_id, type, amount, description, dedupe_id, balance_after)
      VALUES (
        v_lot.publisher_id, 'deduction', -v_take, 'Extra usage expired (12 months after purchase)',
        md5('extra-usage-expiry:' || v_lot.id::text)::uuid, public.usage_remaining(v_lot.publisher_id)
      );
      v_removed := v_removed + v_take;
    END IF;
  END LOOP;
  RETURN v_removed;
END;
$function$;

-- ── Subscription state → weekly allowance ───────────────────────────────────────────────
-- Apply a subscription's CURRENT state (the app retrieves it from Stripe, never trusting event
-- order). Returns the plan granted, or 'ignored' for a stale other subscription.
--   active/trialing → the plan's weekly limit. A subscription seen active for the first time
--                     re-anchors the week to its start and resets this week's used cents.
--                     Plan switches and restores keep the week.
--   past_due/unpaid/paused → paused: plan 'none' (weekly 0). Extra usage stays spendable.
--   incomplete → nothing granted yet.
--   canceled/incomplete_expired → ended: free with a confirmed email, else none.
CREATE OR REPLACE FUNCTION public.billing_apply_subscription(
  p_publisher_id uuid,
  p_customer_id text,
  p_subscription_id text,
  p_status text,
  p_plan text,
  p_price_id text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_cancel_at_period_end boolean,
  p_started_at timestamptz
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_state text;
  v_old public.billing_subscriptions%ROWTYPE;
  v_had_row boolean;
  v_confirmed boolean;
  v_anchor timestamptz;
  v_granted text;
BEGIN
  IF p_publisher_id IS NULL OR p_subscription_id IS NULL THEN RAISE EXCEPTION 'Publisher and subscription are required'; END IF;
  IF p_plan IS NOT NULL AND p_plan NOT IN ('creator', 'editor', 'producer', 'publisher') THEN
    RAISE EXCEPTION 'Unknown plan %', p_plan;
  END IF;

  v_state := CASE
    WHEN p_status IN ('active', 'trialing') AND p_plan IS NOT NULL THEN 'active'
    WHEN p_status IN ('past_due', 'unpaid', 'paused') THEN 'paused'
    WHEN p_status IN ('canceled', 'incomplete_expired') THEN 'ended'
    ELSE 'none'
  END;

  PERFORM public.ensure_usage_allowance(p_publisher_id); -- creates + locks the credits row
  SELECT * INTO v_old FROM public.billing_subscriptions AS b WHERE b.publisher_id = p_publisher_id FOR UPDATE;
  v_had_row := FOUND;

  -- An event about a DIFFERENT subscription than the live one on file only counts when that
  -- subscription is active (a new plan). A late paused/ended/incomplete state of another one is
  -- ignored, so it can never pause or end the plan on file.
  IF v_had_row AND v_old.subscription_id IS NOT NULL AND v_old.subscription_id <> p_subscription_id
     AND v_old.plan_state IN ('active', 'paused') AND v_state <> 'active' THEN
    RETURN 'ignored';
  END IF;

  INSERT INTO public.billing_subscriptions AS b (
    publisher_id, stripe_customer_id, subscription_id, subscription_status, plan, plan_state, price_id,
    current_period_start, current_period_end, cancel_at_period_end, started_at, synced_at, updated_at
  ) VALUES (
    p_publisher_id, p_customer_id, p_subscription_id, p_status, p_plan, v_state, p_price_id,
    p_period_start, p_period_end, COALESCE(p_cancel_at_period_end, false), p_started_at, now(), now()
  )
  ON CONFLICT (publisher_id) DO UPDATE SET
    stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, b.stripe_customer_id),
    subscription_id = EXCLUDED.subscription_id,
    subscription_status = EXCLUDED.subscription_status,
    plan = COALESCE(EXCLUDED.plan, b.plan),
    plan_state = EXCLUDED.plan_state,
    price_id = COALESCE(EXCLUDED.price_id, b.price_id),
    current_period_start = EXCLUDED.current_period_start,
    current_period_end = EXCLUDED.current_period_end,
    cancel_at_period_end = EXCLUDED.cancel_at_period_end,
    started_at = EXCLUDED.started_at,
    synced_at = now(),
    updated_at = now();

  PERFORM 1 FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id FOR UPDATE;

  IF v_state = 'active' THEN
    IF v_old.anchored_subscription_id IS DISTINCT FROM p_subscription_id THEN
      v_anchor := least(COALESCE(p_started_at, now()), now());
      UPDATE public.usage_allowances AS a
         SET plan = p_plan, weekly_limit_cents = public.usage_plan_limit_cents(p_plan),
             anchor_at = v_anchor, period_start = public.usage_window_start(v_anchor, now()),
             used_cents = 0, updated_at = now()
       WHERE a.publisher_id = p_publisher_id;
      UPDATE public.billing_subscriptions SET anchored_subscription_id = p_subscription_id
       WHERE publisher_id = p_publisher_id;
    ELSE
      UPDATE public.usage_allowances AS a
         SET plan = p_plan, weekly_limit_cents = public.usage_plan_limit_cents(p_plan), updated_at = now()
       WHERE a.publisher_id = p_publisher_id;
    END IF;
    v_granted := p_plan;
  ELSIF v_state = 'paused' THEN
    UPDATE public.usage_allowances AS a SET plan = 'none', weekly_limit_cents = 0, updated_at = now()
     WHERE a.publisher_id = p_publisher_id;
    v_granted := 'none';
  ELSIF v_state = 'ended' THEN
    SELECT u.email_confirmed_at IS NOT NULL INTO v_confirmed FROM auth.users AS u WHERE u.id = p_publisher_id;
    v_granted := CASE WHEN COALESCE(v_confirmed, false) THEN 'free' ELSE 'none' END;
    UPDATE public.usage_allowances AS a
       SET plan = v_granted, weekly_limit_cents = public.usage_plan_limit_cents(v_granted), updated_at = now()
     WHERE a.publisher_id = p_publisher_id;
  ELSE
    SELECT a.plan INTO v_granted FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id;
  END IF;
  RETURN v_granted;
END;
$function$;

-- ── Auto-reload ─────────────────────────────────────────────────────────────────────────
-- Queue a $20 top-up when auto-reload is on, the plan is active, this week's allowance is used up,
-- extra usage is below $2 (200 cents) and this calendar month's (UTC) top-ups + $20 stay within the
-- person's cap. Idempotent: at most one open attempt per person. Returns the attempt id or NULL.
CREATE OR REPLACE FUNCTION public.auto_reload_maybe_enqueue(p_publisher_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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
  IF public.is_staff(p_publisher_id) THEN RETURN NULL; END IF;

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

-- ── Part-A functions with one ENG-1143 hook each ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ensure_usage_allowance(p_publisher_id uuid)
RETURNS public.usage_allowances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_confirmed boolean;
  v_row public.usage_allowances%ROWTYPE;
BEGIN
  IF p_publisher_id IS NULL THEN RAISE EXCEPTION 'Publisher is required'; END IF;

  INSERT INTO public.credits (publisher_id, balance)
    VALUES (p_publisher_id, 0)
    ON CONFLICT (publisher_id) DO NOTHING;
  -- Lock order everywhere: credits row first, then the allowance row.
  PERFORM 1 FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;

  SELECT u.email_confirmed_at IS NOT NULL INTO v_confirmed
    FROM auth.users AS u WHERE u.id = p_publisher_id;
  v_confirmed := COALESCE(v_confirmed, false);

  INSERT INTO public.usage_allowances (publisher_id, plan, weekly_limit_cents)
    VALUES (
      p_publisher_id,
      CASE WHEN v_confirmed THEN 'free' ELSE 'none' END,
      CASE WHEN v_confirmed THEN public.usage_plan_limit_cents('free') ELSE 0 END
    )
    ON CONFLICT (publisher_id) DO NOTHING;

  IF v_confirmed THEN
    UPDATE public.usage_allowances AS a
       SET plan = 'free', weekly_limit_cents = public.usage_plan_limit_cents('free'), updated_at = now()
     WHERE a.publisher_id = p_publisher_id AND a.plan = 'none'
       -- ENG-1143: a subscriber paused for a failed payment stays at 'none' until an invoice is paid.
       AND NOT EXISTS (
         SELECT 1 FROM public.billing_subscriptions AS b
          WHERE b.publisher_id = p_publisher_id AND b.plan_state = 'paused'
       );
  END IF;

  SELECT * INTO v_row FROM public.usage_allowances WHERE publisher_id = p_publisher_id;
  RETURN v_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.usage_take(p_publisher_id uuid, p_amount integer, p_ref text DEFAULT NULL)

RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_state record;
  v_from_week integer;
  v_rest integer;
BEGIN
  IF p_amount IS NULL OR p_amount < 0 THEN RAISE EXCEPTION 'Amount must not be negative'; END IF;
  SELECT * INTO v_state FROM public.usage_lock_and_roll(p_publisher_id);

  IF v_state.staff THEN
    UPDATE public.credits AS c SET updated_at = now() WHERE c.publisher_id = p_publisher_id;
    RETURN v_state.weekly_left + greatest(0, v_state.balance);
  END IF;

  v_from_week := least(v_state.weekly_left, p_amount);
  v_rest := p_amount - v_from_week;
  IF v_rest > greatest(0, v_state.balance) THEN RETURN -2; END IF;

  IF v_from_week > 0 THEN
    UPDATE public.usage_allowances AS a
       SET used_cents = a.used_cents + v_from_week, updated_at = now()
     WHERE a.publisher_id = p_publisher_id;
  END IF;
  -- ENG-1143: extra cents come out of the soonest-expiring lots first (recorded per ref).
  PERFORM public.extra_usage_lots_take(p_publisher_id, v_rest, p_ref);
  -- Always touch the credits row: it is realtime-published, so the browser hears every charge.
  UPDATE public.credits AS c
     SET balance = c.balance - v_rest, updated_at = now()
   WHERE c.publisher_id = p_publisher_id;

  IF p_ref IS NOT NULL AND p_amount > 0 THEN
    INSERT INTO public.usage_charges AS u (publisher_id, ref, period_start, weekly_cents, extra_cents)
    VALUES (p_publisher_id, p_ref, v_state.period_start, v_from_week, v_rest)
    ON CONFLICT (publisher_id, ref, period_start) DO UPDATE
      SET weekly_cents = u.weekly_cents + EXCLUDED.weekly_cents,
          extra_cents = u.extra_cents + EXCLUDED.extra_cents,
          updated_at = now();
  END IF;

  RETURN (v_state.weekly_left - v_from_week) + (greatest(0, v_state.balance) - v_rest);
END;
$function$;

CREATE OR REPLACE FUNCTION public.usage_give_back(p_publisher_id uuid, p_amount integer, p_ref text DEFAULT NULL)

RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_state record;
  v_row record;
  v_left integer;
  v_part integer;
  v_to_week integer := 0;
  v_to_extra integer := 0;
  v_expired integer := 0;
BEGIN
  IF p_amount IS NULL OR p_amount < 0 THEN RAISE EXCEPTION 'Amount must not be negative'; END IF;
  SELECT * INTO v_state FROM public.usage_lock_and_roll(p_publisher_id);

  IF v_state.staff THEN
    UPDATE public.credits AS c SET updated_at = now() WHERE c.publisher_id = p_publisher_id;
    RETURN v_state.weekly_left + greatest(0, v_state.balance);
  END IF;

  v_left := p_amount;
  IF p_ref IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.usage_charges AS u WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref
  ) THEN
    -- 1. The extra part goes back to extra usage.
    FOR v_row IN
      SELECT * FROM public.usage_charges AS u
       WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref
       ORDER BY u.period_start FOR UPDATE
    LOOP
      EXIT WHEN v_left <= 0;
      v_part := least(v_left, v_row.extra_cents - v_row.returned_extra);
      IF v_part > 0 THEN
        UPDATE public.usage_charges AS u SET returned_extra = u.returned_extra + v_part, updated_at = now()
         WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref AND u.period_start = v_row.period_start;
        v_to_extra := v_to_extra + v_part;
        v_left := v_left - v_part;
      END IF;
    END LOOP;
    -- 2. The weekly part goes back to the week only inside its own window; otherwise it expired.
    FOR v_row IN
      SELECT * FROM public.usage_charges AS u
       WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref
       ORDER BY u.period_start FOR UPDATE
    LOOP
      EXIT WHEN v_left <= 0;
      v_part := least(v_left, v_row.weekly_cents - v_row.returned_weekly - v_row.expired_weekly);
      IF v_part > 0 THEN
        IF v_row.period_start = v_state.period_start THEN
          UPDATE public.usage_charges AS u SET returned_weekly = u.returned_weekly + v_part, updated_at = now()
           WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref AND u.period_start = v_row.period_start;
          v_to_week := v_to_week + v_part;
        ELSE
          UPDATE public.usage_charges AS u SET expired_weekly = u.expired_weekly + v_part, updated_at = now()
           WHERE u.publisher_id = p_publisher_id AND u.ref = p_ref AND u.period_start = v_row.period_start;
          v_expired := v_expired + v_part;
        END IF;
        v_left := v_left - v_part;
      END IF;
    END LOOP;
    IF v_left > 0 THEN
      RAISE WARNING 'usage_give_back: % cents above what ref % recorded were not returned (publisher %)',
        v_left, p_ref, p_publisher_id;
    END IF;
  ELSE
    -- No record: a charge made before the switch (or by a caller that passed no ref).
    v_to_extra := p_amount;
    IF p_amount > 0 THEN
      RAISE WARNING 'usage_give_back: no recorded charge for ref % — % cents to extra usage (publisher %)',
        COALESCE(p_ref, '(none)'), p_amount, p_publisher_id;
    END IF;
  END IF;

  IF v_to_week > 0 THEN
    UPDATE public.usage_allowances AS a
       SET used_cents = greatest(0, a.used_cents - v_to_week), updated_at = now()
     WHERE a.publisher_id = p_publisher_id;
  END IF;
  -- ENG-1143: extra cents go back to the lot they came from; cents whose lot has expired are dropped.
  v_to_extra := public.extra_usage_lots_return(p_publisher_id, v_to_extra, p_ref);
  -- Capped at the ceiling so a refund never fails; anything above it is logged, not lost silently.
  IF greatest(0, v_state.balance) + v_to_extra > 10000000 THEN
    RAISE WARNING 'usage_give_back: % cents over the extra-usage ceiling dropped (publisher %)',
      greatest(0, v_state.balance) + v_to_extra - 10000000, p_publisher_id;
  END IF;
  UPDATE public.credits AS c
     SET balance = least(10000000, c.balance + v_to_extra), updated_at = now()
   WHERE c.publisher_id = p_publisher_id;

  RETURN public.usage_remaining(p_publisher_id);
END;
$function$;

-- ── Grants: service role only ───────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.extra_usage_lots_take(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extra_usage_lots_take(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.extra_usage_lots_return(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extra_usage_lots_return(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.add_extra_usage(uuid, integer, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_extra_usage(uuid, integer, text, text, text, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.reverse_extra_usage(text, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_extra_usage(text, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.sweep_expired_extra_usage(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sweep_expired_extra_usage(integer) TO service_role;
REVOKE ALL ON FUNCTION public.billing_apply_subscription(uuid, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_apply_subscription(uuid, text, text, text, text, text, timestamptz, timestamptz, boolean, timestamptz) TO service_role;
REVOKE ALL ON FUNCTION public.auto_reload_maybe_enqueue(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_reload_maybe_enqueue(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.ensure_usage_allowance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_usage_allowance(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.usage_take(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_take(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.usage_give_back(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_give_back(uuid, integer, text) TO service_role;

COMMIT;
