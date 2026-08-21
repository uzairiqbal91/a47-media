-- Preserve existing Qwen-TTS clones while recording the adapter and deployment
-- state needed by the Qwen-Audio enrollment flow.
ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS provider_adapter text NOT NULL DEFAULT 'qwen_tts_legacy',
  ADD COLUMN IF NOT EXISTS provider_status text;

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_provider_adapter_check
  CHECK (provider_adapter IN ('qwen_tts_legacy', 'qwen_audio'));

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_provider_status_check
  CHECK (provider_status IS NULL OR provider_status IN ('deploying', 'ok', 'rejected', 'unknown'));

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
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliation_alerts(timestamptz, integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_reconciliations(timestamptz, integer)
  TO service_role;
