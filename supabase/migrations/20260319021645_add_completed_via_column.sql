-- Track whether video completion came via webhook or polling fallback
ALTER TABLE ai_video_generations ADD COLUMN IF NOT EXISTS completed_via text;
