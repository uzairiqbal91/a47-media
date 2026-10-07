-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║  DO NOT APPLY TO PRODUCTION BEFORE THE ENG-1142 PROMOTION.                           ║
-- ║  Apply 20261007_02 and 20261007_03 together, right before the deploy, with           ║
-- ║  SET a47.weekly_limits_switch = 'on' (03 converts old balances in the same           ║
-- ║  transaction and refuses to run on a database with balances without that setting).   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ENG-1142 (a). Weekly limits: usage is counted in US cents from now on.
--
-- Re-denominate, don't rebuild. Every credit table, RPC, idempotency guard and
-- per-generation refund path stays. Only the unit changes: one integer unit is now
-- ONE US CENT OF USAGE ("usage cents"). An action's usage = vendor cost incl. tax × 2.25.
--
--   credits.balance          = the publisher's EXTRA usage (bought or converted), in cents.
--   usage_allowances         = the weekly allowance (plan limit, this window's used cents).
--   usage_charges            = where each charge came from (weekly vs extra), per charge ref,
--                              so a refund goes back to the bucket it came from.
--
-- ── The SQL interface (stable; ENG-1143 builds on it) ──
--   usage_take(p_publisher_id uuid, p_amount int, p_ref text DEFAULT NULL) → int
--       Takes this week's allowance first, then extra usage. Records the split under p_ref
--       (same ref accumulates). Returns usage left (weekly left + extra) or -2 = not enough
--       (nothing changes). Staff: never blocked, never decremented, nothing recorded.
--   usage_give_back(p_publisher_id uuid, p_amount int, p_ref text DEFAULT NULL) → int
--       Returns the ref's EXTRA part first (to extra usage), then its WEEKLY part — back to the
--       week only if it was taken in the current window, otherwise that allowance has expired
--       and is dropped. Never returns more than the ref recorded. A ref with no record (a
--       pre-switch charge) falls back to extra usage, up to p_amount (logged). Staff: no change.
--   refund_usage_difference(p_publisher_id, p_dedupe_id text, p_amount int, p_description,
--       p_media_request_id uuid, p_usage_ref text) → int: give back part of a recorded hold
--       once; refuses more than the hold's unreturned remainder.
--   Charge refs used by the RPCs: 'mr:<media_request_id>', 'dd:<dedupe_id>', 'run:<run_id>',
--   'vc:<voice_clone_billing.id>', 'il:<image_layer_billing.id>', 'se:<seedream edit billing.id>',
--   'as:<audio scene id>', 'mu:<music id>'.

BEGIN;

-- ── Unit comments ─────────────────────────────────────────────────────────────────────
COMMENT ON COLUMN public.credits.balance IS
  'ENG-1142: EXTRA usage in US cents (bought or converted). The weekly allowance lives in usage_allowances. Moved only by usage_take / usage_give_back / add_credits.';
COMMENT ON COLUMN public.credit_transactions.amount IS
  'ENG-1142: US cents of usage (negative = taken, positive = given back or bought). Rows created before usage_conversions(eng-1142-credits-x15).ran_at are old credits.';
COMMENT ON COLUMN public.credit_transactions.balance_after IS
  'ENG-1142: total usage left after this row, in US cents (weekly allowance left + extra usage).';
COMMENT ON COLUMN public.ai_video_generations.credit_cost IS
  'ENG-1142: usage charged for this video, in US cents (settled down by token reconciles).';

-- New rows never start with a free balance (the old 30-credit grant is gone).
ALTER TABLE public.credits ALTER COLUMN balance SET DEFAULT 0;

-- Ceiling: 10,000,000 cents = $100k of extra usage.
ALTER TABLE public.credits DROP CONSTRAINT IF EXISTS credits_balance_ceiling;
ALTER TABLE public.credits ADD CONSTRAINT credits_balance_ceiling CHECK (balance <= 10000000);

-- ── Weekly allowance ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.usage_allowances (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'none'
    CHECK (plan IN ('none', 'free', 'creator', 'editor', 'producer', 'publisher')),
  weekly_limit_cents integer NOT NULL DEFAULT 0 CHECK (weekly_limit_cents >= 0),
  anchor_at timestamptz NOT NULL DEFAULT now(),
  period_start timestamptz NOT NULL DEFAULT now(),
  used_cents integer NOT NULL DEFAULT 0 CHECK (used_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_start >= anchor_at)
);

COMMENT ON TABLE public.usage_allowances IS
  'ENG-1142: one row per publisher. Weekly usage allowance in US cents. A week is a 7-day window counted from anchor_at; it rolls lazily (used_cents back to 0, no rollover) on the next read or charge. Written only by SECURITY DEFINER functions.';

ALTER TABLE public.usage_allowances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.usage_allowances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.usage_allowances TO authenticated;
GRANT ALL ON TABLE public.usage_allowances TO service_role;

DROP POLICY IF EXISTS "Users can read own usage allowance" ON public.usage_allowances;
CREATE POLICY "Users can read own usage allowance" ON public.usage_allowances
  FOR SELECT TO authenticated USING (publisher_id = auth.uid());

-- ── Where each charge came from ──────────────────────────────────────────────────────
-- One row per (publisher, charge ref, window). Service role only; never shipped to browsers.
CREATE TABLE IF NOT EXISTS public.usage_charges (
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 200),
  period_start timestamptz NOT NULL,
  weekly_cents integer NOT NULL DEFAULT 0 CHECK (weekly_cents >= 0),
  extra_cents integer NOT NULL DEFAULT 0 CHECK (extra_cents >= 0),
  returned_weekly integer NOT NULL DEFAULT 0 CHECK (returned_weekly >= 0),
  expired_weekly integer NOT NULL DEFAULT 0 CHECK (expired_weekly >= 0),
  returned_extra integer NOT NULL DEFAULT 0 CHECK (returned_extra >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, ref, period_start),
  CHECK (returned_weekly + expired_weekly <= weekly_cents),
  CHECK (returned_extra <= extra_cents)
);
COMMENT ON TABLE public.usage_charges IS
  'ENG-1142: the weekly/extra split of every usage charge, by charge ref, so a refund returns to the bucket it came from. A weekly part refunded after its window ended is expired (dropped), never moved into extra usage.';
