-- Private Canva/PPTX export bucket.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the replay harness intentionally
-- contains only the public schema and has no storage.buckets.
--
-- No storage.objects policies are created; service-role writes and signed URLs
-- are the only access path.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'content-exports',
  'content-exports',
  false,
  52428800,
  ARRAY['application/vnd.openxmlformats-officedocument.presentationml.presentation']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
