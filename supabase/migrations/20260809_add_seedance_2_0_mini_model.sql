-- ENG-260 — admit the Seedance 2.0 Mini internal model id.
--
-- MANUAL RUN ONLY. Inspect the live database before executing this migration; repository
-- history is not authoritative because production SQL is sometimes applied by hand.
--
-- Preflight (read-only):
--   SELECT pg_get_constraintdef(oid) AS current_definition
--   FROM pg_constraint
--   WHERE conrelid = 'ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
--
--   SELECT model, count(*) AS rows, count(*) FILTER (
--     WHERE status IN ('pending', 'processing', 'downloading')
--   ) AS active_rows
--   FROM ai_video_generations
--   GROUP BY model
--   ORDER BY model;
--
-- Stop if the live constraint contains any value absent from the replacement list below.
-- Add that live-only value before running; this migration must only widen the constraint.

BEGIN;

ALTER TABLE ai_video_generations
  DROP CONSTRAINT IF EXISTS ai_video_generations_model_check;

ALTER TABLE ai_video_generations
  ADD CONSTRAINT ai_video_generations_model_check CHECK (
    model IN (
      'seedance-1-5', 'seedance-2-0', 'seedance-2-0-fast', 'seedance-2-0-mini',
      'wan-2-6-t2v', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v',
      'happyhorse-1.0-t2v', 'happyhorse-1.0-i2v', 'happyhorse-1.0-r2v', 'happyhorse-1.0-video-edit',
      'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v',
      'gemini-omni-flash',
      'kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni', 'kling-3-0-motion'
    )
  ) NOT VALID;

ALTER TABLE ai_video_generations
  VALIDATE CONSTRAINT ai_video_generations_model_check;

COMMIT;

-- Verification (read-only):
--   SELECT convalidated, pg_get_constraintdef(oid) AS definition
--   FROM pg_constraint
--   WHERE conrelid = 'ai_video_generations'::regclass
--     AND conname = 'ai_video_generations_model_check';
-- Expect convalidated = true and the definition to include 'seedance-2-0-mini'.
--
-- Do not roll back the constraint while Mini rows exist. First hide Mini in the application,
-- stop new submissions, and drain or explicitly resolve every active Mini row.
