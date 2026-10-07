-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║  DO NOT APPLY TO PRODUCTION BEFORE THE ENG-1142 PROMOTION.                           ║
-- ║  At promotion, in ONE psql session, right before the deploy:                         ║
-- ║      SET a47.weekly_limits_switch = 'on';                                            ║
-- ║      \i supabase/migrations/20261007_02_usage_allowances.sql                         ║
-- ║      \i supabase/migrations/20261007_03_usage_rpcs_in_cents.sql                      ║
-- ║  The old-credit ×15 conversion runs INSIDE this migration (end of file). Without the ║
-- ║  setting it refuses to run on a database that has balances or in-flight charges.     ║
-- ║  It runs at most once (usage_conversions marker); re-applying the file is safe.      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ENG-1142 (a). Every credit-moving RPC now moves US cents of usage through
-- usage_take / usage_give_back (20261007_02). Nothing here touches credits.balance directly
-- except add_credits (a purchase is extra usage, it must not lower this week's used cents).
--
-- Kept EXACTLY: every idempotency guard, every lock, every return-code contract
-- (-1 = already processed; insufficient usage raises 'Insufficient credits' where it did
-- before), every terminal-state check. The integer returned as "balance" is now the usage
-- left (weekly allowance left + extra usage), in cents.
--
-- Pinned prices move to cents (the SQL stays authoritative for them):
--   voice clone 5 → 75 · Seedream edit 1 → 22 · layers reserve 5 → 55 (5 large layers at
--   11 cents; small layers 6 cents; a settle is clamped to the hold) · sound scene
--   greatest(1, ceil(s/30)) → 1 cent a second (min 1) · music clip 1 → 10, full 2 → 20.
-- Every take/give-back carries a charge ref (see 20261007_02) so refunds return to the bucket
-- the charge came from.
-- The CHECKs accept the legacy values too, so rows made before the switch stay valid.

BEGIN;

-- ── Widen the pinned-amount CHECKs ───────────────────────────────────────────────────
-- Constraint names were generated from inline CHECKs; drop by definition so a differently
-- named copy on another database cannot survive and refuse the new prices.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
      FROM pg_constraint AS c
     WHERE c.contype = 'c'
       AND c.connamespace = 'public'::regnamespace
       AND (
         (c.conrelid = 'public.voice_clone_billing'::regclass AND pg_get_constraintdef(c.oid) ~ '\(amount = 5\)')
         OR (c.conrelid = 'public.seedream_image_edit_billing'::regclass AND pg_get_constraintdef(c.oid) ~ '(reserved_credits|credits_charged)')
         OR (c.conrelid = 'public.image_layer_billing'::regclass AND pg_get_constraintdef(c.oid) ~ '(reserved_credits|credits_charged)')
         OR (c.conrelid = 'public.audio_scene_generations'::regclass AND pg_get_constraintdef(c.oid) ~ 'credits_charged'
             AND pg_get_constraintdef(c.oid) !~ 'credits_refunded')
         OR (c.conrelid = 'public.music_generations'::regclass AND pg_get_constraintdef(c.oid) ~ 'credits_charged')
       )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END
$$;

-- Re-runnable: drop the new names too, so applying this file twice is a no-op.
ALTER TABLE public.voice_clone_billing DROP CONSTRAINT IF EXISTS voice_clone_billing_amount_check;
ALTER TABLE public.seedream_image_edit_billing
  DROP CONSTRAINT IF EXISTS seedream_image_edit_billing_reserved_credits_check,
  DROP CONSTRAINT IF EXISTS seedream_image_edit_billing_credits_charged_check;
ALTER TABLE public.image_layer_billing
  DROP CONSTRAINT IF EXISTS image_layer_billing_reserved_credits_check,
  DROP CONSTRAINT IF EXISTS image_layer_billing_credits_charged_check;
ALTER TABLE public.audio_scene_generations DROP CONSTRAINT IF EXISTS audio_scene_generations_credits_charged_check;
ALTER TABLE public.music_generations DROP CONSTRAINT IF EXISTS music_generations_check2;

ALTER TABLE public.voice_clone_billing
  ADD CONSTRAINT voice_clone_billing_amount_check CHECK (amount IN (5, 75));  -- legacy 5 ×15 = 75
ALTER TABLE public.voice_clone_billing ALTER COLUMN amount SET DEFAULT 75;

ALTER TABLE public.seedream_image_edit_billing
  ADD CONSTRAINT seedream_image_edit_billing_reserved_credits_check CHECK (reserved_credits IN (1, 15, 22)),  -- 15 = a converted legacy hold
  ADD CONSTRAINT seedream_image_edit_billing_credits_charged_check
    CHECK (credits_charged IN (0, 1, 15, 22) AND credits_charged <= reserved_credits);
ALTER TABLE public.seedream_image_edit_billing ALTER COLUMN reserved_credits SET DEFAULT 22;

ALTER TABLE public.image_layer_billing
  ADD CONSTRAINT image_layer_billing_reserved_credits_check CHECK (reserved_credits IN (5, 30, 55, 75)),  -- 55 = five large layers at 11¢; 75 = converted legacy hold
  ADD CONSTRAINT image_layer_billing_credits_charged_check
    CHECK (credits_charged >= 0 AND credits_charged <= reserved_credits);
ALTER TABLE public.image_layer_billing ALTER COLUMN reserved_credits SET DEFAULT 30;

ALTER TABLE public.audio_scene_generations
  ADD CONSTRAINT audio_scene_generations_credits_charged_check CHECK (
    credits_charged BETWEEN 1 AND 120
    AND (
      credits_charged::numeric = greatest(1, requested_duration_sec)::numeric
      OR credits_charged::numeric = greatest(1::numeric, ceil(requested_duration_sec::numeric / 30.0))
      OR credits_charged::numeric = 15 * greatest(1::numeric, ceil(requested_duration_sec::numeric / 30.0))
    )
  );

ALTER TABLE public.music_generations
  ADD CONSTRAINT music_generations_check2 CHECK (
    (length = 'clip' AND model = 'lyria-3-clip-preview' AND credits_charged IN (1, 10, 15))
    OR (length = 'full' AND model = 'lyria-3.5' AND credits_charged IN (2, 20, 30))
  );

COMMENT ON COLUMN public.voice_clone_billing.amount IS 'ENG-1142: usage held for one voice clone, US cents (75; legacy rows 5 credits).';
COMMENT ON COLUMN public.seedream_image_edit_billing.reserved_credits IS 'ENG-1142: usage held for one Seedream edit, US cents (22; legacy rows 1 credit).';
COMMENT ON COLUMN public.image_layer_billing.reserved_credits IS 'ENG-1142: usage held for one layer split, US cents (55 = five large layers at 11 cents; legacy rows 5 credits, 75 once converted).';
COMMENT ON COLUMN public.audio_scene_generations.credits_charged IS 'ENG-1142: US cents of usage, 1 cent a second (legacy rows: credits).';
COMMENT ON COLUMN public.music_generations.credits_charged IS 'ENG-1142: US cents of usage, clip 10 / full 20 (legacy rows: credits 1 / 2).';

-- ── Generic charge / refund RPCs ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.deduct_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video generation'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_dedupe_id uuid DEFAULT NULL::uuid,
  p_media_request_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  PERFORM public.ensure_usage_allowance(p_publisher_id);
  PERFORM 1 FROM public.credits WHERE publisher_id = p_publisher_id FOR UPDATE;
  IF p_dedupe_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.credit_transactions
    WHERE publisher_id = p_publisher_id AND type = 'deduction' AND dedupe_id = p_dedupe_id
  ) THEN RETURN -1; END IF;

  -- Charge ref: the media request, else the dedupe id, else the run. Refunds derive the same ref.
  v_total := public.usage_take(p_publisher_id, p_amount, COALESCE(
    'mr:' || p_media_request_id::text, 'dd:' || p_dedupe_id::text, 'run:' || p_related_id::text));
  IF v_total = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'deduction', -p_amount, p_description, p_related_id, p_dedupe_id, p_media_request_id, v_total
  );
  RETURN v_total;
END;
$function$;

