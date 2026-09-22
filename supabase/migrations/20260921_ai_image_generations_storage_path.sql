-- ENG-691: durable Studio image object path (Voice/video pattern).
-- Additive. Does not flip storage.buckets.public.
--
-- Apply on STAGING (tizwxetsanhgrwuzldim) first. Do not run on production
-- (cfsktcwxalknmohpuocg) until Haris promotes staging → main.
--
-- Pre-flight:
--   SELECT column_name FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'ai_image_generations'
--     AND column_name = 'storage_path';
-- Expect 0 rows before this file, 1 row after.

BEGIN;

ALTER TABLE public.ai_image_generations
  ADD COLUMN IF NOT EXISTS storage_path text;

COMMENT ON COLUMN public.ai_image_generations.storage_path IS
  'Owner-folder object path in ai-generated-images, e.g. {publisher_id}/{id}.png. Durable pointer; never store a signed URL here.';

-- Backfill from existing public URLs. Query-string tokens (if any) are stripped.
UPDATE public.ai_image_generations
SET storage_path = nullif(
  split_part(
    substring(image_url from '/storage/v1/object/public/ai-generated-images/(.+)$'),
    '?',
    1
  ),
  ''
)
WHERE storage_path IS NULL
  AND image_url LIKE '%/storage/v1/object/public/ai-generated-images/%'
  AND split_part(
    substring(image_url from '/storage/v1/object/public/ai-generated-images/(.+)$'),
    '?',
    1
  ) LIKE publisher_id::text || '/%';

COMMIT;
