-- ============================================================
-- Storage policies for ai_videos bucket
-- Ensures users can only upload/delete within their own folder
-- Path pattern: {publisher_id}/{video_id}.mp4
-- ============================================================

-- Create the bucket (idempotent — skips if already exists)
INSERT INTO storage.buckets (id, name, public)
VALUES ('ai_videos', 'ai_videos', true)
ON CONFLICT (id) DO NOTHING;

-- Users can read any file (bucket is public for sharing video links)
CREATE POLICY "Public read access for ai_videos"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'ai_videos');

-- Users can only upload into their own folder: {uid}/*
CREATE POLICY "Users can upload to own folder in ai_videos"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'ai_videos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

-- Users can only delete from their own folder: {uid}/*
CREATE POLICY "Users can delete own files in ai_videos"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'ai_videos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );
