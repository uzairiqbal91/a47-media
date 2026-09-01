-- Lease stale clone registrations before provider/storage cleanup or refunding.
-- Provider attempts without a durable ID are deliberately excluded: DashScope
-- offers no safe lookup/idempotency key, so the reconciliation-alert claim owns them.
CREATE OR REPLACE FUNCTION public.claim_stale_voice_clone_reaps(
  p_stale_before timestamptz,
  p_claim_stale_before timestamptz,
  p_limit integer DEFAULT 25
) RETURNS TABLE (
  id uuid,
  publisher_id uuid,
  preferred_name text,
  dashscope_voice_id text,
  ref_audio_path text,
  credits_charged integer,
  credits_refunded boolean,
  debit_confirmed boolean,
  claim_marker text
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
     WHERE (
       (
         cv.status = 'registering'
         AND cv.updated_at < p_stale_before
         AND (
           cv.dashscope_voice_id IS NOT NULL
           OR (
             cv.dashscope_voice_id IS NULL
             AND cv.error_message IN (
               'voice_clone_creation_started',
               'voice_clone_sample_upload_started'
             )
           )
         )
       ) OR (
         cv.status = 'failed'
         AND cv.error_message LIKE 'voice_clone_reaper_claimed:%'
         AND cv.updated_at < p_claim_stale_before
       )
     )
       -- A paid recovery may not mutate state or external assets until the exact debit is proven.
       AND cv.credits_charged > 0
       AND EXISTS (
         SELECT 1
           FROM public.credit_transactions AS ct
          WHERE ct.publisher_id = cv.publisher_id
            AND ct.type = 'deduction'
            AND ct.dedupe_id = cv.id
            AND ct.amount = -cv.credits_charged
       )
     ORDER BY cv.updated_at ASC, cv.id ASC
     FOR UPDATE SKIP LOCKED
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
  ), claimed AS (
    UPDATE public.cloned_voices AS cv
       SET status = 'failed',
           error_code = 'timeout',
           error_message = 'voice_clone_reaper_claimed:' || gen_random_uuid()::text,
           updated_at = now()
      FROM candidates AS candidate
     WHERE cv.id = candidate.id
     RETURNING cv.id, cv.publisher_id, cv.preferred_name,
               cv.dashscope_voice_id, cv.ref_audio_path,
               cv.credits_charged, cv.credits_refunded, cv.error_message
  )
  SELECT claimed.id, claimed.publisher_id, claimed.preferred_name,
         claimed.dashscope_voice_id, claimed.ref_audio_path,
         claimed.credits_charged, claimed.credits_refunded,
         claimed.credits_charged > 0 AND EXISTS (
           SELECT 1
             FROM public.credit_transactions AS ct
            WHERE ct.publisher_id = claimed.publisher_id
              AND ct.type = 'deduction'
              AND ct.dedupe_id = claimed.id
              AND ct.amount = -claimed.credits_charged
         ) AS debit_confirmed,
         claimed.error_message AS claim_marker
    FROM claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stale_voice_clone_reaps(timestamptz, timestamptz, integer)
  TO service_role;
