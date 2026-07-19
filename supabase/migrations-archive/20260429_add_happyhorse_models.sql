-- Add HappyHorse 1.0 model IDs to the video generation model constraint
-- Pattern from: supabase/migrations/20260414_add_seedance2_models.sql
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN (
    'seedance-1-5',
    'seedance-2-0',
    'seedance-2-0-fast',
    'wan-2-6-t2v',
    'wan2.7-t2v',
    'wan2.7-i2v',
    'wan2.7-r2v',
    'happyhorse-1.0-t2v',
    'happyhorse-1.0-i2v',
    'happyhorse-1.0-r2v',
    'happyhorse-1.0-video-edit'  -- reserved for future video-edit feature; not currently used in code
  ));
