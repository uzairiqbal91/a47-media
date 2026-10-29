-- ENG-1783 — files for the public portfolio at a47media.com/showcase. Public on purpose: every
-- visitor plays these videos and sees these pictures. Nothing private ever goes here.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- Layout (src/lib/portfolio/pieces.ts): incoming/{userId}/{id}.{ext} is a staff upload waiting to
-- be converted; pieces/{id}/full.mp4|full.webp, loop.mp4 and poster.jpg are what the page shows.
-- Uploads come straight from the browser through a signed upload URL the server issues to staff, so
-- the limit is the largest original a staff member may add. Writes are service-role only. There is
-- no policy on storage.objects at all: a public bucket serves its files by URL without one, and
-- leaving out a SELECT policy keeps the bucket from being listed (so an upload not yet shown stays unlisted).
--
-- Idempotent.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'portfolio',
  'portfolio',
  true,
  209715200,
  ARRAY['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
