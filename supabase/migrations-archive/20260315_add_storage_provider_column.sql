ALTER TABLE public.ai_video_generations
  ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'supabase'
  CONSTRAINT ai_video_gens_storage_provider_check
  CHECK (storage_provider IN ('supabase', 'tos'));

COMMENT ON COLUMN public.ai_video_generations.storage_provider IS
  'Where the video file is stored. Old videos default to supabase. New videos use VIDEO_STORAGE_PROVIDER env var.';
