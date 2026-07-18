-- Add model + quality columns to ai_image_generations for GPT Image 2 support.
-- Expands size CHECK constraint to include GPT Image 2 sizes.
-- Follows pattern from 20260414_add_seedance2_models.sql.
--
-- Pre-flight: verify constraint name before running:
--   SELECT conname FROM pg_constraint
--   WHERE conrelid = 'ai_image_generations'::regclass
--     AND contype = 'c' AND conname LIKE '%size%';

BEGIN;

-- 1. Add model column (default = existing Seedream model for backfill)
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT 'seedream-5-0-260128';

-- 2. Add model CHECK constraint
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check
  CHECK (model IN ('seedream-5-0-260128', 'gpt-image-2'));

-- 3. Add quality column (NULL for Seedream, set for GPT Image 2)
ALTER TABLE ai_image_generations
  ADD COLUMN IF NOT EXISTS quality TEXT
  CHECK (quality IS NULL OR quality IN ('low', 'medium', 'high'));

-- 4. Expand size CHECK to include GPT Image 2 sizes
ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN ('1024x1024', '1440x720', '720x1440', '2K', '1024x1536', '1536x1024'));

COMMENT ON COLUMN ai_image_generations.model IS 'Model used: seedream-5-0-260128 | gpt-image-2';
COMMENT ON COLUMN ai_image_generations.quality IS 'GPT Image 2 only: low | medium | high. NULL for Seedream.';

COMMIT;
