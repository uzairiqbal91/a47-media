-- ENG-721 Studio — reproducible private bucket for generated images/videos and uploaded references.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- Private: staff-only content served through signed URLs minted by authorized routes.
-- Writes are service-role only (createServiceClient bypasses storage RLS) → no storage.objects policies.
-- The one exception is a clip upload (ENG-831): the browser writes one file under incoming/ with a
-- one-time signed upload token the server mints for a path it chose.
--
-- Idempotent.
--
-- ENG-831: reference clips arrive from the browser as whatever a phone or editor made (MOV, WebM,
-- M4V, MP3, M4A, WAV) and are converted to MP4 or WAV on arrival, so both sets are allowed.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'studio',
  'studio',
  false,
  209715200,  -- 200 MB; a 30 s 720p Seedance clip is well under 100 MB
  ARRAY[
    'image/jpeg','image/png','image/webp','image/gif',
    'video/mp4','video/quicktime','video/webm','video/x-m4v',
    'audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/wave','audio/mp4','audio/x-m4a'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
