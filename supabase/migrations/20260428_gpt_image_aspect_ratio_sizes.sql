-- Add aspect ratio size values to ai_image_generations size check constraint.
-- GPT Image 2 via OpenRouter uses aspect ratios ('1:1', '9:16', '16:9') instead of
-- OpenAI-native pixel sizes. Old pixel-size rows are preserved for backwards compat.
--
-- DEPLOY ORDER: apply this migration BEFORE deploying the code that writes
-- '1:1', '9:16', '16:9'. Old code writing pixel sizes ('1024x1024' etc.) remains
-- valid — both old and new code work after this migration runs.
--
-- Pre-flight (REQUIRED before applying):
--   SELECT size, COUNT(*) FROM ai_image_generations GROUP BY size ORDER BY count DESC;
-- Every returned size MUST appear in the IN(...) list below. Abort if not.
--
-- Rollback: only safe if no rows with size IN ('1:1','9:16','16:9') exist.
--   Backfill or delete those rows before restoring the prior constraint.

BEGIN;

ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_size_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_size_check
  CHECK (size IN ('2K', '1:1', '9:16', '16:9', '1024x1024', '1024x1536', '1536x1024', '720x1440', '1440x720'));

COMMIT;
