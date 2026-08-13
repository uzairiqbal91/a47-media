-- ENG-197 follow-up — reproducible private `brand-fonts` bucket definition.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
-- (It arrived inside 20260731_brand_kit_fonts.sql and broke fresh-replay there.)
--
-- Idempotent and service-role only: no storage.objects policies are created.
--
-- Font objects live at: {client_workspace_id}/{brand_kit_id}/{sha256}.{ext}
-- Uploads and signed URL creation remain service-role-only behind an authorized server route.

-- Private because client-uploaded fonts may be commercially licensed and must not be exposed
-- through a public object URL. Ten MiB is intentionally generous for a single font face.
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'brand-fonts',
  'brand-fonts',
  false,
  10485760,
  ARRAY[
    'font/ttf',
    'font/otf',
    'font/woff',
    'font/woff2',
    'application/font-sfnt',
    'application/vnd.ms-opentype',
    'application/octet-stream'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Post-apply verification (read-only):
--   SELECT id, public, file_size_limit, allowed_mime_types
--   FROM storage.buckets WHERE id = 'brand-fonts';
