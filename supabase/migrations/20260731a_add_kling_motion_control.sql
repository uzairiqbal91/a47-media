-- Kling 3.0 Motion Control — fourth Kling model (ENG-205, pulled forward from ENG-208 by Ken).
-- Widens the model CHECK on ai_video_generations to admit 'kling-3-0-motion'.
-- Additive: keeps every existing value. The provider CHECK already admits 'kling'.
--
-- MANUAL RUN ONLY — Ken applies this in the Supabase SQL Editor (never apply_migration).
-- Requires 20260731_add_kling_video_models.sql to have been applied FIRST (it has been,
-- verified against prod pg_constraint 2026-07-31). Same rule as that file: this list
-- REPLACES prod's — run the probe in its header first if there is any doubt about drift
-- since the last verification.

ALTER TABLE ai_video_generations DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;
ALTER TABLE ai_video_generations ADD CONSTRAINT ai_video_generations_model_check CHECK (
  model IN (
    'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast',
    'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
    'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
    'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
    'gemini-omni-flash',
    'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion'
  )
);

-- Verify:
--   SELECT pg_get_constraintdef(oid)
--   FROM pg_constraint
--   WHERE conrelid = 'ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
-- Expect the list to end with 'kling-3-0-motion'.
