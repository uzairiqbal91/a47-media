-- Add audio_file JSONB column to content_outputs for TTS synthesis metadata
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS audio_file JSONB;

-- Create audio-files storage bucket (private, serve via signed URLs)
INSERT INTO storage.buckets (id, name, public)
VALUES ('audio-files', 'audio-files', false)
ON CONFLICT (id) DO NOTHING;

-- RLS policies for audio-files bucket
-- Users can upload to their own path: {user_id}/...
CREATE POLICY "Users can upload their own audio files"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'audio-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Users can read their own audio files
CREATE POLICY "Users can read their own audio files"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'audio-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- Users can delete their own audio files
CREATE POLICY "Users can delete their own audio files"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'audio-files'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
