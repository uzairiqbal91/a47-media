-- Serialize private sample upload before the non-idempotent provider attempt.
CREATE OR REPLACE FUNCTION public.claim_voice_clone_sample_upload(
  p_clone_id uuid,
  p_publisher_id uuid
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
     AND error_message = 'voice_clone_creation_started'
     AND ref_audio_path IS NULL
     AND dashscope_voice_id IS NULL;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_voice_clone_sample_upload(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_voice_clone_sample_upload(uuid, uuid)
  TO service_role;
