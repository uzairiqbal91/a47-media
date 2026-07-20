-- APPLIED TO PROD 2026-07-20 (Ken, Supabase SQL Editor) — verified live: Pro insert
-- succeeds post-apply; full Pro generation completed in 153.2s on dev smoke.
--
-- Widen ai_image_generations model CHECK for Seedream 5.0 Pro (AI Images studio).
-- The 20260422 migration (see migrations-archive) added this CHECK; the current
-- live definition (baseline/0001_public_schema.sql, verified empirically 2026-07-20:
-- Pro insert fails 23514, Lite control succeeds) is:
--   CHECK (model = ANY (ARRAY['seedream-5-0-260128'::text, 'gpt-image-2'::text]))
-- Live data holds exactly those two values (3,612 + 415 rows, checked 2026-07-20).
--
-- MANUAL RUN ONLY (Supabase SQL Editor). Pre-flight, verify the constraint def:
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'public.ai_image_generations'::regclass AND conname = 'ai_image_generations_model_check';

BEGIN;

ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check
  CHECK (model IN ('seedream-5-0-260128', 'dola-seedream-5-0-pro-260628', 'gpt-image-2'));

COMMENT ON COLUMN ai_image_generations.model IS 'Model used: seedream-5-0-260128 | dola-seedream-5-0-pro-260628 | gpt-image-2';

COMMIT;
