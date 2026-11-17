-- ENG-2140 — MANUAL RUN ONLY (Supabase SQL Editor). Widen the provenance CHECK before deploying code
-- that writes Seedream 5.5 rows. Every existing allowed value is kept so historical rows stay valid.
--
-- Pre-flight: diff the live definition against the list below. Any value live and absent here
-- must be ADDED before running, or VALIDATE CONSTRAINT fails.
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--   WHERE conrelid = 'public.ai_image_generations'::regclass
--     AND conname = 'ai_image_generations_model_check';

BEGIN;

ALTER TABLE public.ai_image_generations
  DROP CONSTRAINT IF EXISTS ai_image_generations_model_check;
ALTER TABLE public.ai_image_generations
  ADD CONSTRAINT ai_image_generations_model_check CHECK (
    model IN (
      'seedream-5-0-260128', 'dola-seedream-5-0-pro-260628', 'dola-seedream-5-5-261028',
      'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst',
      'gemini-3-pro-image', 'gemini-3.1-flash-image',
      'birefnet-v2'
    )
  ) NOT VALID;
ALTER TABLE public.ai_image_generations
  VALIDATE CONSTRAINT ai_image_generations_model_check;

COMMIT;
