-- Partial index for queue system queries that filter by status globally (no publisher_id).
-- Covers: drain active count, drain pending fetch, queue position, POST global count.
-- Partial index stays small — only active rows indexed, not completed/failed/cancelled.
CREATE INDEX IF NOT EXISTS idx_ai_video_gens_status_active
  ON ai_video_generations(status, created_at ASC)
  WHERE status IN ('pending', 'processing', 'downloading');
