-- Migration: Add Wan 2.7 multi-model video generation support
-- MUST run BEFORE deploying code that references wan2.7-* models

-- 1. Drop and recreate model CHECK to include Wan 2.7 models
-- (Verify constraint name: SELECT conname FROM pg_constraint WHERE conrelid = 'ai_video_generations'::regclass;)
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check
  CHECK (model IN ('seedance-1-5', 'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v'));

-- 2. Raise prompt char limit from 1500 → 5000 (Wan 2.7 supports 5000 chars)
-- Seedance 1500 limit enforced at application layer
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_prompt_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_prompt_check
  CHECK (char_length(prompt) BETWEEN 1 AND 5000);

-- 3. Add provider column for routing poll/drain logic
ALTER TABLE ai_video_generations
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'byteplus';

-- 4. Backfill existing rows: Seedance → byteplus, Wan 2.6 → dashscope
UPDATE ai_video_generations SET provider = 'dashscope' WHERE model = 'wan-2-6-t2v';

-- 5. Add CHECK for provider values (strict allowlist)
ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_provider_check
  CHECK (provider IN ('byteplus', 'dashscope'));

-- 6. Add status CHECK update to include 'downloading' if not already present
-- (migration 20260313 may have already added this — safe to re-add with IF NOT EXISTS pattern)
ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_status_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_status_check
  CHECK (status IN ('pending', 'processing', 'completing', 'downloading', 'completed', 'failed', 'cancelled'));

-- 7. Composite index for history queries with model/provider filtering
CREATE INDEX IF NOT EXISTS idx_video_gens_user_provider_model_created
  ON ai_video_generations (publisher_id, provider, model, created_at DESC);
