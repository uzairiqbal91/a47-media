-- ENG-450 private bucket. Apply manually to staging project tizwxetsanhgrwuzldim.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'image-layer-assets',
  'image-layer-assets',
  false,
  31457280,
  ARRAY['image/png', 'image/jpeg']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- No storage.objects policies are intentional. Browser clients cannot enumerate,
-- upload, or read these objects. Authorized server routes issue short-lived signed URLs.
