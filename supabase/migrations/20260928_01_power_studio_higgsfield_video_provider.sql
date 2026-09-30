-- Power Studio Seedance 2.5 can execute on Higgsfield while the row stays in
-- ai_video_generations (publisher credits). BytePlus rows are unchanged.
ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;

ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check CHECK (
    provider IN ('byteplus', 'dashscope', 'google', 'kling', 'fal', 'higgsfield')
  );
