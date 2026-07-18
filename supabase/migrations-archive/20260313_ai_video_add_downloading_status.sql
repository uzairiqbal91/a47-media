-- Add 'downloading' to ai_video_generations status check constraint.
-- The CAS idempotency guard uses 'downloading' as an intermediate status
-- to prevent webhook and polling from racing on the same video row.
-- See: docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md

ALTER TABLE ai_video_generations
  DROP CONSTRAINT ai_video_generations_status_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_status_check
  CHECK (status IN ('pending', 'processing', 'completing', 'downloading', 'completed', 'failed', 'cancelled'));