ALTER TABLE public.usage_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.usage_charges FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.usage_charges TO service_role;

-- One row per one-off conversion. Migration 20261007_03 inserts it in the same transaction as
-- the conversion, so the primary key makes a second conversion impossible.
CREATE TABLE IF NOT EXISTS public.usage_conversions (
  id text PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now(),
  converted_publishers integer NOT NULL DEFAULT 0,
  converted_cents bigint NOT NULL DEFAULT 0,
  note text
);
COMMENT ON TABLE public.usage_conversions IS
  'ENG-1142: run marker for one-off usage conversions (the old-credit ×15 conversion in migration 20261007_03). Service role only.';
ALTER TABLE public.usage_conversions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.usage_conversions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.usage_conversions TO service_role;

-- Plan → weekly limit in cents. Mirrors PLAN_WEEKLY_LIMIT_CENTS in src/lib/usage/prices.ts.
CREATE OR REPLACE FUNCTION public.usage_plan_limit_cents(p_plan text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT CASE p_plan
    WHEN 'free' THEN 100
    WHEN 'creator' THEN 375
    WHEN 'editor' THEN 1025
    WHEN 'producer' THEN 2150
    WHEN 'publisher' THEN 6900
    ELSE 0
  END
$function$;

-- Start of the 7-day window that contains p_now, counted from p_anchor. A week is exactly
-- 604,800 seconds (no calendar/DST arithmetic, so the function is truly IMMUTABLE).
CREATE OR REPLACE FUNCTION public.usage_window_start(p_anchor timestamptz, p_now timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT CASE
    WHEN p_now <= p_anchor THEN p_anchor
    ELSE p_anchor + floor(extract(epoch FROM (p_now - p_anchor)) / 604800)::bigint * interval '604800 seconds'
  END
$function$;

-- Create the credits row (0 extra) and the allowance row if missing. A new allowance is
-- 'free' (100 cents/week) only for a confirmed email, otherwise 'none' (0). An existing
-- 'none' row is lifted to 'free' once the email is confirmed. A paid plan is never touched.
-- Takes the credits row lock (lock order everywhere: credits row, then allowance row).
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
     WHERE a.publisher_id = p_publisher_id AND a.plan = 'none';
  END IF;

  SELECT * INTO v_row FROM public.usage_allowances WHERE publisher_id = p_publisher_id;
  RETURN v_row;
END;
$function$;

-- Usage left right now (weekly left + extra), without changing anything.
CREATE OR REPLACE FUNCTION public.usage_remaining(p_publisher_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_balance integer;
  v_allowance public.usage_allowances%ROWTYPE;
  v_weekly_left integer := 0;
BEGIN
  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
  SELECT * INTO v_allowance FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id;
  IF FOUND THEN
    IF now() >= v_allowance.period_start + interval '604800 seconds' THEN
      v_weekly_left := v_allowance.weekly_limit_cents;
    ELSE
      v_weekly_left := greatest(0, v_allowance.weekly_limit_cents - v_allowance.used_cents);
    END IF;
  END IF;
  RETURN v_weekly_left + greatest(0, COALESCE(v_balance, 0));
END;
$function$;

-- Lock both rows and roll the window if a week has passed. Internal helper.
-- (Return shape changed during review: drop any earlier version first.)
DROP FUNCTION IF EXISTS public.usage_lock_and_roll(uuid);
CREATE FUNCTION public.usage_lock_and_roll(p_publisher_id uuid)
RETURNS TABLE (balance integer, weekly_left integer, staff boolean, period_start timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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
  staff := public.is_staff(p_publisher_id);
  period_start := v_allowance.period_start;
  RETURN NEXT;
END;
$function$;

-- The first of p_refs that has a recorded charge for this publisher, else NULL.
CREATE OR REPLACE FUNCTION public.usage_pick_ref(p_publisher_id uuid, p_refs text[])
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT r.ref
    FROM unnest(p_refs) WITH ORDINALITY AS r(ref, ord)
   WHERE r.ref IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.usage_charges AS u WHERE u.publisher_id = p_publisher_id AND u.ref = r.ref)
   ORDER BY r.ord
   LIMIT 1
$function$;

-- Take p_amount cents (see the header for the contract).
DROP FUNCTION IF EXISTS public.usage_take(uuid, integer);
CREATE OR REPLACE FUNCTION public.usage_take(p_publisher_id uuid, p_amount integer, p_ref text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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

-- Give p_amount cents back to the buckets they came from (see the header for the contract).
DROP FUNCTION IF EXISTS public.usage_give_back(uuid, integer);
CREATE OR REPLACE FUNCTION public.usage_give_back(p_publisher_id uuid, p_amount integer, p_ref text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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

-- Give back part of a recorded hold once (exact-cost settle). The hold is found by its charge
-- ref (p_usage_ref, else 'mr:<media request>', else 'dd:<dedupe>'). Refuses any amount above
-- the hold's unreturned remainder. Returns the usage left, or -1 when already settled.
DROP FUNCTION IF EXISTS public.refund_usage_difference(uuid, text, integer, text, uuid);
CREATE OR REPLACE FUNCTION public.refund_usage_difference(
  p_publisher_id uuid,
  p_dedupe_id text,
  p_amount integer,
  p_description text DEFAULT 'Unused usage returned',
  p_media_request_id uuid DEFAULT NULL,
  p_usage_ref text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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

  IF NOT public.is_staff(p_publisher_id) THEN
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

-- Everything /api/credits shows. Creates missing rows and rolls the window.
CREATE OR REPLACE FUNCTION public.usage_summary(p_publisher_id uuid)
RETURNS TABLE (
  plan text,
  weekly_limit_cents integer,
  used_cents integer,
  period_start timestamptz,
  resets_at timestamptz,
  extra_cents integer,
  is_staff boolean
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
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_usage_allowance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_usage_allowance(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.usage_remaining(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_remaining(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.usage_lock_and_roll(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_lock_and_roll(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.usage_pick_ref(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_pick_ref(uuid, text[]) TO service_role;
REVOKE ALL ON FUNCTION public.usage_take(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_take(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.usage_give_back(uuid, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_give_back(uuid, integer, text) TO service_role;
REVOKE ALL ON FUNCTION public.refund_usage_difference(uuid, text, integer, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_usage_difference(uuid, text, integer, text, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION public.usage_summary(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_summary(uuid) TO service_role;

COMMIT;
