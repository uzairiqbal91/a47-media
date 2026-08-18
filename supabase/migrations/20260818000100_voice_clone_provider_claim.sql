-- Serialize the single non-idempotent provider enrollment attempt for a clone.
-- The durable marker is intentionally visible to the stale-clone reaper while
-- direct table access remains service-only.
CREATE OR REPLACE FUNCTION public.claim_voice_clone_provider_attempt(
  p_clone_id uuid,
  p_publisher_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.cloned_voices
     SET error_message = 'provider_registration_started',
         updated_at = now()
   WHERE id = p_clone_id
     AND publisher_id = p_publisher_id
     AND status = 'registering'
     AND error_message = 'voice_clone_creation_started'
     AND dashscope_voice_id IS NULL
     AND ref_audio_path IS NOT NULL;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_voice_clone_provider_attempt(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_provider_attempt(uuid, uuid)
  TO service_role;
