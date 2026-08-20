-- Post-deploy finalizer for consumer voice cloning.
--
-- Apply ONLY after:
--   1. the service-managed application is deployed and stable;
--   2. clone mutations are quiesced;
--   3. the immutable copy manifest was applied and verified; and
--   4. the dual-read application passed its canary probes.
--
-- The single DO statement makes gates and revocations atomic. The ACCESS EXCLUSIVE lock
-- prevents a legacy writer from creating a new row between the gate and grant removal.
DO $voice_clone_finalizer$
BEGIN
  EXECUTE 'LOCK TABLE public.cloned_voices IN ACCESS EXCLUSIVE MODE';

  IF NOT EXISTS (
    SELECT 1
      FROM storage.buckets
     WHERE id = 'voice-clone-samples'
       AND public = false
       AND file_size_limit = 10485760
  ) THEN
    RAISE EXCEPTION 'private voice-clone-samples bucket gate failed';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.cloned_voices
     WHERE ref_audio_path IS NOT NULL
       AND ref_audio_bucket <> 'voice-clone-samples'
  ) THEN
    RAISE EXCEPTION 'legacy voice clone samples remain; apply and verify the immutable manifest';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.cloned_voices
     WHERE status IN ('registering', 'deleting')
  ) THEN
    RAISE EXCEPTION 'voice clone mutations are not quiescent';
  END IF;

  EXECUTE 'DROP POLICY IF EXISTS "Users can upload cloned voice samples" ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS "Users can read cloned voice samples" ON storage.objects';
  EXECUTE 'DROP POLICY IF EXISTS "Users can delete cloned voice samples" ON storage.objects';

  EXECUTE 'DROP POLICY IF EXISTS "Users can read their own cloned voices" ON public.cloned_voices';
  EXECUTE 'DROP POLICY IF EXISTS "Users can create their own cloned voices" ON public.cloned_voices';
  EXECUTE 'DROP POLICY IF EXISTS "Users can update their own cloned voices" ON public.cloned_voices';
  EXECUTE 'DROP POLICY IF EXISTS "Users can delete their own cloned voices" ON public.cloned_voices';

  EXECUTE 'REVOKE ALL ON TABLE public.cloned_voices FROM PUBLIC, anon, authenticated';
  EXECUTE 'GRANT ALL ON TABLE public.cloned_voices TO service_role';
END
$voice_clone_finalizer$;
