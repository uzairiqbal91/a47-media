ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS tiktok_upload_status TEXT CHECK (tiktok_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS tiktok_video_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_url TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id TEXT;
