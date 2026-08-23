-- Consumer voice-clone billing is its own domain, not a convention layered on
-- generic credit transaction UUIDs. A server-generated billing id is the only
-- dedupe/proof key used by these RPCs.

ALTER TABLE public.credit_transactions
  DROP CONSTRAINT IF EXISTS credit_transactions_type_check;
ALTER TABLE public.credit_transactions
  ADD CONSTRAINT credit_transactions_type_check
  CHECK (type IN (
    'purchase', 'deduction', 'bonus', 'refund',
    'reservation', 'reservation_release'
  ));

ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS voice_clone_billing_id uuid,
  ADD COLUMN IF NOT EXISTS ref_audio_bucket text NOT NULL DEFAULT 'voice-samples'
    CHECK (ref_audio_bucket IN ('voice-samples', 'voice-clone-samples'));

ALTER TABLE public.ai_voice_generations
  ADD COLUMN IF NOT EXISTS request_fingerprint text;

CREATE TABLE IF NOT EXISTS public.voice_clone_billing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  clone_id uuid NOT NULL UNIQUE,
  publisher_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  preferred_name text NOT NULL,
  amount integer NOT NULL DEFAULT 5 CHECK (amount = 5),
  status text NOT NULL CHECK (status IN (
    'reserved', 'reconciliation_required', 'charged', 'released', 'refunded'
  )),
  reservation_transaction_id uuid UNIQUE
    REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  release_transaction_id uuid UNIQUE
    REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  refund_transaction_id uuid UNIQUE
    REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  provider_outcome text CHECK (provider_outcome IS NULL OR provider_outcome IN (
    'accepted', 'rejected', 'unknown'
  )),
  reconciliation_delivery_state text NOT NULL DEFAULT 'none' CHECK (
    reconciliation_delivery_state IN ('none', 'pending', 'leased', 'delivered')
  ),
  reconciliation_claim_token uuid,
  reconciliation_claimed_at timestamptz,
  reconciliation_attempts integer NOT NULL DEFAULT 0 CHECK (reconciliation_attempts >= 0),
  resolution_claim_token uuid,
  resolution_claimed_at timestamptz,
  resolution_attempts integer NOT NULL DEFAULT 0 CHECK (resolution_attempts >= 0),
  recovery_claim_token uuid,
  recovery_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  charged_at timestamptz,
  released_at timestamptz,
  refunded_at timestamptz,
  CONSTRAINT voice_clone_billing_reconciliation_shape CHECK (
    (status = 'reconciliation_required' AND provider_outcome = 'unknown'
      AND reconciliation_delivery_state <> 'none')
    OR status <> 'reconciliation_required'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS voice_clone_billing_active_clone_key
  ON public.voice_clone_billing(clone_id);
CREATE INDEX IF NOT EXISTS voice_clone_billing_active_publisher
  ON public.voice_clone_billing(publisher_id, created_at, id)
  WHERE status IN ('reserved', 'reconciliation_required');
CREATE INDEX IF NOT EXISTS voice_clone_billing_reconciliation_delivery
  ON public.voice_clone_billing(reconciliation_delivery_state, reconciliation_claimed_at, created_at, id)
  WHERE status = 'reconciliation_required';

ALTER TABLE public.cloned_voices
  DROP CONSTRAINT IF EXISTS cloned_voices_voice_clone_billing_id_fkey;
ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_voice_clone_billing_id_fkey
  FOREIGN KEY (voice_clone_billing_id)
  REFERENCES public.voice_clone_billing(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS cloned_voices_voice_clone_billing_id_key
  ON public.cloned_voices(voice_clone_billing_id)
  WHERE voice_clone_billing_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.voice_clone_billing_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_id uuid NOT NULL REFERENCES public.voice_clone_billing(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'reserved', 'charged', 'released', 'provider_unknown',
    'alert_delivered', 'refunded',
    'reconciliation_resolved_success', 'reconciliation_resolved_absence'
  )),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voice_clone_billing_events_history
  ON public.voice_clone_billing_events(billing_id, created_at, id);

CREATE OR REPLACE FUNCTION public.guard_voice_clone_billing_identity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.clone_id IS DISTINCT FROM OLD.clone_id
     OR (NEW.publisher_id IS DISTINCT FROM OLD.publisher_id
         AND NOT (OLD.publisher_id IS NOT NULL AND NEW.publisher_id IS NULL))
     OR NEW.preferred_name IS DISTINCT FROM OLD.preferred_name
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR (NEW.reservation_transaction_id IS DISTINCT FROM OLD.reservation_transaction_id
         AND NOT (OLD.reservation_transaction_id IS NOT NULL AND NEW.reservation_transaction_id IS NULL))
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Voice clone billing identity is immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS voice_clone_billing_identity_guard ON public.voice_clone_billing;
CREATE TRIGGER voice_clone_billing_identity_guard
  BEFORE UPDATE ON public.voice_clone_billing
  FOR EACH ROW EXECUTE FUNCTION public.guard_voice_clone_billing_identity();

CREATE OR REPLACE FUNCTION public.guard_voice_clone_billing_event_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Voice clone billing events are immutable';
END;
$$;

DROP TRIGGER IF EXISTS voice_clone_billing_events_immutable ON public.voice_clone_billing_events;
CREATE TRIGGER voice_clone_billing_events_immutable
  BEFORE UPDATE OR DELETE ON public.voice_clone_billing_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_voice_clone_billing_event_immutability();

CREATE OR REPLACE FUNCTION public.guard_unresolved_voice_clone_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.voice_clone_billing AS vcb
        WHERE vcb.clone_id = OLD.id
          AND vcb.status IN ('reserved', 'reconciliation_required')
     ) THEN
    RAISE EXCEPTION 'Voice clone billing is unresolved';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS cloned_voices_unresolved_billing_delete_guard ON public.cloned_voices;
