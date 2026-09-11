-- MANUAL RUN ONLY (Supabase SQL Editor). Widen the provenance CHECK before deploying code that
-- writes GPT Image 2.5 rows. Preserve every existing allowed value: historical rows must remain
-- readable, and rollback must remove the application choices before considering any CHECK change.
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
    'gpt-image-2.5-flare',
    'gpt-image-2.5-sunburst',
    'gemini-3-pro-image',
    'gemini-3.1-flash-image'
  ));

COMMENT ON COLUMN ai_image_generations.model IS
  'Model used: seedream-5-0-260128 | dola-seedream-5-0-pro-260628 | gpt-image-2 | gpt-image-2.5-flare | gpt-image-2.5-sunburst | gemini-3-pro-image | gemini-3.1-flash-image';

COMMIT;
