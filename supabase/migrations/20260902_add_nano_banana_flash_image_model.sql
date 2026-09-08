-- MANUAL RUN ONLY (Supabase SQL Editor). Widen the provenance CHECK before deploying code that
-- writes Gemini 3.1 Flash Image rows. Preserve every existing allowed value: historical rows must
-- remain readable and a rollback must remove the application choice before considering any CHECK
-- change, never narrow this constraint after Flash rows exist.
--
-- Pre-flight:
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'public.ai_image_generations'::regclass
--     AND conname = 'ai_image_generations_model_check';

BEGIN;

ALTER TABLE ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;

ALTER TABLE ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check
  CHECK (model IN (
    'seedream-5-0-260128',
    'dola-seedream-5-0-pro-260628',
    'gpt-image-2',
    'gemini-3-pro-image',
    'gemini-3.1-flash-image'
  ));

COMMENT ON COLUMN ai_image_generations.model IS
  'Model used: seedream-5-0-260128 | dola-seedream-5-0-pro-260628 | gpt-image-2 | gemini-3-pro-image | gemini-3.1-flash-image';

COMMIT;
