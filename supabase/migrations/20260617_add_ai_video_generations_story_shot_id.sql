-- Per-shot render history for Story Studio model comparison.
-- A shot's video_generation_id only points at the LATEST render, so re-rendering
-- on a different model orphaned the previous clip. Stamp each Story Studio render
-- with its shot so all variants (HappyHorse / Wan / Seedance, same prompt+refs)
-- are recoverable and comparable. Nullable; only set for source='story-studio'.
-- LOAD-BEARING: submitShotRender now inserts story_shot_id — run this before
-- deploying or shot renders will 500 on the missing column.
ALTER TABLE ai_video_generations ADD COLUMN IF NOT EXISTS story_shot_id UUID;

CREATE INDEX IF NOT EXISTS idx_ai_video_generations_story_shot_id
  ON ai_video_generations (story_shot_id)
  WHERE story_shot_id IS NOT NULL;

-- Verification:
--   SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_name = 'ai_video_generations' AND column_name = 'story_shot_id';
--   -- expect: story_shot_id | uuid
