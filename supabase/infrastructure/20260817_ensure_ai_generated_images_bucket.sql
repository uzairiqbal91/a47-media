-- AI Images — private bucket for generated images and references.
-- ENG-691: objects are owner-only. The browser receives a signed URL at read time.
-- A public bucket here is the User B leak. Do not set public = true.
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
VALUES ('ai-generated-images', 'ai-generated-images', false)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public;

-- No public SELECT. Authenticated users may upload/delete only objects under
-- their own {user_id}/ folder; server-side generation uses the service role
-- and bypasses these policies.
DROP POLICY IF EXISTS "Public read for ai-generated-images" ON storage.objects;

DO $$
BEGIN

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
