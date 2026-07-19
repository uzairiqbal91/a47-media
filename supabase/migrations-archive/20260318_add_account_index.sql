-- Add account_index to track which BytePlus account submitted each job
-- Nullable for backwards compat with existing rows (NULL = legacy single-key)
ALTER TABLE ai_video_generations
ADD COLUMN account_index INTEGER;

-- Partial index for per-account concurrency counting (only active BytePlus jobs)
CREATE INDEX idx_ai_videos_account_active
ON ai_video_generations (account_index, status)
WHERE status = 'processing';
