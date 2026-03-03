-- Add YouTube upload tracking columns to content_outputs
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS youtube_upload_status TEXT CHECK (youtube_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS youtube_video_id TEXT,
  ADD COLUMN IF NOT EXISTS youtube_url TEXT;
