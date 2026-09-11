-- FAL is the execution provider for newly submitted Kling-family generations.
-- Existing `kling` rows remain valid so in-flight and historical direct jobs can reconcile.
ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;

ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check CHECK (
    provider IN ('byteplus', 'dashscope', 'google', 'kling', 'fal')
  );
