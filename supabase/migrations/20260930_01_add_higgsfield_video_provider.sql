-- Customer Seedance overflow may run on Higgsfield before fal (ENG-919).
ALTER TABLE public.ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_provider_check;

ALTER TABLE public.ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check CHECK (
    provider IN ('byteplus', 'dashscope', 'google', 'kling', 'fal', 'higgsfield')
  );
