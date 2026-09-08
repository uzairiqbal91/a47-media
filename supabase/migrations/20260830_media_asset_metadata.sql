CREATE TABLE public.media_asset_metadata (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('image', 'video', 'voice')),
  generation_id uuid NOT NULL,
  display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 120),
  is_favorite boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publisher_id, media_type, generation_id)
);
ALTER TABLE public.media_asset_metadata ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER media_asset_metadata_updated_at BEFORE UPDATE ON public.media_asset_metadata FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE POLICY "Users can select own media metadata" ON public.media_asset_metadata FOR SELECT USING (publisher_id = auth.uid());
CREATE POLICY "Users can insert own media metadata" ON public.media_asset_metadata FOR INSERT WITH CHECK (publisher_id = auth.uid());
CREATE POLICY "Users can update own media metadata" ON public.media_asset_metadata FOR UPDATE USING (publisher_id = auth.uid()) WITH CHECK (publisher_id = auth.uid());
CREATE POLICY "Users can delete own media metadata" ON public.media_asset_metadata FOR DELETE USING (publisher_id = auth.uid());
