-- Partial index for concurrency check queries that filter on status = 'processing'.
-- Eliminates sequential scans as content_outputs table grows.
CREATE INDEX IF NOT EXISTS idx_content_outputs_run_id_processing
  ON content_outputs (run_id)
  WHERE status = 'processing';
