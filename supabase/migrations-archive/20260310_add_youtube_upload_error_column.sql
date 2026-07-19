-- Add youtube_upload_error column to surface failure reasons to the frontend
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS youtube_upload_error TEXT;
