-- Add HappyHorse 1.1 model IDs to the video generation model constraint.
-- Pattern from: supabase/migrations/20260429_add_happyhorse_models.sql
-- Additive only — every existing value is preserved so historical 1.0 rows
-- (and all other models) still resolve. Verified live constraint 2026-06-24.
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
    'happyhorse-1.0-video-edit',  -- reserved; not used in code
    'happyhorse-1.1-t2v',
    'happyhorse-1.1-i2v',
    'happyhorse-1.1-r2v'
  ));
