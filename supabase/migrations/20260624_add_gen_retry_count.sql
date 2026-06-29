-- Bounded auto-retry for transient generation-time failures (e.g. DashScope
-- "Field required: input.media" / InvalidParameter when it can't fetch the
-- references). Counts how many times a generation has been re-submitted so the
-- reconcilers can retry a known-transient failure instead of finalizing it.
ALTER TABLE ai_video_generations
  ADD COLUMN IF NOT EXISTS gen_retry_count integer NOT NULL DEFAULT 0;
