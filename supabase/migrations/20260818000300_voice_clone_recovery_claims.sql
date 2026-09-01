-- Reclaim killed sample uploads and page provider-reconciliation alerts without
-- allowing concurrent requests/cron ticks to perform the same external effect.
CREATE OR REPLACE FUNCTION public.claim_or_reclaim_voice_clone_sample_upload(
  p_clone_id uuid,
  p_publisher_id uuid,
  p_stale_before timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.cloned_voices
     SET error_message = 'voice_clone_sample_upload_started',
         updated_at = now()
   WHERE id = p_clone_id
     AND publisher_id = p_publisher_id
     AND status = 'registering'
     AND ref_audio_path IS NULL
     AND dashscope_voice_id IS NULL
     AND (
       error_message = 'voice_clone_creation_started'
       OR (
         error_message = 'voice_clone_sample_upload_started'
         AND updated_at < p_stale_before
       )
     );

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_or_reclaim_voice_clone_sample_upload(uuid, uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_or_reclaim_voice_clone_sample_upload(uuid, uuid, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.claim_stale_voice_clone_provider_alerts(
  p_provider_stale_before timestamptz,
  p_alert_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  preferred_name text,
  attempt_marker text,
  attempt_updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT cv.id, cv.error_message AS attempt_marker, cv.updated_at AS attempt_updated_at
      FROM public.cloned_voices AS cv
     WHERE cv.status = 'registering'
       AND cv.dashscope_voice_id IS NULL
       AND (
         (
           cv.error_message = 'provider_registration_started'
           AND cv.updated_at < p_provider_stale_before
         )
         OR (
           cv.error_message = 'provider_reconciliation_alerting'
           AND cv.updated_at < p_alert_claim_stale_before
         )
       )
     ORDER BY cv.updated_at ASC, cv.id ASC
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.cloned_voices AS cv
       SET error_message = 'provider_reconciliation_alerting',
           updated_at = now()
      FROM candidates AS candidate
     WHERE cv.id = candidate.id
     RETURNING cv.id, cv.publisher_id, cv.preferred_name,
               candidate.attempt_marker, candidate.attempt_updated_at
  )
  SELECT claimed.id, claimed.publisher_id, claimed.preferred_name,
         claimed.attempt_marker, claimed.attempt_updated_at
    FROM claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stale_voice_clone_provider_alerts(timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_provider_alerts(timestamptz, timestamptz, integer)
  TO service_role;
