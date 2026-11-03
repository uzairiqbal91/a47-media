-- ENG-1495 — the `ai_videos` bucket accepts `video/webm` (BiRefNet video background removal returns
-- WebM with an alpha channel).
--
-- Moved out of supabase/migrations/20261022_01_background_removals.sql by ENG-1864: the
-- real-Postgres replay harness has no storage.buckets, so a bucket write there failed fresh-replay
-- for every later migration. Already applied on staging and production (24 Oct, with that file).
--
-- Apply through the Supabase SQL editor or the infrastructure lane. Idempotent.
UPDATE storage.buckets
   SET allowed_mime_types = array_append(allowed_mime_types, 'video/webm')
 WHERE id = 'ai_videos' AND NOT ('video/webm' = ANY (allowed_mime_types));
