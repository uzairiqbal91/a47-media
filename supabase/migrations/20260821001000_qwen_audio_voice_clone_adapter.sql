BEGIN;

-- Preserve existing Qwen-TTS clones while recording the adapter and deployment
-- state needed by the Qwen-Audio enrollment flow. The transaction also keeps
-- fresh SECURITY DEFINER functions from exposing their default PUBLIC grants.
ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS provider_adapter text NOT NULL DEFAULT 'qwen_tts_legacy',
  ADD COLUMN IF NOT EXISTS provider_status text;

-- Every other statement in this transaction is IF NOT EXISTS / CREATE OR REPLACE, but Postgres has
-- no ADD CONSTRAINT IF NOT EXISTS for a CHECK. Without the DROPs, re-running this file after a
-- partial apply aborts on "constraint already exists" and rolls back the whole BEGIN block —
-- including every function definition and all nine REVOKE/GRANT statements below. DDL here is
-- hand-run against production, so a non-idempotent migration is a recovery hazard.
ALTER TABLE public.cloned_voices
  DROP CONSTRAINT IF EXISTS cloned_voices_provider_adapter_check;

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_provider_adapter_check
  CHECK (provider_adapter IN ('qwen_tts_legacy', 'qwen_audio'));

ALTER TABLE public.cloned_voices
  DROP CONSTRAINT IF EXISTS cloned_voices_provider_status_check;

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_provider_status_check
  CHECK (provider_status IS NULL OR provider_status IN ('deploying', 'ok', 'rejected', 'unknown'));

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
     OR v_clone.status NOT IN ('registering', 'failed')
     OR (v_clone.provider_adapter = 'qwen_audio' AND v_clone.provider_status IS DISTINCT FROM 'ok') THEN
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
$$;

-- Lease asynchronous Qwen-Audio deployments without moving the clone or its
-- reservation to a terminal state. Updating `updated_at` is the retry lease:
-- a killed reaper leaves the registration eligible again after the stale window.
CREATE OR REPLACE FUNCTION public.claim_stale_qwen_audio_voice_deployments(
  p_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  dashscope_voice_id text,
  provider_status text,
  ref_audio_path text,
  ref_audio_bucket text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT cv.id
      FROM public.cloned_voices AS cv
      JOIN public.voice_clone_billing AS vcb
        ON vcb.id = cv.voice_clone_billing_id
       AND vcb.clone_id = cv.id
       AND vcb.publisher_id = cv.publisher_id
     WHERE cv.status = 'registering'
       AND cv.provider_adapter = 'qwen_audio'
       AND cv.provider_status IN ('deploying', 'unknown')
       AND cv.dashscope_voice_id IS NOT NULL
       AND cv.error_message = 'provider_registration_succeeded'
       AND cv.updated_at < p_stale_before
       AND vcb.status = 'reserved'
     ORDER BY cv.updated_at, cv.id
     FOR UPDATE OF cv SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.cloned_voices AS cv
       SET updated_at = now()
      FROM candidates
     WHERE cv.id = candidates.id
     RETURNING cv.*
  )
  SELECT claimed.id, claimed.publisher_id, claimed.dashscope_voice_id,
         claimed.provider_status, claimed.ref_audio_path, claimed.ref_audio_bucket
    FROM claimed;
END;
$$;

