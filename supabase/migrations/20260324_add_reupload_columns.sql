-- Migration: Add reupload columns for immediate CDN video serve
-- Plan: docs/plans/2026-03-24-feat-immediate-cdn-video-serve-plan.md
-- Deploy this BEFORE code changes to avoid constraint violations.

-- 1. Add new columns (instant on Postgres — no table rewrite)
ALTER TABLE ai_video_generations
  ADD COLUMN provider_video_url TEXT,
  ADD COLUMN reupload_status TEXT DEFAULT NULL,
  ADD COLUMN reupload_completed_at TIMESTAMPTZ;

-- 2. Add CHECK constraints to prevent garbage data
ALTER TABLE ai_video_generations
  ADD CONSTRAINT chk_reupload_status
  CHECK (reupload_status IS NULL OR reupload_status IN ('pending', 'uploading', 'completed', 'failed'));

ALTER TABLE ai_video_generations
  ADD CONSTRAINT chk_provider_video_url_not_empty
  CHECK (provider_video_url IS NULL OR provider_video_url != '');

-- 3. Partial index for cron query performance
CREATE INDEX idx_ai_video_reupload_pending
  ON ai_video_generations (completed_at)
  WHERE reupload_status = 'pending';

-- 4. Backfill existing completed rows
--    Only mark rows that have BOTH video_url AND storage_path as 'completed'
--    (rows with video_url but no storage_path are broken data)
UPDATE ai_video_generations
  SET reupload_status = 'completed'
  WHERE status = 'completed' AND video_url IS NOT NULL AND storage_path IS NOT NULL;
