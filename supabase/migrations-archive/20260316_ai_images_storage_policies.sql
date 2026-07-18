-- ============================================================
-- Storage policies for ai-generated-images bucket
-- Path pattern: {publisherId}/{imageId}.{ext}
-- ============================================================

-- Create bucket if it doesn't exist
INSERT INTO storage.buckets (id, name, public)
VALUES ('ai-generated-images', 'ai-generated-images', true)
ON CONFLICT (id) DO NOTHING;

-- Public read access (images are viewable by anyone with the URL)
CREATE POLICY "Public read for ai-generated-images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'ai-generated-images');

-- Users can upload to their own folder only
CREATE POLICY "Users can upload to own folder in ai-generated-images"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'ai-generated-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can delete their own files only
CREATE POLICY "Users can delete own files in ai-generated-images"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'ai-generated-images'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
