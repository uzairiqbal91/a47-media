-- AI Images — reproducible public bucket for generated images and references.
--
-- Apply through the Supabase SQL editor or infrastructure deployment lane.
-- Do not move this into supabase/migrations/: the real-Postgres replay harness
-- intentionally contains only the public schema and has no storage.buckets.
--
-- This supersedes the equivalent archived setup. The application uses this
-- exact bucket name in src/lib/ai/ai-image-models.ts.
--
-- Idempotent.

INSERT INTO storage.buckets (id, name, public)
VALUES ('ai-generated-images', 'ai-generated-images', true)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public;

-- Generated images are intentionally public by URL. Authenticated users may
-- upload/delete only objects under their own {user_id}/ folder; server-side
-- generation uses the service role and bypasses these policies.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Public read for ai-generated-images'
  ) THEN
    CREATE POLICY "Public read for ai-generated-images"
      ON storage.objects FOR SELECT
      USING (bucket_id = 'ai-generated-images');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Users can upload to own folder in ai-generated-images'
  ) THEN
    CREATE POLICY "Users can upload to own folder in ai-generated-images"
      ON storage.objects FOR INSERT
      WITH CHECK (
        bucket_id = 'ai-generated-images'
        AND auth.uid()::text = (storage.foldername(name))[1]
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Users can delete own files in ai-generated-images'
  ) THEN
    CREATE POLICY "Users can delete own files in ai-generated-images"
      ON storage.objects FOR DELETE
      USING (
        bucket_id = 'ai-generated-images'
        AND auth.uid()::text = (storage.foldername(name))[1]
      );
  END IF;
END
$$;