DROP FUNCTION IF EXISTS public.refund_credits(uuid, integer, text, uuid, uuid, uuid);
CREATE OR REPLACE FUNCTION public.refund_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video refund'::text,
  p_related_id uuid DEFAULT NULL::uuid,
  p_video_gen_id uuid DEFAULT NULL::uuid,
  p_media_request_id uuid DEFAULT NULL::uuid,
  -- The charge ref the deduction used ('dd:<dedupe id>' for a charge with no media request).
  p_usage_ref text DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer; v_row_request_id uuid; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_video_gen_id IS NOT NULL THEN
    UPDATE public.ai_video_generations
      SET credits_refunded = true
      WHERE id = p_video_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id
      RETURNING media_request_id INTO v_row_request_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;
  -- A generation's stored request is authoritative. p_media_request_id is only
  -- for refunds made before a generation row exists (for example, a batch insert
  -- failure), so it must not relink a generation-specific refund.
  v_media_request_id := COALESCE(v_row_request_id, p_media_request_id);

  v_total := public.usage_give_back(p_publisher_id, p_amount, COALESCE(
    public.usage_pick_ref(p_publisher_id, ARRAY[
      p_usage_ref, 'mr:' || v_media_request_id::text, 'dd:' || p_video_gen_id::text, 'run:' || p_related_id::text]),
    p_usage_ref));

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, p_related_id, v_media_request_id, v_total
  );
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_image_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Image refund'::text,
  p_image_gen_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_image_gen_id IS NOT NULL THEN
    UPDATE public.ai_image_generations
      SET credits_refunded = true
      WHERE id = p_image_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id
      RETURNING media_request_id INTO v_media_request_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  v_total := public.usage_give_back(p_publisher_id, p_amount, public.usage_pick_ref(p_publisher_id, ARRAY[
    'mr:' || v_media_request_id::text, 'dd:' || p_image_gen_id::text]));

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, NULL, v_media_request_id, v_total
  );
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_ai_video_credits(
  p_publisher_id uuid,
  p_video_gen_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Video usage adjustment'::text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer; v_media_request_id uuid;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_video_gen_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.credit_transactions WHERE dedupe_id = p_video_gen_id AND type = 'refund'
  ) THEN RETURN -1; END IF;

  UPDATE public.ai_video_generations
    SET credit_cost = credit_cost - p_amount
    WHERE id = p_video_gen_id AND publisher_id = p_publisher_id AND credit_cost >= p_amount
    RETURNING media_request_id INTO v_media_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Generation credit cost cannot be adjusted'; END IF;

  v_total := public.usage_give_back(p_publisher_id, p_amount, public.usage_pick_ref(p_publisher_id, ARRAY[
    'mr:' || v_media_request_id::text, 'dd:' || p_video_gen_id::text]));

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id, 'refund', p_amount, p_description, NULL, p_video_gen_id, v_media_request_id, v_total
  );
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.return_seedance_overflow_to_byteplus(
  p_publisher_id uuid,
  p_video_gen_id uuid,
  p_amount integer
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_total integer;
  v_media_request_id uuid;
  v_dedupe uuid;
BEGIN
  IF p_publisher_id IS NULL
     OR p_video_gen_id IS NULL
     OR p_amount IS NULL
     OR p_amount < 1 THEN
    RAISE EXCEPTION 'invalid overflow return' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_video_gen_id::text, 0));

  v_dedupe := md5('seedance-overflow-return:' || p_video_gen_id::text)::uuid;

  UPDATE public.ai_video_generations
     SET provider = 'byteplus',
         credit_cost = credit_cost - p_amount
   WHERE id = p_video_gen_id
     AND publisher_id = p_publisher_id
     AND status = 'pending'
     AND provider = 'higgsfield'
     AND external_task_id IS NULL
     AND credit_cost >= p_amount
  RETURNING media_request_id INTO v_media_request_id;

  IF NOT FOUND THEN
    RETURN -1;
  END IF;

  v_total := public.usage_give_back(p_publisher_id, p_amount, public.usage_pick_ref(p_publisher_id, ARRAY[
    'mr:' || v_media_request_id::text, 'dd:' || p_video_gen_id::text]));

  INSERT INTO public.credit_transactions (
    publisher_id, type, amount, description, related_run_id, dedupe_id, media_request_id, balance_after
  ) VALUES (
    p_publisher_id,
    'refund',
    p_amount,
    'AI Video overflow return — BytePlus slot freed — ' || p_amount || ' cents',
    NULL,
    v_dedupe,
    v_media_request_id,
    v_total
  );

  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_voice_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Voice refund'::text,
  p_voice_gen_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  -- Atomic idempotency: scoped to publisher to prevent cross-user flips
  IF p_voice_gen_id IS NOT NULL THEN
    UPDATE public.ai_voice_generations
    SET credits_refunded = true
    WHERE id = p_voice_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  v_total := public.usage_give_back(p_publisher_id, p_amount, public.usage_pick_ref(p_publisher_id, ARRAY[
    'dd:' || p_voice_gen_id::text]));

  -- related_run_id intentionally NULL (FK to runs; voice generations are not runs)
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_total);
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_avatar_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'AI Avatar refund'::text,
  p_avatar_gen_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  -- Atomic idempotency: scope to publisher to prevent cross-user flips
  IF p_avatar_gen_id IS NOT NULL THEN
    UPDATE public.ai_avatar_generations
    SET credits_refunded = true
    WHERE id = p_avatar_gen_id AND credits_refunded = false AND publisher_id = p_publisher_id;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;

  v_total := public.usage_give_back(p_publisher_id, p_amount, public.usage_pick_ref(p_publisher_id, ARRAY[
    'dd:' || p_avatar_gen_id::text]));

  -- related_run_id intentionally NULL (FK to runs; avatars are not runs)
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_total);
  RETURN v_total;
END;
$function$;

