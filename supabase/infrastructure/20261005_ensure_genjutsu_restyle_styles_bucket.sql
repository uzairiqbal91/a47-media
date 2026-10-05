-- Restyle style pictures. Public on purpose: the picker shows them in the browser.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- Object name is the style id plus .webp, matching src/lib/ai/genjutsu-restyle-styles.ts.
-- catalog.json in the same bucket lists id and name.
-- Writes are service-role only. There is no insert, update, or delete policy.
--
-- Idempotent.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'genjutsu-restyle-styles',
  'genjutsu-restyle-styles',
  true,
  2097152,
  ARRAY['image/webp', 'application/json']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Public read for genjutsu-restyle-styles'
  ) THEN
    CREATE POLICY "Public read for genjutsu-restyle-styles"
      ON storage.objects FOR SELECT
      USING (bucket_id = 'genjutsu-restyle-styles');
  END IF;
END
$$;
