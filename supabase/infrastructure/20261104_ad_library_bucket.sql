-- ENG-1875 — files for the competitor ad library (`public.ad_library_items`, staff only).
--
-- Private: these are other brands' ads, kept as an internal research record. Read through signed
-- links that server code (service role) issues to staff. Writes are service-role only. There is no
-- policy on storage.objects for this bucket at all, so no signed-in user or anonymous visitor can
-- list, read or write it directly. Kept apart from `ai_videos`, which holds clients' own media.
-- 50 MB per file, as `ai_videos` enforces for kept source clips.
--
-- Layout: <category>/<source>/<source_ad_id>.<ext> (slideshow images: <source_ad_id>-<n>.jpg).
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane. Do not move this into
-- supabase/migrations/: the real-Postgres replay harness has no storage.buckets. Idempotent.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ad-library',
  'ad-library',
  false,
  52428800,
  ARRAY['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