-- Legacy one-unit RPCs (kept callable; the unit is now one cent).
CREATE OR REPLACE FUNCTION public.deduct_credit(
  p_publisher_id uuid,
  p_run_id uuid DEFAULT NULL::uuid,
  p_description text DEFAULT 'Content generation'::text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer;
BEGIN
  v_total := public.usage_take(p_publisher_id, 1, 'run:' || p_run_id::text);
  IF v_total = -2 THEN
    RAISE EXCEPTION 'Insufficient credits' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'deduction', -1, p_description, p_run_id, v_total);
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_credit(
  p_publisher_id uuid,
  p_run_id uuid DEFAULT NULL::uuid,
  p_description text DEFAULT 'Generation failed - refund'::text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_total integer;
BEGIN
  v_total := public.usage_give_back(p_publisher_id, 1, 'run:' || p_run_id::text);
  INSERT INTO public.credit_transactions (publisher_id, type, amount, description, related_run_id, balance_after)
  VALUES (p_publisher_id, 'refund', 1, p_description, p_run_id, v_total);
  RETURN v_total;
END;
$function$;

-- Stripe purchase → EXTRA usage (cents). Keeps the stripe_payment_id idempotency exactly.
-- Not routed through usage_give_back: a purchase must not lower this week's used cents.
CREATE OR REPLACE FUNCTION public.add_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text,
  p_stripe_payment_id text
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_existing_id uuid;
  v_total integer;
BEGIN
  -- Guard: prevent zero or negative amounts
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be positive';
  END IF;

  -- Lock FIRST (creates the credits + allowance rows when missing and takes the credits row
  -- lock), so two concurrent webhooks for one publisher serialise before the check.
  PERFORM public.ensure_usage_allowance(p_publisher_id);

  -- Idempotency: return -1 if this payment was already credited.
  SELECT id INTO v_existing_id
    FROM public.credit_transactions
    WHERE stripe_payment_id = p_stripe_payment_id;
  IF FOUND THEN
    RETURN -1;
  END IF;

  -- The update and the ledger row commit or roll back TOGETHER: a unique violation (a webhook for
  -- another publisher row racing on the same payment id) undoes the balance change too.
  BEGIN
    UPDATE public.credits
      SET balance = balance + p_amount,
          updated_at = now()
      WHERE publisher_id = p_publisher_id;
    v_total := public.usage_remaining(p_publisher_id);
    INSERT INTO public.credit_transactions (
      publisher_id, type, amount, description,
      stripe_payment_id, balance_after
    ) VALUES (
      p_publisher_id, 'purchase', p_amount, p_description,
      p_stripe_payment_id, v_total
    );
  EXCEPTION WHEN unique_violation THEN
    RETURN -1;
  END;

  RETURN v_total;
END;
$function$;

-- ── Voice clone (75 cents) ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.reserve_voice_clone_credits(p_clone_id uuid, p_publisher_id uuid)
RETURNS TABLE(billing_id uuid, outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_active integer;
  v_amount constant integer := 75;
BEGIN
  SELECT * INTO v_clone
    FROM public.cloned_voices
   WHERE id = p_clone_id
   FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Voice clone not found or not owned';
  END IF;

  IF v_clone.voice_clone_billing_id IS NOT NULL THEN
    SELECT * INTO v_billing
      FROM public.voice_clone_billing
     WHERE id = v_clone.voice_clone_billing_id
       AND clone_id = p_clone_id
       AND publisher_id = p_publisher_id
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;
    billing_id := v_billing.id;
    outcome := v_billing.status;
    balance := public.usage_remaining(p_publisher_id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_clone.status <> 'registering' THEN
    RAISE EXCEPTION 'Voice clone is not reservable';
  END IF;

  -- Taken first so 'Insufficient credits' still wins over the active-reservation cap;
  -- a later RAISE rolls the take back with the rest of the transaction.
  v_balance := public.usage_take(p_publisher_id, v_amount, 'vc:' || v_billing_id::text);
  IF v_balance = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  SELECT count(*)::integer INTO v_active
    FROM public.voice_clone_billing AS vcb
   WHERE vcb.publisher_id = p_publisher_id
     AND vcb.status IN ('reserved', 'reconciliation_required');
  IF v_active >= 2 THEN RAISE EXCEPTION 'Too many active voice clone reservations'; END IF;

  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (v_transaction_id, p_publisher_id, 'reservation', -v_amount,
     'Temporary voice clone credit reservation', NULL, v_billing_id, v_balance);

  INSERT INTO public.voice_clone_billing
    (id, clone_id, publisher_id, preferred_name, amount, status, reservation_transaction_id)
  VALUES
    (v_billing_id, p_clone_id, p_publisher_id, v_clone.preferred_name, v_amount, 'reserved', v_transaction_id);

  UPDATE public.cloned_voices
     SET voice_clone_billing_id = v_billing_id,
         updated_at = now()
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;

  INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
  VALUES (v_billing_id, 'reserved');

  billing_id := v_billing_id;
  outcome := 'reserved';
  balance := v_balance;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.commit_voice_clone_charge(p_clone_id uuid, p_publisher_id uuid)
RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_balance integer;
BEGIN
  SELECT * INTO v_clone FROM public.cloned_voices WHERE id = p_clone_id FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN RAISE EXCEPTION 'Voice clone not found or not owned'; END IF;
  IF v_clone.voice_clone_billing_id IS NULL THEN RAISE EXCEPTION 'Voice clone reservation not found'; END IF;
  SELECT * INTO v_billing FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id AND clone_id = p_clone_id AND publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;
  v_balance := public.usage_remaining(p_publisher_id);
  IF v_billing.status = 'charged' AND v_clone.status = 'ready' THEN outcome := 'charged'; balance := v_balance; RETURN NEXT; RETURN; END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Voice clone reservation is not chargeable'; END IF;
  IF v_clone.dashscope_voice_id IS NULL OR v_clone.error_message <> 'provider_registration_succeeded'
     OR v_clone.status NOT IN ('registering', 'failed')
     OR (v_clone.provider_adapter = 'qwen_audio' AND v_clone.provider_status IS DISTINCT FROM 'ok') THEN
    RAISE EXCEPTION 'Provider acceptance is not durably recorded';
  END IF;
  UPDATE public.credit_transactions SET type = 'deduction', description = 'Voice clone creation'
   WHERE id = v_billing.reservation_transaction_id AND publisher_id = p_publisher_id AND type = 'reservation'
     AND amount = -v_billing.amount AND dedupe_id = v_billing.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone reservation transaction is missing'; END IF;
  UPDATE public.voice_clone_billing SET status = 'charged', provider_outcome = 'accepted', charged_at = now(), updated_at = now(),
    recovery_claim_token = NULL, recovery_claimed_at = NULL WHERE id = v_billing.id;
  UPDATE public.cloned_voices SET status = 'ready', credits_charged = v_billing.amount, credits_refunded = false,
    error_code = NULL, error_message = NULL, updated_at = now() WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type) VALUES (v_billing.id, 'charged');
  outcome := 'charged'; balance := v_balance; RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_voice_clone_reservation(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_error_code text DEFAULT 'provider'::text,
  p_error_message text DEFAULT 'voice_clone_creation_failed'::text,
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_balance integer;
  v_release_id uuid := gen_random_uuid();
BEGIN
  IF p_error_code NOT IN ('validation', 'provider', 'timeout', 'insufficient_credits') THEN
    RAISE EXCEPTION 'Invalid voice clone error code';
  END IF;
  SELECT * INTO v_clone FROM public.cloned_voices WHERE id = p_clone_id FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Voice clone not found or not owned';
  END IF;
  IF v_clone.voice_clone_billing_id IS NULL THEN RAISE EXCEPTION 'Voice clone reservation not found'; END IF;
  SELECT * INTO v_billing
    FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id
     AND clone_id = p_clone_id AND publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;

  IF v_billing.status = 'released' THEN
    outcome := 'released'; balance := public.usage_remaining(p_publisher_id); RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status = 'reconciliation_required' THEN
    RAISE EXCEPTION 'Unknown provider outcome cannot be auto-released';
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Voice clone reservation is not releasable'; END IF;

  v_balance := public.usage_give_back(p_publisher_id, v_billing.amount, 'vc:' || v_billing.id::text);

  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (v_release_id, p_publisher_id, 'reservation_release', v_billing.amount,
     'Voice clone credit reservation released', NULL, v_billing.id, v_balance);
  UPDATE public.voice_clone_billing
     SET status = 'released', provider_outcome = COALESCE(provider_outcome, 'rejected'),
         release_transaction_id = v_release_id, released_at = now(), updated_at = now(),
         recovery_claim_token = NULL, recovery_claimed_at = NULL
   WHERE id = v_billing.id;
  UPDATE public.cloned_voices
     SET status = 'failed', credits_charged = 0, credits_refunded = false,
         error_code = p_error_code, error_message = p_error_message, updated_at = now()
         , dashscope_voice_id = CASE WHEN p_cleanup_complete THEN NULL ELSE dashscope_voice_id END
         , ref_audio_path = CASE WHEN p_cleanup_complete THEN NULL ELSE ref_audio_path END
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type, details)
  VALUES (v_billing.id, 'released', jsonb_build_object('error_code', p_error_code));

  outcome := 'released'; balance := v_balance; RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_voice_clone_reconciliation(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_resolution text,
  p_claim_token uuid,
  p_provider_voice_id text DEFAULT NULL::text,
  p_provider_model text DEFAULT NULL::text,
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_release_id uuid := gen_random_uuid();
  v_voice_id text;
BEGIN
  IF p_resolution NOT IN ('success', 'absence') THEN RAISE EXCEPTION 'Invalid voice clone reconciliation resolution'; END IF;
  SELECT * INTO v_clone FROM public.cloned_voices WHERE id = p_clone_id FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN RAISE EXCEPTION 'Voice clone not found or not owned'; END IF;
  SELECT * INTO v_billing
    FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id
     AND clone_id = p_clone_id
     AND publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;

  IF v_billing.resolution_claim_token <> p_claim_token THEN
    RAISE EXCEPTION 'Voice clone reconciliation claim token is stale';
  END IF;
  IF v_billing.status IN ('charged', 'released') THEN
    IF (v_billing.status = 'charged' AND p_resolution <> 'success')
       OR (v_billing.status = 'released' AND p_resolution <> 'absence') THEN
      RAISE EXCEPTION 'Voice clone reconciliation resolution does not match terminal state';
    END IF;
    balance := public.usage_remaining(p_publisher_id);
    outcome := v_billing.status;
    RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reconciliation_required'
     OR v_billing.resolution_claimed_at IS NULL THEN
    RAISE EXCEPTION 'Voice clone reconciliation claim is not current';
  END IF;

  PERFORM public.ensure_usage_allowance(p_publisher_id);
  PERFORM 1 FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;

  IF p_resolution = 'success' THEN
    v_voice_id := COALESCE(p_provider_voice_id, v_clone.dashscope_voice_id);
    IF v_voice_id IS NULL OR btrim(v_voice_id) = '' THEN RAISE EXCEPTION 'Confirmed provider voice id is required'; END IF;
    UPDATE public.credit_transactions
       SET type = 'deduction', description = 'Voice clone creation'
     WHERE id = v_billing.reservation_transaction_id
       AND publisher_id = p_publisher_id
       AND type = 'reservation'
       AND amount = -v_billing.amount
       AND dedupe_id = v_billing.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone reservation transaction is missing'; END IF;
    UPDATE public.voice_clone_billing
       SET status = 'charged', provider_outcome = 'accepted', charged_at = now(), updated_at = now(),
           resolution_claimed_at = NULL
     WHERE id = v_billing.id;
    UPDATE public.cloned_voices
       SET status = 'ready', dashscope_voice_id = v_voice_id,
           dashscope_model = COALESCE(p_provider_model, dashscope_model),
           credits_charged = v_billing.amount, credits_refunded = false,
           error_code = NULL, error_message = NULL, updated_at = now()
     WHERE id = p_clone_id AND publisher_id = p_publisher_id;
    INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
    VALUES (v_billing.id, 'reconciliation_resolved_success');
    balance := public.usage_remaining(p_publisher_id);
    outcome := 'charged';
  ELSE
    balance := public.usage_give_back(p_publisher_id, v_billing.amount, 'vc:' || v_billing.id::text);
    INSERT INTO public.credit_transactions
      (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
    VALUES
      (v_release_id, p_publisher_id, 'reservation_release', v_billing.amount,
       'Voice clone reconciliation confirmed provider absence', NULL, v_billing.id, balance);
    UPDATE public.voice_clone_billing
       SET status = 'released', provider_outcome = 'rejected',
           release_transaction_id = v_release_id, released_at = now(), updated_at = now(),
           resolution_claimed_at = NULL
     WHERE id = v_billing.id;
    UPDATE public.cloned_voices
       SET status = 'failed', credits_charged = 0, credits_refunded = false,
           error_code = 'provider', error_message = 'provider_absence_confirmed', updated_at = now(),
           dashscope_voice_id = CASE WHEN p_cleanup_complete THEN NULL ELSE dashscope_voice_id END,
           ref_audio_path = CASE WHEN p_cleanup_complete THEN NULL ELSE ref_audio_path END
     WHERE id = p_clone_id AND publisher_id = p_publisher_id;
    INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
    VALUES (v_billing.id, 'reconciliation_resolved_absence');
    outcome := 'released';
  END IF;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_clone_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'Voice clone refund'::text,
  p_clone_id uuid DEFAULT NULL::uuid
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_total integer;
  v_refund_id uuid := gen_random_uuid();
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_clone_id IS NULL THEN RAISE EXCEPTION 'Clone id is required'; END IF;
  SELECT * INTO v_clone
    FROM public.cloned_voices
   WHERE id = p_clone_id
   FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id
     OR v_clone.status <> 'failed' OR v_clone.voice_clone_billing_id IS NULL THEN
    RETURN -1;
  END IF;
  SELECT * INTO v_billing
    FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id
     AND clone_id = p_clone_id AND publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND OR v_billing.status <> 'charged' THEN RETURN -1; END IF;

  -- The ledger's own amount is refunded, never the caller's.
  v_total := public.usage_give_back(p_publisher_id, v_billing.amount, 'vc:' || v_billing.id::text);
  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (v_refund_id, p_publisher_id, 'refund', v_billing.amount, p_description,
     NULL, v_billing.id, v_total);
  UPDATE public.voice_clone_billing
     SET status = 'refunded', refund_transaction_id = v_refund_id,
         refunded_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.cloned_voices
     SET credits_refunded = true, updated_at = now()
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
  VALUES (v_billing.id, 'refunded');
  RETURN v_total;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_qwen_audio_voice_rejection(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_claim_token uuid,
  p_cleanup_complete boolean
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
BEGIN
  SELECT cv.* INTO v_clone
    FROM public.cloned_voices AS cv
   WHERE cv.id = p_clone_id
   FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Voice clone not found or not owned';
  END IF;
  SELECT vcb.* INTO v_billing
    FROM public.voice_clone_billing AS vcb
   WHERE vcb.id = v_clone.voice_clone_billing_id
     AND vcb.clone_id = p_clone_id
     AND vcb.publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;
  IF v_billing.recovery_claim_token <> p_claim_token THEN
    RAISE EXCEPTION 'Qwen-Audio rejection cleanup claim token is stale';
  END IF;

  IF v_billing.status = 'released'
     AND v_clone.status = 'failed'
     AND v_clone.error_message = 'provider_rejected_sample' THEN
    balance := public.usage_remaining(p_publisher_id);
    outcome := 'released'; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved'
     OR v_billing.recovery_claimed_at IS NULL
     OR v_clone.status <> 'registering'
     OR v_clone.provider_adapter <> 'qwen_audio'
     OR v_clone.provider_status <> 'rejected'
     OR v_clone.error_message <> 'qwen_audio_rejection_cleanup_claimed:' || p_claim_token::text THEN
    RAISE EXCEPTION 'Qwen-Audio rejection cleanup claim is not current';
  END IF;

  IF p_cleanup_complete IS NOT TRUE THEN
    UPDATE public.voice_clone_billing AS vcb
       SET recovery_claimed_at = now(), updated_at = now()
     WHERE vcb.id = v_billing.id;
    UPDATE public.cloned_voices AS cv SET updated_at = now()
     WHERE cv.id = p_clone_id AND cv.publisher_id = p_publisher_id;
    balance := public.usage_remaining(p_publisher_id);
    outcome := 'cleanup_retry'; RETURN NEXT; RETURN;
  END IF;

  SELECT released.outcome, released.balance INTO outcome, balance
    FROM public.release_voice_clone_reservation(
      p_clone_id,
      p_publisher_id,
      'validation',
      'provider_rejected_sample',
      true
    ) AS released;
  -- Keep the completed token as an idempotency receipt for a lost RPC response.
  UPDATE public.voice_clone_billing AS vcb
     SET recovery_claim_token = p_claim_token,
         recovery_claimed_at = NULL,
         updated_at = now()
   WHERE vcb.id = v_billing.id;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_voice_clone_recovery(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_action text,
  p_claim_token uuid,
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
BEGIN
  IF p_action NOT IN ('commit', 'release') THEN RAISE EXCEPTION 'Invalid voice clone recovery action'; END IF;
  SELECT * INTO v_clone FROM public.cloned_voices WHERE id = p_clone_id FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN RAISE EXCEPTION 'Voice clone not found or not owned'; END IF;
  SELECT * INTO v_billing
    FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id
     AND clone_id = p_clone_id
     AND publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;

  IF v_billing.recovery_claim_token <> p_claim_token THEN RAISE EXCEPTION 'Voice clone recovery claim token is stale'; END IF;
  IF v_billing.status IN ('charged', 'released') THEN
    IF (v_billing.status = 'charged' AND p_action <> 'commit')
       OR (v_billing.status = 'released' AND p_action <> 'release') THEN
      RAISE EXCEPTION 'Voice clone recovery action does not match terminal state';
    END IF;
    balance := public.usage_remaining(p_publisher_id);
    outcome := v_billing.status;
    RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved'
     OR v_billing.recovery_claimed_at IS NULL
     OR v_clone.status <> 'failed'
     OR v_clone.error_message <> 'voice_clone_reaper_claimed:' || p_action || ':' || p_claim_token::text THEN
    RAISE EXCEPTION 'Voice clone recovery claim is not current';
  END IF;

  IF p_action = 'commit' THEN
    IF v_clone.dashscope_voice_id IS NULL
       OR (v_clone.provider_adapter = 'qwen_audio' AND v_clone.provider_status IS DISTINCT FROM 'ok') THEN
      RAISE EXCEPTION 'Provider acceptance is not durably recorded';
    END IF;
    UPDATE public.cloned_voices
       SET error_message = 'provider_registration_succeeded'
     WHERE id = p_clone_id AND publisher_id = p_publisher_id;
    SELECT c.outcome, c.balance INTO outcome, balance
      FROM public.commit_voice_clone_charge(p_clone_id, p_publisher_id) AS c;
  ELSE
    SELECT r.outcome, r.balance INTO outcome, balance
      FROM public.release_voice_clone_reservation(
        p_clone_id, p_publisher_id, 'timeout', 'clone_registration_timeout', p_cleanup_complete
      ) AS r;
  END IF;

  UPDATE public.voice_clone_billing
     SET recovery_claim_token = p_claim_token, recovery_claimed_at = NULL, updated_at = now()
   WHERE id = v_billing.id;
  RETURN NEXT;
END;
$function$;

-- ── Seedream layer split (reserve 30 cents = five layers at 6) ───────────────────────
CREATE OR REPLACE FUNCTION public.reserve_image_layer_credits(p_decomposition_id uuid, p_publisher_id uuid)
RETURNS TABLE(billing_id uuid, outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_reserve constant integer := 55;
BEGIN
  SELECT * INTO v_job FROM public.image_layer_decompositions
   WHERE id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND OR v_job.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Layer decomposition not found or not owned';
  END IF;

  IF v_job.billing_id IS NOT NULL THEN
    SELECT * INTO v_billing FROM public.image_layer_billing WHERE id = v_job.billing_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing identity is inconsistent'; END IF;
    billing_id := v_billing.id; outcome := v_billing.status; balance := public.usage_remaining(p_publisher_id);
    RETURN NEXT; RETURN;
  END IF;

  IF v_job.status <> 'queued' THEN RAISE EXCEPTION 'Layer decomposition is not reservable'; END IF;
  v_balance := public.usage_take(p_publisher_id, v_reserve, 'il:' || v_billing_id::text);
  IF v_balance = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, p_publisher_id, 'reservation', -v_reserve,
    'Temporary Seedream layer decomposition reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.image_layer_billing
    (id, decomposition_id, publisher_id, status, reserved_credits, reservation_transaction_id)
  VALUES (v_billing_id, p_decomposition_id, p_publisher_id, 'reserved', v_reserve, v_transaction_id);
  UPDATE public.image_layer_decompositions SET billing_id = v_billing_id, updated_at = now()
   WHERE id = p_decomposition_id;

  billing_id := v_billing_id; outcome := 'reserved'; balance := v_balance;
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_image_layer_credits(
  p_decomposition_id uuid,
  p_claim_token uuid,
  p_credits_charged integer,
  p_provider_item_count integer,
  p_provider_estimated_cost_usd numeric
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_release integer;
  v_charge integer;
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  IF p_credits_charged IS NULL OR p_credits_charged < 1 THEN RAISE EXCEPTION 'Invalid layer charge'; END IF;
  IF p_provider_item_count < 2 OR p_provider_item_count > 17 THEN RAISE EXCEPTION 'Invalid provider item count'; END IF;
  IF p_provider_estimated_cost_usd < 0 THEN RAISE EXCEPTION 'Invalid provider cost'; END IF;

  SELECT * INTO v_billing FROM public.image_layer_billing
   WHERE decomposition_id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing not found'; END IF;
  IF v_billing.status = 'charged' THEN
    outcome := 'charged'; balance := public.usage_remaining(v_billing.publisher_id); RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Layer billing is not settleable'; END IF;

  -- Never above what was held (a hold made before a price change keeps its own cap).
  v_charge := least(p_credits_charged, v_billing.reserved_credits);
  v_release := v_billing.reserved_credits - v_charge;
  IF v_release > 0 THEN
    v_balance := public.usage_give_back(v_billing.publisher_id, v_release, 'il:' || v_billing.id::text);
    INSERT INTO public.credit_transactions
      (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
    VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', v_release,
      'Unused Seedream layer decomposition reservation', NULL, v_billing.id, v_balance);
  ELSE
    v_balance := public.usage_remaining(v_billing.publisher_id);
  END IF;

  UPDATE public.image_layer_billing SET
    credits_charged = v_charge,
    provider_item_count = p_provider_item_count,
    provider_estimated_cost_usd = p_provider_estimated_cost_usd,
    provider_outcome = 'accepted', status = 'charged',
    release_transaction_id = CASE WHEN v_release > 0 THEN v_transaction_id ELSE NULL END,
    settled_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions SET
    status = 'ready', completed_at = now(), updated_at = now()
   WHERE id = p_decomposition_id AND claim_token = p_claim_token AND status IN ('processing', 'persisting');
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition claim was lost'; END IF;
  outcome := 'charged'; balance := v_balance; RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_image_layer_reservation(p_decomposition_id uuid, p_claim_token uuid, p_reason text)
RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_billing public.image_layer_billing%ROWTYPE;
  v_balance integer;
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_billing FROM public.image_layer_billing
   WHERE decomposition_id = p_decomposition_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer billing not found'; END IF;
  IF v_billing.status = 'released' THEN
    outcome := 'released'; balance := public.usage_remaining(v_billing.publisher_id); RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Layer reservation is not releasable'; END IF;

  v_balance := public.usage_give_back(v_billing.publisher_id, v_billing.reserved_credits, 'il:' || v_billing.id::text);
  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', v_billing.reserved_credits,
    left('Seedream layer reservation released: ' || p_reason, 500), NULL, v_billing.id, v_balance);
  UPDATE public.image_layer_billing SET
    credits_charged = 0, provider_item_count = 0, provider_estimated_cost_usd = 0,
    provider_outcome = 'rejected', status = 'released',
    release_transaction_id = v_transaction_id, settled_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions SET
    status = 'failed', error_code = 'provider_rejected', error_message = left(p_reason, 2000),
    completed_at = now(), updated_at = now()
   WHERE id = p_decomposition_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition claim was lost'; END IF;
  outcome := 'released'; balance := v_balance; RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_image_layer_provider_outcome(
  p_decomposition_id uuid,
  p_reconciled_by uuid,
  p_decision text,
  p_evidence text,
  p_credits_charged integer,
  p_provider_item_count integer,
  p_provider_estimated_cost_usd numeric
) RETURNS TABLE(outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.image_layer_decompositions%ROWTYPE;
  v_billing public.image_layer_billing%ROWTYPE;
  v_release integer;
  v_release_transaction_id uuid := gen_random_uuid();
BEGIN
  IF p_decision NOT IN ('provider_rejected', 'provider_accepted', 'inconclusive') THEN
    RAISE EXCEPTION 'Invalid layer reconciliation decision';
  END IF;
  IF p_evidence IS NULL OR char_length(trim(p_evidence)) = 0 OR char_length(p_evidence) > 2000 THEN
    RAISE EXCEPTION 'Layer reconciliation evidence is required';
  END IF;
  IF p_reconciled_by IS NULL OR NOT public.is_staff(p_reconciled_by) THEN
    RAISE EXCEPTION 'Layer reconciliation requires a staff actor';
  END IF;

  SELECT d.* INTO v_job
    FROM public.image_layer_decompositions AS d
   WHERE d.id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Layer decomposition not found'; END IF;

  SELECT b.* INTO v_billing
    FROM public.image_layer_billing AS b
   WHERE b.decomposition_id = p_decomposition_id
   FOR UPDATE;
  IF NOT FOUND OR v_job.billing_id IS DISTINCT FROM v_billing.id THEN
    RAISE EXCEPTION 'Layer billing identity is inconsistent';
  END IF;

  PERFORM public.ensure_usage_allowance(v_billing.publisher_id);
  PERFORM 1 FROM public.credits AS c WHERE c.publisher_id = v_billing.publisher_id FOR UPDATE;
  balance := public.usage_remaining(v_billing.publisher_id);

  IF v_billing.status IN ('charged', 'released') THEN
    IF v_billing.reconciliation_decision IS DISTINCT FROM p_decision THEN
      RAISE EXCEPTION 'Layer reconciliation decision does not match terminal state';
    END IF;
    outcome := v_billing.status;
    RETURN NEXT;
    RETURN;
  END IF;
  IF v_job.status <> 'provider_unknown' OR v_billing.status <> 'reconciliation_required' THEN
    RAISE EXCEPTION 'Layer decomposition does not require reconciliation';
  END IF;

  UPDATE public.image_layer_billing
     SET reconciled_by = p_reconciled_by,
         reconciled_at = now(),
         reconciliation_decision = p_decision,
         reconciliation_evidence = trim(p_evidence),
         updated_at = now()
   WHERE id = v_billing.id;

  IF p_decision = 'inconclusive' THEN
    outcome := 'reconciliation_required';
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_decision = 'provider_rejected' THEN
    balance := public.usage_give_back(v_billing.publisher_id, v_billing.reserved_credits, 'il:' || v_billing.id::text);
    INSERT INTO public.credit_transactions (
      id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after
    ) VALUES (
      v_release_transaction_id, v_billing.publisher_id, 'reservation_release',
      v_billing.reserved_credits, 'Seedream layer reconciliation confirmed provider rejection',
      NULL, v_billing.id, balance
    );
    UPDATE public.image_layer_billing
       SET credits_charged = 0,
           provider_item_count = 0,
           provider_estimated_cost_usd = 0,
           provider_outcome = 'rejected',
           status = 'released',
           release_transaction_id = v_release_transaction_id,
           settled_at = now(),
           updated_at = now()
     WHERE id = v_billing.id;
    UPDATE public.image_layer_decompositions
       SET status = 'failed',
           error_code = 'provider_rejection_confirmed',
           error_message = 'BytePlus console confirmed the request was rejected or not billed.',
           claim_token = NULL,
           claimed_at = NULL,
           completed_at = now(),
           updated_at = now()
     WHERE id = p_decomposition_id;
    outcome := 'released';
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_credits_charged IS NULL OR p_credits_charged < 1 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires a charge of at least 1 cent';
  END IF;
  -- Never above what was held.
  p_credits_charged := least(p_credits_charged, v_billing.reserved_credits);
  IF p_provider_item_count IS NULL OR p_provider_item_count < 2 OR p_provider_item_count > 17 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires an item count from 2 to 17';
  END IF;
  IF p_provider_estimated_cost_usd IS NULL OR p_provider_estimated_cost_usd < 0 THEN
    RAISE EXCEPTION 'Confirmed provider acceptance requires a non-negative provider cost';
  END IF;

  v_release := v_billing.reserved_credits - p_credits_charged;
  IF v_release > 0 THEN
    balance := public.usage_give_back(v_billing.publisher_id, v_release, 'il:' || v_billing.id::text);
    INSERT INTO public.credit_transactions (
      id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after
    ) VALUES (
      v_release_transaction_id, v_billing.publisher_id, 'reservation_release', v_release,
      'Unused Seedream layer reservation after provider reconciliation',
      NULL, v_billing.id, balance
    );
  END IF;

  UPDATE public.image_layer_billing
     SET credits_charged = p_credits_charged,
         provider_item_count = p_provider_item_count,
         provider_estimated_cost_usd = p_provider_estimated_cost_usd,
         provider_outcome = 'accepted',
         status = 'charged',
         release_transaction_id = CASE WHEN v_release > 0 THEN v_release_transaction_id ELSE NULL END,
         settled_at = now(),
         updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.image_layer_decompositions
     SET status = 'expired',
         error_code = 'provider_acceptance_confirmed_assets_unrecoverable',
         error_message = 'BytePlus confirmed generation, but the temporary assets could not be recovered.',
         claim_token = NULL,
         claimed_at = NULL,
         completed_at = now(),
         updated_at = now()
   WHERE id = p_decomposition_id;
  outcome := 'charged';
  RETURN NEXT;
END;
$function$;

-- ── Seedream targeted edit (22 cents) ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.queue_seedream_image_edit(
  p_publisher_id uuid,
  p_workspace_id uuid,
  p_source_kind text,
  p_source_image_generation_id uuid,
  p_source_variant_id uuid,
  p_source_slide_number integer,
  p_source_image_url text,
  p_instruction text,
  p_selection jsonb,
  p_protected_areas jsonb,
  p_size text,
  p_request_key uuid
) RETURNS TABLE(id uuid, status text, created_at timestamp with time zone, reused boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_job public.seedream_image_edits%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_reserve constant integer := 22;
BEGIN
  IF p_source_kind NOT IN ('ai_image', 'carousel_slide') THEN RAISE EXCEPTION 'Invalid edit source kind'; END IF;
  IF p_instruction IS NULL OR char_length(trim(p_instruction)) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Invalid edit instruction'; END IF;
  IF jsonb_typeof(p_selection) <> 'object' THEN RAISE EXCEPTION 'Invalid edit selection'; END IF;
  IF jsonb_typeof(p_protected_areas) <> 'array' OR jsonb_array_length(p_protected_areas) > 5 THEN RAISE EXCEPTION 'Invalid protected areas'; END IF;

  SELECT e.* INTO v_job FROM public.seedream_image_edits e WHERE e.request_key = p_request_key FOR UPDATE;
  IF FOUND THEN
    IF v_job.publisher_id <> p_publisher_id OR v_job.source_kind <> p_source_kind
       OR v_job.workspace_id IS DISTINCT FROM p_workspace_id
       OR v_job.source_image_generation_id IS DISTINCT FROM p_source_image_generation_id
       OR v_job.source_variant_id IS DISTINCT FROM p_source_variant_id
       OR v_job.source_slide_number IS DISTINCT FROM p_source_slide_number
       OR v_job.source_image_url <> p_source_image_url
       OR v_job.instruction <> trim(p_instruction)
       OR v_job.selection IS DISTINCT FROM p_selection
       OR v_job.protected_areas IS DISTINCT FROM p_protected_areas
       OR v_job.size <> p_size THEN
      RAISE EXCEPTION 'Edit request key does not match this request';
    END IF;
    id := v_job.id; status := v_job.status; created_at := v_job.created_at; reused := true; RETURN NEXT; RETURN;
  END IF;

  SELECT e.* INTO v_job FROM public.seedream_image_edits e
   WHERE e.source_kind = p_source_kind
     AND ((p_source_kind = 'ai_image' AND e.source_image_generation_id = p_source_image_generation_id)
       OR (p_source_kind = 'carousel_slide' AND e.source_variant_id = p_source_variant_id AND e.source_slide_number = p_source_slide_number))
     AND e.status IN ('queued', 'processing', 'provider_unknown', 'persisting', 'persistence_incomplete')
   FOR UPDATE;
  IF FOUND THEN
    IF v_job.publisher_id <> p_publisher_id OR v_job.workspace_id IS DISTINCT FROM p_workspace_id THEN RAISE EXCEPTION 'Active edit is not owned'; END IF;
    RAISE EXCEPTION 'An edit is already active for this source';
  END IF;

  v_balance := public.usage_take(p_publisher_id, v_reserve, 'se:' || v_billing_id::text);
  IF v_balance = -2 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  INSERT INTO public.seedream_image_edits (
    publisher_id, workspace_id, source_kind, source_image_generation_id, source_variant_id,
    source_slide_number, source_image_url, instruction, selection, protected_areas, size, request_key
  ) VALUES (
    p_publisher_id, p_workspace_id, p_source_kind, p_source_image_generation_id, p_source_variant_id,
    p_source_slide_number, p_source_image_url, trim(p_instruction), p_selection, p_protected_areas, p_size, p_request_key
  ) RETURNING * INTO v_job;
  INSERT INTO public.credit_transactions (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, p_publisher_id, 'reservation', -v_reserve, 'Seedream targeted image edit reservation', NULL, v_billing_id, v_balance);
  INSERT INTO public.seedream_image_edit_billing (id, edit_id, publisher_id, status, reserved_credits, reservation_transaction_id)
  VALUES (v_billing_id, v_job.id, p_publisher_id, 'reserved', v_reserve, v_transaction_id);
  id := v_job.id; status := v_job.status; created_at := v_job.created_at; reused := false; RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_seedream_image_edit(p_edit_id uuid, p_claim_token uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  -- The charge is exactly what was held (22 cents; a legacy row keeps its 1 credit).
  UPDATE public.seedream_image_edit_billing
     SET credits_charged = reserved_credits, provider_outcome = 'accepted', status = 'charged', settled_at = now(), updated_at = now()
   WHERE edit_id = p_edit_id AND status = 'reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit billing is not settleable'; END IF;
  UPDATE public.seedream_image_edits SET status = 'ready', completed_at = now(), updated_at = now()
   WHERE id = p_edit_id AND claim_token = p_claim_token AND status = 'persisting';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit claim was lost'; END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_seedream_image_edit(p_edit_id uuid, p_claim_token uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_billing public.seedream_image_edit_billing%ROWTYPE; v_balance integer; v_transaction_id uuid := gen_random_uuid();
BEGIN
  SELECT * INTO v_billing FROM public.seedream_image_edit_billing WHERE edit_id = p_edit_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit billing not found'; END IF;
  IF v_billing.status = 'released' THEN RETURN; END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Edit reservation is not releasable'; END IF;
  v_balance := public.usage_give_back(v_billing.publisher_id, v_billing.reserved_credits, 'se:' || v_billing.id::text);
  INSERT INTO public.credit_transactions (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES (v_transaction_id, v_billing.publisher_id, 'reservation_release', v_billing.reserved_credits, left('Seedream edit released: ' || p_reason, 500), NULL, v_billing.id, v_balance);
  UPDATE public.seedream_image_edit_billing SET credits_charged = 0, provider_outcome = 'rejected', status = 'released',
    release_transaction_id = v_transaction_id, settled_at = now(), updated_at = now() WHERE id = v_billing.id;
  UPDATE public.seedream_image_edits SET status = 'failed', error_code = 'provider_rejected', error_message = left(p_reason, 2000),
    completed_at = now(), updated_at = now() WHERE id = p_edit_id AND claim_token = p_claim_token AND status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Edit claim was lost'; END IF;
END;
$function$;

-- ── Sound scenes (1 cent a second, min 1) ────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_audio_scene_generation(
  p_generation_id uuid,
  p_publisher_id uuid,
  p_media_request_id uuid,
  p_source_mode text,
  p_prompt text,
  p_prompt_parts jsonb,
  p_requested_duration_sec integer,
  p_reference_manifest jsonb,
  p_output_config jsonb,
  p_model text,
  p_provider_request_id uuid,
  p_credits integer
) RETURNS audio_scene_generations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_generation public.audio_scene_generations%rowtype;
  v_balance integer;
begin
  if p_requested_duration_sec is null or p_requested_duration_sec not between 5 and 120
    or p_credits is null or p_credits <> greatest(1, p_requested_duration_sec) then
    raise exception 'Invalid Sound Scene duration or credit cost';
  end if;
  if p_generation_id is null or p_provider_request_id is distinct from p_generation_id then
    raise exception 'Provider request must match generation';
  end if;

  perform public.ensure_usage_allowance(p_publisher_id);
  perform 1 from public.credits where publisher_id = p_publisher_id for update;

  select * into v_generation from public.audio_scene_generations where id = p_generation_id;
  if found then
    if row(v_generation.publisher_id, v_generation.media_request_id, v_generation.source_mode,
      v_generation.prompt, v_generation.prompt_parts, v_generation.requested_duration_sec,
      v_generation.reference_manifest, v_generation.output_config, v_generation.model,
      v_generation.provider_request_id, v_generation.credits_charged)
      is distinct from row(p_publisher_id, p_media_request_id, p_source_mode, p_prompt,
      p_prompt_parts, p_requested_duration_sec, p_reference_manifest, p_output_config,
      p_model, p_provider_request_id, p_credits) then
      raise exception 'Sound Scene idempotency conflict';
    end if;
    return v_generation;
  end if;

  v_balance := public.usage_take(p_publisher_id, p_credits, 'as:' || p_generation_id::text);
  if v_balance = -2 then raise exception 'Insufficient credits'; end if;

  -- The shared request is browser-readable: do not copy manifests or provider data here.
  insert into public.media_generation_requests (id, publisher_id, kind, prompt, settings)
    values (p_media_request_id, p_publisher_id, 'audio_scene', p_prompt, '{}'::jsonb);
  insert into public.audio_scene_generations (
    id, publisher_id, media_request_id, source_mode, prompt, prompt_parts,
    requested_duration_sec, reference_manifest, output_config, model, provider_request_id, credits_charged
  ) values (
    p_generation_id, p_publisher_id, p_media_request_id, p_source_mode, p_prompt, p_prompt_parts,
    p_requested_duration_sec, p_reference_manifest, p_output_config, p_model, p_provider_request_id, p_credits
  ) returning * into v_generation;
  insert into public.credit_transactions (
    publisher_id, type, amount, description, dedupe_id, media_request_id, balance_after
  ) values (p_publisher_id, 'deduction', -p_credits, 'Sound Scene generation',
    p_generation_id, p_media_request_id, v_balance);
  return v_generation;
end;
$function$;

CREATE OR REPLACE FUNCTION public.refund_audio_scene_credits(p_generation_id uuid, p_publisher_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_generation public.audio_scene_generations%rowtype;
  v_balance integer;
begin
  select * into v_generation from public.audio_scene_generations
    where id = p_generation_id and publisher_id = p_publisher_id for update;
  if not found then return false; end if;
  if v_generation.status <> 'failed' or v_generation.credits_refunded then return false; end if;
  if not exists (select 1 from public.credit_transactions
    where publisher_id = v_generation.publisher_id and dedupe_id = v_generation.id
      and type = 'deduction' and amount = -v_generation.credits_charged
      and media_request_id = v_generation.media_request_id) then
    raise exception 'Matching Sound Scene deduction not found';
  end if;
  v_balance := public.usage_give_back(v_generation.publisher_id, v_generation.credits_charged, 'as:' || v_generation.id::text);
  insert into public.credit_transactions (
    publisher_id, type, amount, description, dedupe_id, media_request_id, balance_after
  ) values (v_generation.publisher_id, 'refund', v_generation.credits_charged, 'Sound Scene refund',
    v_generation.id, v_generation.media_request_id, v_balance);
  update public.audio_scene_generations set credits_refunded = true, updated_at = now()
    where id = v_generation.id;
  return true;
end;
$function$;

-- ── Music (clip 10 cents, full track 20) ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_music_generation(
  p_generation_id uuid,
  p_publisher_id uuid,
  p_track_type text,
  p_length text,
  p_brief text,
  p_lyric_mode text,
  p_provided_lyrics text
) RETURNS music_generations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_generation public.music_generations%rowtype;
  v_balance integer;
  v_model text;
  v_cost integer;
begin
  if p_generation_id is null or p_publisher_id is null or p_brief is null
    or char_length(trim(p_brief)) not between 1 and 2000 then
    raise exception 'Invalid Music request';
  end if;
  if p_length = 'clip' then
    v_model := 'lyria-3-clip-preview'; v_cost := 10;
  elsif p_length = 'full' then
    v_model := 'lyria-3.5'; v_cost := 20;
  else
    raise exception 'Invalid Music length';
  end if;
  if (p_track_type = 'background' and (p_lyric_mode is not null or p_provided_lyrics is not null))
    or (p_track_type = 'song' and not (
      (p_lyric_mode = 'generated' and p_provided_lyrics is null) or
      (p_lyric_mode = 'provided' and p_provided_lyrics is not null
        and char_length(trim(p_provided_lyrics)) between 1 and 5000)))
    or p_track_type is null or p_track_type not in ('song', 'background') then
    raise exception 'Invalid Music lyrics or track type';
  end if;

  perform public.ensure_usage_allowance(p_publisher_id);
  perform 1 from public.credits where publisher_id = p_publisher_id for update;

  select * into v_generation from public.music_generations where id = p_generation_id;
  if found then
    if row(v_generation.publisher_id, v_generation.track_type, v_generation.length,
      v_generation.brief, v_generation.lyric_mode, v_generation.provided_lyrics)
      is distinct from row(p_publisher_id, p_track_type, p_length, p_brief,
        p_lyric_mode, p_provided_lyrics) then
      raise exception 'Music idempotency conflict';
    end if;
    return v_generation;
  end if;

  v_balance := public.usage_take(p_publisher_id, v_cost, 'mu:' || p_generation_id::text);
  if v_balance = -2 then raise exception 'Insufficient credits'; end if;

  -- The shared request is browser-readable. Lyrics and provider data remain only on Music rows.
  insert into public.media_generation_requests(id, publisher_id, kind, prompt, settings)
    values (p_generation_id, p_publisher_id, 'music', p_brief, '{}'::jsonb);
  insert into public.music_generations(id, publisher_id, media_request_id, track_type,
    length, brief, lyric_mode, provided_lyrics, model, credits_charged)
    values (p_generation_id, p_publisher_id, p_generation_id, p_track_type,
      p_length, p_brief, p_lyric_mode, p_provided_lyrics, v_model, v_cost)
    returning * into v_generation;
  insert into public.credit_transactions(publisher_id, type, amount, description,
    dedupe_id, media_request_id, balance_after)
    values (p_publisher_id, 'deduction', -v_cost, 'Music generation',
      p_generation_id, p_generation_id, v_balance);
  return v_generation;
end;
$function$;

CREATE OR REPLACE FUNCTION public.refund_music_credits(p_generation_id uuid, p_publisher_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_generation public.music_generations%rowtype;
  v_balance integer;
begin
  select * into v_generation from public.music_generations
    where id = p_generation_id and publisher_id = p_publisher_id for update;
  if not found or v_generation.status <> 'failed' or v_generation.credits_refunded then
    return false;
  end if;
  if not exists (select 1 from public.credit_transactions
    where publisher_id = v_generation.publisher_id and dedupe_id = v_generation.id
      and type = 'deduction' and amount = -v_generation.credits_charged
      and media_request_id = v_generation.media_request_id) then
    raise exception 'Matching Music deduction not found';
  end if;
  v_balance := public.usage_give_back(v_generation.publisher_id, v_generation.credits_charged, 'mu:' || v_generation.id::text);
  insert into public.credit_transactions(publisher_id, type, amount, description,
    dedupe_id, media_request_id, balance_after)
    values (v_generation.publisher_id, 'refund', v_generation.credits_charged,
      'Music refund', v_generation.id, v_generation.media_request_id, v_balance);
  update public.music_generations set credits_refunded = true, updated_at = now()
    where id = v_generation.id;
  return true;
end;
$function$;

-- ── Re-REVOKE every replaced function ────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc AS p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN (
         'deduct_credits', 'refund_credits', 'refund_image_credits', 'adjust_ai_video_credits',
         'return_seedance_overflow_to_byteplus', 'refund_voice_credits', 'refund_avatar_credits',
         'deduct_credit', 'refund_credit', 'add_credits',
         'reserve_voice_clone_credits', 'commit_voice_clone_charge', 'release_voice_clone_reservation',
         'resolve_voice_clone_reconciliation', 'refund_clone_credits',
         'complete_qwen_audio_voice_rejection', 'complete_voice_clone_recovery',
         'reserve_image_layer_credits', 'settle_image_layer_credits', 'release_image_layer_reservation',
         'reconcile_image_layer_provider_outcome',
         'queue_seedream_image_edit', 'settle_seedream_image_edit', 'release_seedream_image_edit',
         'create_audio_scene_generation', 'refund_audio_scene_credits',
         'create_music_generation', 'refund_music_credits'
       )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END
$$;

-- ── Self-check: refuse to commit a half-converted billing layer ──────────────────────
DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(p.proname, ', ') INTO v_bad
    FROM pg_proc AS p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.proname IN (
       'deduct_credits', 'refund_credits', 'refund_image_credits', 'adjust_ai_video_credits',
       'return_seedance_overflow_to_byteplus', 'refund_voice_credits', 'refund_avatar_credits',
       'deduct_credit', 'refund_credit', 'reserve_voice_clone_credits', 'release_voice_clone_reservation',
       'resolve_voice_clone_reconciliation', 'refund_clone_credits', 'reserve_image_layer_credits',
       'settle_image_layer_credits', 'release_image_layer_reservation', 'reconcile_image_layer_provider_outcome',
       'queue_seedream_image_edit', 'release_seedream_image_edit', 'create_audio_scene_generation',
       'refund_audio_scene_credits', 'create_music_generation', 'refund_music_credits'
     )
     AND (p.prosrc ~* 'update\s+public\.credits' OR p.prosrc !~ 'usage_(take|give_back)'
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
          OR has_function_privilege('anon', p.oid, 'EXECUTE'));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'ENG-1142 self-check: not on usage_take/give_back or not service-only: %', v_bad;
  END IF;
  IF public.usage_plan_limit_cents('free') <> 100 OR public.usage_plan_limit_cents('publisher') <> 6900 THEN
    RAISE EXCEPTION 'ENG-1142 self-check: plan limits drifted';
  END IF;
END
$$;

-- ── The old-credit → cents conversion (runs once, inside this transaction) ───────────
-- One old credit = 15 cents (the old-balance rate). Converted together, so nothing in flight
-- comes back in the wrong unit:
--   • non-staff positive balances (staff are unlimited and keep their number)
--   • every amount that can still be refunded or settled: unrefunded video costs, open
--     voice-clone / layer / Seedream-edit holds (and their reservation ledger rows), unfinished
--     sound scenes and music (and their deduction rows), and unfinished agent effects.
-- Guard: a marker means it already ran (re-applying is a no-op). A database with nothing to
-- convert (a fresh replay) is simply marked. Otherwise it needs a47.weekly_limits_switch = 'on'.
-- A function (not SECURITY DEFINER, service-role only) so the real-Postgres tests can exercise it.
CREATE OR REPLACE FUNCTION public.usage_convert_old_credits()
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_id constant text := 'eng-1142-credits-x15';
  v_rate constant integer := 15;
  v_has_data boolean;
  v_publishers integer := 0;
  v_added bigint := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM public.usage_conversions WHERE id = v_id) THEN
    RETURN 'already converted';
  END IF;

  v_has_data := EXISTS (SELECT 1 FROM public.credits WHERE balance > 0 AND NOT public.is_staff(publisher_id))
    OR EXISTS (SELECT 1 FROM public.ai_video_generations WHERE credits_refunded = false AND credit_cost > 0)
    OR EXISTS (SELECT 1 FROM public.voice_clone_billing WHERE amount = 5 AND status IN ('reserved', 'reconciliation_required', 'charged'))
    OR EXISTS (SELECT 1 FROM public.image_layer_billing WHERE reserved_credits = 5 AND status IN ('reserved', 'reconciliation_required'))
    OR EXISTS (SELECT 1 FROM public.seedream_image_edit_billing WHERE reserved_credits = 1 AND status IN ('reserved', 'reconciliation_required'))
    OR EXISTS (SELECT 1 FROM public.ai_voice_generations WHERE status IN ('pending', 'processing') AND credits_refunded = false AND credits_charged > 0)
    OR EXISTS (SELECT 1 FROM public.audio_scene_generations WHERE status NOT IN ('completed') AND credits_refunded = false AND credits_charged > 0)
    OR EXISTS (SELECT 1 FROM public.music_generations WHERE status NOT IN ('completed') AND credits_refunded = false AND credits_charged > 0)
    OR EXISTS (SELECT 1 FROM agent_runtime.effects WHERE state IN ('pending', 'claimed', 'submitted', 'indeterminate', 'cancel_requested') AND deducted_credits > 0);

  IF v_has_data AND COALESCE(current_setting('a47.weekly_limits_switch', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ENG-1142: do not apply before the ENG-1142 promotion. This converts every old credit balance to cents (×15). At promotion run it with: SET a47.weekly_limits_switch = ''on'';';
  END IF;

  INSERT INTO public.usage_conversions (id, note)
  VALUES (v_id, CASE WHEN v_has_data
    THEN 'credits ×15 → usage cents for non-staff balances and every in-flight amount (ENG-1142)'
    ELSE 'nothing to convert (empty database)' END);
  IF NOT v_has_data THEN RETURN 'nothing to convert'; END IF;

  -- Balances, with one audit row per publisher.
  WITH targets AS (
    SELECT c.publisher_id, c.balance AS old_balance
      FROM public.credits AS c
     WHERE c.balance > 0 AND NOT public.is_staff(c.publisher_id)
     FOR UPDATE OF c
  ), updated AS (
    UPDATE public.credits AS c
       SET balance = least(10000000, c.balance * v_rate), updated_at = now()
      FROM targets AS t
     WHERE c.publisher_id = t.publisher_id
    RETURNING c.publisher_id, t.old_balance, c.balance AS new_balance
  ), audit AS (
    INSERT INTO public.credit_transactions (publisher_id, type, amount, description, dedupe_id, balance_after)
    SELECT u.publisher_id, 'bonus', u.new_balance - u.old_balance,
           'Switch to usage: ' || u.old_balance || ' credits became $' || to_char(u.new_balance / 100.0, 'FM9999990.00') || ' of extra usage',
           md5(v_id || ':' || u.publisher_id::text)::uuid, u.new_balance
      FROM updated AS u
    RETURNING amount
  )
  SELECT count(*), COALESCE(sum(amount), 0) INTO v_publishers, v_added FROM audit;

  -- In-flight amounts.
  UPDATE public.ai_video_generations SET credit_cost = credit_cost * v_rate
   WHERE credits_refunded = false AND credit_cost > 0;

  -- A voiceover still generating is refunded from its stored charge (reaper, the route's own failure path).
  UPDATE public.ai_voice_generations SET credits_charged = credits_charged * v_rate
   WHERE status IN ('pending', 'processing') AND credits_refunded = false AND credits_charged > 0;

  UPDATE public.credit_transactions AS t SET amount = t.amount * v_rate
    FROM public.voice_clone_billing AS b
   WHERE b.amount = 5 AND b.status IN ('reserved', 'reconciliation_required', 'charged')
     AND t.id = b.reservation_transaction_id AND t.amount = -5;
  UPDATE public.cloned_voices AS v SET credits_charged = credits_charged * v_rate
    FROM public.voice_clone_billing AS b
   WHERE b.amount = 5 AND b.status = 'charged' AND v.voice_clone_billing_id = b.id AND v.credits_charged = 5;
  -- `amount` is guarded as immutable billing identity; the switch is the one sanctioned rewrite.
  ALTER TABLE public.voice_clone_billing DISABLE TRIGGER voice_clone_billing_identity_guard;
  UPDATE public.voice_clone_billing SET amount = 5 * v_rate
   WHERE amount = 5 AND status IN ('reserved', 'reconciliation_required', 'charged');
  ALTER TABLE public.voice_clone_billing ENABLE TRIGGER voice_clone_billing_identity_guard;

  UPDATE public.image_layer_billing SET reserved_credits = 5 * v_rate
   WHERE reserved_credits = 5 AND status IN ('reserved', 'reconciliation_required');
  UPDATE public.seedream_image_edit_billing SET reserved_credits = 1 * v_rate
   WHERE reserved_credits = 1 AND status IN ('reserved', 'reconciliation_required');

  UPDATE public.credit_transactions AS t SET amount = t.amount * v_rate
    FROM public.audio_scene_generations AS g
   WHERE g.status NOT IN ('completed') AND g.credits_refunded = false AND g.credits_charged = greatest(1, ceil(g.requested_duration_sec / 30.0))::integer
     AND t.publisher_id = g.publisher_id AND t.dedupe_id = g.id AND t.type = 'deduction'
     AND t.amount = -g.credits_charged;
  UPDATE public.audio_scene_generations SET credits_charged = credits_charged * v_rate
   WHERE status NOT IN ('completed') AND credits_refunded = false AND credits_charged = greatest(1, ceil(requested_duration_sec / 30.0))::integer;

  UPDATE public.credit_transactions AS t SET amount = t.amount * v_rate
    FROM public.music_generations AS g
   WHERE g.status NOT IN ('completed') AND g.credits_refunded = false AND g.credits_charged IN (1, 2)
     AND t.publisher_id = g.publisher_id AND t.dedupe_id = g.id AND t.type = 'deduction'
     AND t.amount = -g.credits_charged;
  UPDATE public.music_generations SET credits_charged = credits_charged * v_rate
   WHERE status NOT IN ('completed') AND credits_refunded = false AND credits_charged IN (1, 2);

  UPDATE agent_runtime.effects
     SET quoted_credits = quoted_credits * v_rate,
         deducted_credits = deducted_credits * v_rate,
         refunded_credits = refunded_credits * v_rate,
         settled_credits = settled_credits * v_rate
   WHERE state IN ('pending', 'claimed', 'submitted', 'indeterminate', 'cancel_requested');

  UPDATE public.usage_conversions
     SET converted_publishers = v_publishers, converted_cents = v_added
   WHERE id = v_id;
  RETURN format('converted %s balances (+%s cents) and in-flight amounts ×15', v_publishers, v_added);
END
$function$;
REVOKE ALL ON FUNCTION public.usage_convert_old_credits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_convert_old_credits() TO service_role;

DO $$ BEGIN RAISE NOTICE 'ENG-1142 conversion: %', public.usage_convert_old_credits(); END $$;

COMMIT;