CREATE TRIGGER cloned_voices_unresolved_billing_delete_guard
  BEFORE DELETE ON public.cloned_voices
  FOR EACH ROW EXECUTE FUNCTION public.guard_unresolved_voice_clone_delete();


ALTER TABLE public.voice_clone_billing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_clone_billing_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voice_clone_billing FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.voice_clone_billing_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.voice_clone_billing TO service_role;
GRANT SELECT, INSERT ON TABLE public.voice_clone_billing_events TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_voice_clone_credits(
  p_clone_id uuid,
  p_publisher_id uuid
) RETURNS TABLE (billing_id uuid, outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_balance integer;
  v_billing_id uuid := gen_random_uuid();
  v_transaction_id uuid := gen_random_uuid();
  v_active integer;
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
    SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
    billing_id := v_billing.id;
    outcome := v_billing.status;
    balance := v_balance;
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_clone.status <> 'registering' THEN
    RAISE EXCEPTION 'Voice clone is not reservable';
  END IF;

  SELECT c.balance INTO v_balance
    FROM public.credits AS c
   WHERE c.publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND OR v_balance < 5 THEN RAISE EXCEPTION 'Insufficient credits'; END IF;

  SELECT count(*)::integer INTO v_active
    FROM public.voice_clone_billing AS vcb
   WHERE vcb.publisher_id = p_publisher_id
     AND vcb.status IN ('reserved', 'reconciliation_required');
  IF v_active >= 2 THEN RAISE EXCEPTION 'Too many active voice clone reservations'; END IF;

  UPDATE public.credits AS c
     SET balance = c.balance - 5, updated_at = now()
   WHERE publisher_id = p_publisher_id
   RETURNING c.balance INTO v_balance;

  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (v_transaction_id, p_publisher_id, 'reservation', -5,
     'Temporary voice clone credit reservation', NULL, v_billing_id, v_balance);

  INSERT INTO public.voice_clone_billing
    (id, clone_id, publisher_id, preferred_name, amount, status, reservation_transaction_id)
  VALUES
    (v_billing_id, p_clone_id, p_publisher_id, v_clone.preferred_name, 5, 'reserved', v_transaction_id);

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
$$;

CREATE OR REPLACE FUNCTION public.commit_voice_clone_charge(
  p_clone_id uuid,
  p_publisher_id uuid
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_balance integer;
BEGIN
  SELECT * INTO v_clone
    FROM public.cloned_voices
   WHERE id = p_clone_id
   FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN
    RAISE EXCEPTION 'Voice clone not found or not owned';
  END IF;
  IF v_clone.voice_clone_billing_id IS NULL THEN RAISE EXCEPTION 'Voice clone reservation not found'; END IF;

  SELECT * INTO v_billing
    FROM public.voice_clone_billing
   WHERE id = v_clone.voice_clone_billing_id
     AND clone_id = p_clone_id
     AND publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Voice clone billing identity is inconsistent'; END IF;

  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
  IF v_billing.status = 'charged' AND v_clone.status = 'ready' THEN
    outcome := 'charged'; balance := v_balance; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Voice clone reservation is not chargeable'; END IF;
  IF v_clone.dashscope_voice_id IS NULL
     OR v_clone.error_message <> 'provider_registration_succeeded'
     OR v_clone.status NOT IN ('registering', 'failed') THEN
    RAISE EXCEPTION 'Provider acceptance is not durably recorded';
  END IF;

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
         recovery_claim_token = NULL, recovery_claimed_at = NULL
   WHERE id = v_billing.id;
  UPDATE public.cloned_voices
     SET status = 'ready', credits_charged = v_billing.amount,
         credits_refunded = false, error_code = NULL, error_message = NULL,
         updated_at = now()
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
  VALUES (v_billing.id, 'charged');

  outcome := 'charged'; balance := v_balance; RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_voice_clone_reservation(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_error_code text DEFAULT 'provider',
  p_error_message text DEFAULT 'voice_clone_creation_failed',
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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

  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  IF v_billing.status = 'released' THEN
    outcome := 'released'; balance := v_balance; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status = 'reconciliation_required' THEN
    RAISE EXCEPTION 'Unknown provider outcome cannot be auto-released';
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Voice clone reservation is not releasable'; END IF;

  UPDATE public.credits AS c
     SET balance = c.balance + v_billing.amount, updated_at = now()
   WHERE publisher_id = p_publisher_id
   RETURNING c.balance INTO v_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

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
$$;

CREATE OR REPLACE FUNCTION public.mark_voice_clone_provider_unknown(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_error_code text DEFAULT 'timeout',
  p_provider_voice_id text DEFAULT NULL,
  p_provider_model text DEFAULT NULL
) RETURNS TABLE (outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
BEGIN
  IF p_error_code NOT IN ('timeout', 'provider') THEN RAISE EXCEPTION 'Invalid provider outcome code'; END IF;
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
  IF v_billing.status = 'reconciliation_required' THEN
    outcome := 'reconciliation_required'; RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reserved' THEN RAISE EXCEPTION 'Voice clone reservation cannot enter reconciliation'; END IF;

  UPDATE public.voice_clone_billing
     SET status = 'reconciliation_required', provider_outcome = 'unknown',
         reconciliation_delivery_state = 'pending',
         reconciliation_claim_token = NULL, reconciliation_claimed_at = NULL,
         updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.cloned_voices
     SET status = 'failed', error_code = p_error_code,
         dashscope_voice_id = COALESCE(p_provider_voice_id, dashscope_voice_id),
         dashscope_model = COALESCE(p_provider_model, dashscope_model),
         error_message = 'provider_registration_started', updated_at = now()
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
  VALUES (v_billing.id, 'provider_unknown');
  outcome := 'reconciliation_required'; RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_voice_clone_reconciliation_alerts(
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  billing_id uuid,
  clone_id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT vcb.id
      FROM public.voice_clone_billing AS vcb
     WHERE vcb.status = 'reconciliation_required'
       AND (
         vcb.reconciliation_delivery_state = 'pending'
         OR (
           vcb.reconciliation_delivery_state = 'leased'
           AND vcb.reconciliation_claimed_at < p_claim_stale_before
         )
       )
     ORDER BY vcb.created_at, vcb.id
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.voice_clone_billing AS vcb
       SET reconciliation_delivery_state = 'leased',
           reconciliation_claim_token = gen_random_uuid(),
           reconciliation_claimed_at = now(),
           reconciliation_attempts = reconciliation_attempts + 1,
           updated_at = now()
      FROM candidates AS c
     WHERE vcb.id = c.id
     RETURNING vcb.*
  )
  SELECT claimed.id, claimed.clone_id, claimed.publisher_id, claimed.preferred_name,
         cv.dashscope_voice_id, claimed.reconciliation_claim_token
    FROM claimed
    LEFT JOIN public.cloned_voices AS cv ON cv.id = claimed.clone_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_voice_clone_reconciliation_alert(
  p_billing_id uuid,
  p_claim_token uuid,
  p_delivered boolean
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_updated boolean;
BEGIN
  UPDATE public.voice_clone_billing
     SET reconciliation_delivery_state = CASE WHEN p_delivered THEN 'delivered' ELSE 'pending' END,
         reconciliation_claim_token = NULL,
         reconciliation_claimed_at = NULL,
         updated_at = now()
   WHERE id = p_billing_id
     AND status = 'reconciliation_required'
     AND reconciliation_delivery_state = 'leased'
     AND reconciliation_claim_token = p_claim_token;
  v_updated := FOUND;
  IF v_updated AND p_delivered THEN
    INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
    VALUES (p_billing_id, 'alert_delivered');
  END IF;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_voice_clone_reconciliations(
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  billing_id uuid,
  clone_id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT vcb.id
      FROM public.voice_clone_billing AS vcb
     WHERE vcb.status = 'reconciliation_required'
       AND (
         vcb.resolution_claim_token IS NULL
         OR vcb.resolution_claimed_at < p_claim_stale_before
       )
     ORDER BY vcb.created_at, vcb.id
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.voice_clone_billing AS vcb
       SET resolution_claim_token = gen_random_uuid(),
           resolution_claimed_at = now(),
           resolution_attempts = resolution_attempts + 1,
           updated_at = now()
      FROM candidates AS c
     WHERE vcb.id = c.id
     RETURNING vcb.*
  )
  SELECT claimed.id, claimed.clone_id, claimed.publisher_id, claimed.preferred_name,
         cv.dashscope_voice_id, claimed.resolution_claim_token
    FROM claimed
    LEFT JOIN public.cloned_voices AS cv ON cv.id = claimed.clone_id;
END;
$$;


DROP FUNCTION IF EXISTS public.refund_clone_credits(uuid, integer, text, uuid);
CREATE FUNCTION public.refund_clone_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'Voice clone refund',
  p_clone_id uuid DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_new_balance integer;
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

  UPDATE public.credits AS c
     SET balance = c.balance + v_billing.amount, updated_at = now()
   WHERE publisher_id = p_publisher_id
   RETURNING c.balance INTO v_new_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;
  INSERT INTO public.credit_transactions
    (id, publisher_id, type, amount, description, related_run_id, dedupe_id, balance_after)
  VALUES
    (v_refund_id, p_publisher_id, 'refund', v_billing.amount, p_description,
     NULL, v_billing.id, v_new_balance);
  UPDATE public.voice_clone_billing
     SET status = 'refunded', refund_transaction_id = v_refund_id,
         refunded_at = now(), updated_at = now()
   WHERE id = v_billing.id;
  UPDATE public.cloned_voices
     SET credits_refunded = true, updated_at = now()
   WHERE id = p_clone_id AND publisher_id = p_publisher_id;
  INSERT INTO public.voice_clone_billing_events(billing_id, event_type)
  VALUES (v_billing.id, 'refunded');
  RETURN v_new_balance;
END;
$$;

DROP FUNCTION IF EXISTS public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer);
CREATE FUNCTION public.claim_stale_voice_clone_reaps(
  p_stale_before timestamptz,
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  ref_audio_path text,
  ref_audio_bucket text,
  credits_charged integer,
  credits_refunded boolean,
  debit_confirmed boolean,
  billing_id uuid,
  recovery_action text,
  claim_token uuid,
  claim_marker text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT cv.id,
           CASE WHEN cv.error_message LIKE 'voice_clone_reaper_claimed:%'
                THEN split_part(cv.error_message, ':', 2)
                WHEN cv.dashscope_voice_id IS NOT NULL
                     AND cv.error_message = 'provider_registration_succeeded'
                THEN 'commit' ELSE 'release' END AS action
      FROM public.cloned_voices AS cv
      JOIN public.voice_clone_billing AS vcb
        ON vcb.id = cv.voice_clone_billing_id
       AND vcb.clone_id = cv.id
       AND vcb.publisher_id = cv.publisher_id
     WHERE vcb.status = 'reserved'
       AND (
         (cv.status = 'registering' AND cv.updated_at < p_stale_before AND (
           (cv.dashscope_voice_id IS NOT NULL AND cv.error_message = 'provider_registration_succeeded')
           OR (cv.dashscope_voice_id IS NULL AND cv.error_message IN (
             'voice_clone_creation_started', 'voice_clone_sample_upload_started'
           ))
         ))
         OR (
           cv.status = 'failed'
           AND cv.error_message LIKE 'voice_clone_reaper_claimed:%'
           AND vcb.recovery_claimed_at < p_claim_stale_before
         )
       )
     ORDER BY cv.updated_at, cv.id
     FOR UPDATE OF cv SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), tokens AS (
    SELECT candidates.id, candidates.action, gen_random_uuid() AS token FROM candidates
  ), claimed_billing AS (
    UPDATE public.voice_clone_billing AS vcb
       SET recovery_claim_token = tokens.token,
           recovery_claimed_at = now(), updated_at = now()
      FROM tokens
      JOIN public.cloned_voices AS cv ON cv.id = tokens.id
     WHERE vcb.id = cv.voice_clone_billing_id
     RETURNING vcb.id, vcb.clone_id, tokens.action, tokens.token
  ), claimed AS (
    UPDATE public.cloned_voices AS cv
       SET status = 'failed', error_code = 'timeout',
           error_message = 'voice_clone_reaper_claimed:' || claimed_billing.action || ':' || claimed_billing.token::text,
           updated_at = now()
      FROM claimed_billing
     WHERE cv.id = claimed_billing.clone_id
     RETURNING cv.*, claimed_billing.id AS billing_id,
               claimed_billing.action, claimed_billing.token
  )
  SELECT claimed.id, claimed.publisher_id, claimed.preferred_name,
         claimed.dashscope_voice_id, claimed.ref_audio_path, claimed.ref_audio_bucket,
         claimed.credits_charged, claimed.credits_refunded, true,
         claimed.billing_id, claimed.action, claimed.token, claimed.error_message
    FROM claimed;
END;
$$;

-- Supabase's default function ACL grants browser roles. Revoke every overload explicitly.
REVOKE ALL ON FUNCTION public.reserve_voice_clone_credits(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_voice_clone_charge(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_voice_clone_reservation(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_voice_clone_provider_unknown(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_voice_clone_reconciliation_alert(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refund_clone_credits(uuid, integer, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_unresolved_voice_clone_delete() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_voice_clone_credits(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_voice_clone_charge(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_voice_clone_reservation(uuid, uuid, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_voice_clone_provider_unknown(uuid, uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_voice_clone_reconciliation_alert(uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.refund_clone_credits(uuid, integer, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_unresolved_voice_clone_delete() TO service_role;
