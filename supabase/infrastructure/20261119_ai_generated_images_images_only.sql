-- ENG-2124 item 3 — the ai-generated-images bucket accepts pictures only: JPEG, PNG, WebP and GIF,
-- up to 10 MB. Existing files are not touched: the list only applies to new uploads.
--
-- Moved out of supabase/migrations/20261119_01_ai_generated_images_images_only.sql by ENG-2494:
-- the real-Postgres replay harness has no storage.buckets, so a bucket write there failed
-- fresh-replay for every later migration. Already applied on staging and production (both checked
-- on 30 Nov 2026: 10485760 bytes, the four image types below).
--
-- Not billing. Apply through the Supabase SQL editor or the infrastructure lane. Idempotent.
UPDATE storage.buckets
SET file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
WHERE id = 'ai-generated-images';

-- Check:
--   SELECT file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = 'ai-generated-images';
