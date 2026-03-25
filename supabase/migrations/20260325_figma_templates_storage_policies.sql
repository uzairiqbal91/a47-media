-- ============================================================
-- Storage policies for figma_templates bucket
-- Allows client-side image uploads (bypasses Vercel body size limit)
-- Path pattern: {publisher_id}/{template_id_or_staging}/...
-- ============================================================

-- Create the bucket (idempotent — skips if already exists)
INSERT INTO storage.buckets (id, name, public)
VALUES ('figma_templates', 'figma_templates', true)
ON CONFLICT (id) DO NOTHING;

-- Users can read any file (public URLs for template assets/previews)
CREATE POLICY "Public read access for figma_templates"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'figma_templates');

-- Users can upload into their own folder: {uid}/*
CREATE POLICY "Users can upload to own folder in figma_templates"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can update (upsert) files in their own folder
CREATE POLICY "Users can update own files in figma_templates"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can delete from their own folder: {uid}/*
CREATE POLICY "Users can delete own files in figma_templates"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
