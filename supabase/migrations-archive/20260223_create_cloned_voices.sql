-- Create cloned_voices table for voice cloning feature
CREATE TABLE IF NOT EXISTS cloned_voices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dashscope_voice_id TEXT,
  dashscope_model TEXT NOT NULL DEFAULT 'qwen3-tts-vc-2026-01-22',
  preferred_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'registering' CHECK (status IN ('registering', 'ready', 'failed')),
  ref_audio_path TEXT,
  ref_text TEXT,
  sample_duration_seconds REAL,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for fast lookups by publisher
CREATE INDEX IF NOT EXISTS idx_cloned_voices_publisher_id ON cloned_voices(publisher_id);

-- RLS policies: publishers only access their own voices
ALTER TABLE cloned_voices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own cloned voices"
  ON cloned_voices FOR SELECT
  TO authenticated
  USING (publisher_id = auth.uid());

CREATE POLICY "Users can create their own cloned voices"
  ON cloned_voices FOR INSERT
  TO authenticated
  WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users can update their own cloned voices"
  ON cloned_voices FOR UPDATE
  TO authenticated
  USING (publisher_id = auth.uid())
  WITH CHECK (publisher_id = auth.uid());

CREATE POLICY "Users can delete their own cloned voices"
  ON cloned_voices FOR DELETE
  TO authenticated
  USING (publisher_id = auth.uid());

-- Add cloned_voice_id FK to brand_kits (nullable, ON DELETE SET NULL)
ALTER TABLE brand_kits
  ADD COLUMN IF NOT EXISTS cloned_voice_id UUID REFERENCES cloned_voices(id) ON DELETE SET NULL;

-- Storage: voice-samples bucket already exists for stock voice previews.
-- Add RLS policies for cloned voice uploads under {publisher_id}/clones/ path.
-- Users can upload cloned voice samples to their own path
CREATE POLICY "Users can upload cloned voice samples"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'voice-samples'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Users can read their own cloned voice samples
CREATE POLICY "Users can read cloned voice samples"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'voice-samples'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Users can delete their own cloned voice samples
CREATE POLICY "Users can delete cloned voice samples"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'voice-samples'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
