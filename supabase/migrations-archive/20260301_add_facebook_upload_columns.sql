ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS facebook_upload_status TEXT
    CHECK (facebook_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS facebook_video_id TEXT,
  ADD COLUMN IF NOT EXISTS facebook_url TEXT;
