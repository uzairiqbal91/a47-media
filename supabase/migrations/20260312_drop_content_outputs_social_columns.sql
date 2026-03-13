-- Drop legacy per-platform upload tracking columns in favor of content_output_posts

ALTER TABLE content_outputs
  DROP COLUMN IF EXISTS youtube_upload_status,
  DROP COLUMN IF EXISTS youtube_video_id,
  DROP COLUMN IF EXISTS youtube_url,
  DROP COLUMN IF EXISTS youtube_upload_error,
  DROP COLUMN IF EXISTS tiktok_upload_status,
  DROP COLUMN IF EXISTS tiktok_video_id,
  DROP COLUMN IF EXISTS tiktok_url,
  DROP COLUMN IF EXISTS tiktok_publish_id,
  DROP COLUMN IF EXISTS facebook_upload_status,
  DROP COLUMN IF EXISTS facebook_video_id,
  DROP COLUMN IF EXISTS facebook_url;

