-- ENG-721 Studio — reproducible private bucket for generated images/videos and uploaded references.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- Private: staff-only content served through signed URLs minted by authorized routes.
-- Writes are service-role only (createServiceClient bypasses storage RLS) → no storage.objects policies.
--
-- Idempotent.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'studio',
  'studio',
  false,
  209715200,  -- 200 MB; a 30 s 720p Seedance clip is well under 100 MB
  ARRAY['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime','video/webm']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
