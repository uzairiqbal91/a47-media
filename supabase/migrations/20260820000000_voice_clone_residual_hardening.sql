-- Additive compatibility hardening for databases that already applied
-- 20260818000600_voice_clone_billing_ledger.sql.

ALTER TABLE public.voice_clone_billing
  DROP CONSTRAINT IF EXISTS voice_clone_billing_publisher_id_fkey,
  DROP CONSTRAINT IF EXISTS voice_clone_billing_reservation_transaction_id_fkey,
  DROP CONSTRAINT IF EXISTS voice_clone_billing_release_transaction_id_fkey,
  DROP CONSTRAINT IF EXISTS voice_clone_billing_refund_transaction_id_fkey;

ALTER TABLE public.voice_clone_billing
  ALTER COLUMN publisher_id DROP NOT NULL,
  ALTER COLUMN reservation_transaction_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS resolution_claim_token uuid,
  ADD COLUMN IF NOT EXISTS resolution_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_attempts integer NOT NULL DEFAULT 0 CHECK (resolution_attempts >= 0),
  ADD CONSTRAINT voice_clone_billing_publisher_id_fkey
    FOREIGN KEY (publisher_id) REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD CONSTRAINT voice_clone_billing_reservation_transaction_id_fkey
    FOREIGN KEY (reservation_transaction_id) REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  ADD CONSTRAINT voice_clone_billing_release_transaction_id_fkey
    FOREIGN KEY (release_transaction_id) REFERENCES public.credit_transactions(id) ON DELETE SET NULL,
  ADD CONSTRAINT voice_clone_billing_refund_transaction_id_fkey
    FOREIGN KEY (refund_transaction_id) REFERENCES public.credit_transactions(id) ON DELETE SET NULL;

ALTER TABLE public.voice_clone_billing_events
  DROP CONSTRAINT IF EXISTS voice_clone_billing_events_event_type_check;
ALTER TABLE public.voice_clone_billing_events
  ADD CONSTRAINT voice_clone_billing_events_event_type_check CHECK (event_type IN (
    'reserved', 'charged', 'released', 'provider_unknown',
    'alert_delivered', 'refunded',
    'reconciliation_resolved_success', 'reconciliation_resolved_absence'
  ));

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

CREATE OR REPLACE FUNCTION public.complete_voice_clone_recovery(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_action text,
  p_claim_token uuid,
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
    SELECT c.balance INTO balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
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
    IF v_clone.dashscope_voice_id IS NULL THEN RAISE EXCEPTION 'Provider acceptance is not durably recorded'; END IF;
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


CREATE OR REPLACE FUNCTION public.resolve_voice_clone_reconciliation(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_resolution text,
  p_claim_token uuid,
  p_provider_voice_id text DEFAULT NULL,
  p_provider_model text DEFAULT NULL,
  p_cleanup_complete boolean DEFAULT false
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
    SELECT c.balance INTO balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
    outcome := v_billing.status;
    RETURN NEXT; RETURN;
  END IF;
  IF v_billing.status <> 'reconciliation_required'
     OR v_billing.resolution_claimed_at IS NULL THEN
    RAISE EXCEPTION 'Voice clone reconciliation claim is not current';
  END IF;

  SELECT c.balance INTO balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;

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
    outcome := 'charged';
  ELSE
    UPDATE public.credits AS c
       SET balance = c.balance + v_billing.amount, updated_at = now()
     WHERE publisher_id = p_publisher_id
     RETURNING c.balance INTO balance;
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
$$;

REVOKE ALL ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_voice_clone_recovery(uuid, uuid, text, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_voice_clone_reconciliation(uuid, uuid, text, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_unresolved_voice_clone_delete() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_voice_clone_recovery(uuid, uuid, text, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.resolve_voice_clone_reconciliation(uuid, uuid, text, uuid, text, text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_unresolved_voice_clone_delete() TO service_role;
