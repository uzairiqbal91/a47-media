-- Create figma_templates storage bucket with RLS policies
-- Also adds CHECK constraints on enum columns for data integrity

-- Storage bucket
INSERT INTO storage.buckets (id, name, public)
VALUES ('figma_templates', 'figma_templates', true)
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: users can upload to their own folder
CREATE POLICY "Users can upload own template assets"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Storage RLS: public read access for template assets
CREATE POLICY "Public read access for template assets"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'figma_templates');

-- Storage RLS: users can delete own assets
CREATE POLICY "Users can delete own template assets"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Storage RLS: users can update own assets (for upsert)
CREATE POLICY "Users can update own template assets"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'figma_templates'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- CHECK constraints on enum columns
ALTER TABLE figma_templates
  ADD CONSTRAINT chk_background_type
  CHECK (background_type IN ('none', 'solid', 'gradient'));

ALTER TABLE figma_template_layers
  ADD CONSTRAINT chk_layer_type
  CHECK (layer_type IN ('text', 'image', 'decorative', 'overlay', 'shape'));

ALTER TABLE figma_template_layers
  ADD CONSTRAINT chk_text_align
  CHECK (text_align IS NULL OR text_align IN ('left', 'center', 'right'));