-- A rejected asynchronous enrollment owns external cleanup work until it is
-- successfully deleted and its reservation is released. The billing row is
-- the durable lease: refresh requests and the cron contend on the same token,
-- so only one process may perform provider/sample deletion at a time.
CREATE OR REPLACE FUNCTION public.claim_qwen_audio_voice_rejection(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_claim_stale_before timestamptz
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  dashscope_voice_id text,
  ref_audio_path text,
  ref_audio_bucket text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_clone public.cloned_voices%ROWTYPE;
  v_billing public.voice_clone_billing%ROWTYPE;
  v_token uuid;
BEGIN
  SELECT cv.* INTO v_clone
    FROM public.cloned_voices AS cv
   WHERE cv.id = p_clone_id
   FOR UPDATE;
  IF NOT FOUND OR v_clone.publisher_id <> p_publisher_id THEN RETURN; END IF;
  IF v_clone.status <> 'registering'
     OR v_clone.provider_adapter <> 'qwen_audio'
     OR v_clone.provider_status <> 'rejected'
     OR v_clone.dashscope_voice_id IS NULL
     OR NOT (
       v_clone.error_message = 'provider_registration_succeeded'
       OR v_clone.error_message LIKE 'qwen_audio_rejection_cleanup_claimed:%'
     ) THEN
    RETURN;
  END IF;

  SELECT vcb.* INTO v_billing
    FROM public.voice_clone_billing AS vcb
   WHERE vcb.id = v_clone.voice_clone_billing_id
     AND vcb.clone_id = p_clone_id
     AND vcb.publisher_id = p_publisher_id
   FOR UPDATE;
  IF NOT FOUND OR v_billing.status <> 'reserved' THEN RETURN; END IF;
  IF v_billing.recovery_claim_token IS NOT NULL
     AND (v_billing.recovery_claimed_at IS NULL
       OR v_billing.recovery_claimed_at >= p_claim_stale_before) THEN
    RETURN;
  END IF;

  v_token := gen_random_uuid();
  UPDATE public.voice_clone_billing AS vcb
     SET recovery_claim_token = v_token,
         recovery_claimed_at = now(),
         updated_at = now()
   WHERE vcb.id = v_billing.id;
  UPDATE public.cloned_voices AS cv
     SET error_message = 'qwen_audio_rejection_cleanup_claimed:' || v_token::text,
         updated_at = now()
   WHERE cv.id = p_clone_id
     AND cv.publisher_id = p_publisher_id;

  id := v_clone.id;
  publisher_id := v_clone.publisher_id;
  dashscope_voice_id := v_clone.dashscope_voice_id;
  ref_audio_path := v_clone.ref_audio_path;
  ref_audio_bucket := v_clone.ref_audio_bucket;
  claim_token := v_token;
  RETURN NEXT;
END;
$$;

-- Recover both crash windows: a persisted rejection that was never claimed,
-- and a cleanup claimant that died or recorded a retryable cleanup failure.
CREATE OR REPLACE FUNCTION public.claim_stale_qwen_audio_voice_rejections(
  p_stale_before timestamptz,
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  dashscope_voice_id text,
  ref_audio_path text,
  ref_audio_bucket text,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_candidate record;
BEGIN
  FOR v_candidate IN
    SELECT cv.id, cv.publisher_id
      FROM public.cloned_voices AS cv
      JOIN public.voice_clone_billing AS vcb
        ON vcb.id = cv.voice_clone_billing_id
       AND vcb.clone_id = cv.id
       AND vcb.publisher_id = cv.publisher_id
     WHERE cv.status = 'registering'
       AND cv.provider_adapter = 'qwen_audio'
       AND cv.provider_status = 'rejected'
       AND cv.dashscope_voice_id IS NOT NULL
       AND (
         cv.error_message = 'provider_registration_succeeded'
         OR cv.error_message LIKE 'qwen_audio_rejection_cleanup_claimed:%'
       )
       AND vcb.status = 'reserved'
       AND (
         (vcb.recovery_claim_token IS NULL AND cv.updated_at < p_stale_before)
         OR (
           vcb.recovery_claim_token IS NOT NULL
           AND vcb.recovery_claimed_at < p_claim_stale_before
         )
       )
     ORDER BY cv.updated_at, cv.id
     FOR UPDATE OF cv SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  LOOP
    RETURN QUERY
      SELECT claimed.id, claimed.publisher_id, claimed.dashscope_voice_id,
             claimed.ref_audio_path, claimed.ref_audio_bucket, claimed.claim_token
        FROM public.claim_qwen_audio_voice_rejection(
          v_candidate.id,
          v_candidate.publisher_id,
          p_claim_stale_before
        ) AS claimed;
  END LOOP;
END;
$$;

-- Cleanup failure is deliberately non-terminal: the reservation and claim stay
-- durable for a later cron lease. Only a token-matching successful cleanup may
-- enter the existing atomic release function.
CREATE OR REPLACE FUNCTION public.complete_qwen_audio_voice_rejection(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_claim_token uuid,
  p_cleanup_complete boolean
) RETURNS TABLE (outcome text, balance integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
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
    SELECT c.balance INTO balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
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
    SELECT c.balance INTO balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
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
$$;

-- Recovery callers need adapter state. A Qwen-Audio enrollment is chargeable
-- only after deployment reaches `ok`; `deploying` deliberately remains leased.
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
  provider_adapter text,
  provider_status text,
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
                     AND (cv.provider_adapter = 'qwen_tts_legacy' OR cv.provider_status = 'ok')
                THEN 'commit' ELSE 'release' END AS action
      FROM public.cloned_voices AS cv
      JOIN public.voice_clone_billing AS vcb
        ON vcb.id = cv.voice_clone_billing_id
       AND vcb.clone_id = cv.id
       AND vcb.publisher_id = cv.publisher_id
     WHERE vcb.status = 'reserved'
       AND (
         (cv.status = 'registering' AND cv.updated_at < p_stale_before AND (
           (cv.dashscope_voice_id IS NOT NULL
             AND cv.error_message = 'provider_registration_succeeded'
             AND (cv.provider_adapter = 'qwen_tts_legacy' OR cv.provider_status = 'ok'))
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
         claimed.dashscope_voice_id, claimed.provider_adapter, claimed.provider_status,
         claimed.ref_audio_path, claimed.ref_audio_bucket,
         claimed.credits_charged, claimed.credits_refunded, true,
         claimed.billing_id, claimed.action, claimed.token, claimed.error_message
    FROM claimed;
END;
$$;

DROP FUNCTION IF EXISTS public.claim_voice_clone_reconciliation_alerts(timestamptz, integer);
CREATE FUNCTION public.claim_voice_clone_reconciliation_alerts(
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  billing_id uuid,
  clone_id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  provider_adapter text,
  provider_status text,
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
       AND (vcb.reconciliation_delivery_state = 'pending'
         OR (vcb.reconciliation_delivery_state = 'leased'
           AND vcb.reconciliation_claimed_at < p_claim_stale_before))
     ORDER BY vcb.created_at, vcb.id
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.voice_clone_billing AS vcb
       SET reconciliation_delivery_state = 'leased', reconciliation_claim_token = gen_random_uuid(),
           reconciliation_claimed_at = now(), reconciliation_attempts = reconciliation_attempts + 1,
           updated_at = now()
      FROM candidates AS c
     WHERE vcb.id = c.id
     RETURNING vcb.*
  )
  SELECT claimed.id, claimed.clone_id, claimed.publisher_id, claimed.preferred_name,
         cv.dashscope_voice_id, cv.provider_adapter, cv.provider_status,
         claimed.reconciliation_claim_token
    FROM claimed
    LEFT JOIN public.cloned_voices AS cv ON cv.id = claimed.clone_id;
END;
$$;

DROP FUNCTION IF EXISTS public.claim_voice_clone_reconciliations(timestamptz, integer);
CREATE FUNCTION public.claim_voice_clone_reconciliations(
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  billing_id uuid,
  clone_id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  provider_adapter text,
  provider_status text,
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
       AND (vcb.resolution_claim_token IS NULL
         OR vcb.resolution_claimed_at < p_claim_stale_before)
     ORDER BY vcb.created_at, vcb.id
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.voice_clone_billing AS vcb
       SET resolution_claim_token = gen_random_uuid(), resolution_claimed_at = now(),
           resolution_attempts = resolution_attempts + 1, updated_at = now()
      FROM candidates AS c
     WHERE vcb.id = c.id
     RETURNING vcb.*
  )
  SELECT claimed.id, claimed.clone_id, claimed.publisher_id, claimed.preferred_name,
         cv.dashscope_voice_id, cv.provider_adapter, cv.provider_status,
         claimed.resolution_claim_token
    FROM claimed
    LEFT JOIN public.cloned_voices AS cv ON cv.id = claimed.clone_id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_stale_qwen_audio_voice_deployments(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_qwen_audio_voice_rejection(uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_stale_qwen_audio_voice_rejections(timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_qwen_audio_voice_rejection(uuid, uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.commit_voice_clone_charge(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_voice_clone_recovery(uuid, uuid, text, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_stale_qwen_audio_voice_deployments(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_qwen_audio_voice_rejection(uuid, uuid, timestamptz)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_stale_qwen_audio_voice_rejections(timestamptz, timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_qwen_audio_voice_rejection(uuid, uuid, uuid, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.commit_voice_clone_charge(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_voice_clone_recovery(uuid, uuid, text, uuid, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer)
  TO service_role;

COMMIT;
