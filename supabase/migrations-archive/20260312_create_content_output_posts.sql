-- Normalize social posting state per content output (scales to new platforms)
-- Replaces per-platform columns on content_outputs (youtube_*, tiktok_*, facebook_*).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS content_output_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL,
  content_output_id UUID NOT NULL REFERENCES content_outputs(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'api',
  status TEXT NOT NULL CHECK (status IN ('queued', 'uploading', 'completed', 'failed')),
  external_id TEXT,
  url TEXT,
  error_message TEXT,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (content_output_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_cop_content_output_platform
  ON content_output_posts (content_output_id, platform);

CREATE INDEX IF NOT EXISTS idx_cop_publisher_platform_status
  ON content_output_posts (publisher_id, platform, status);

-- RLS: users can only access posts for their own outputs
ALTER TABLE content_output_posts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own content output posts"
  ON content_output_posts
  FOR SELECT
  TO authenticated
  USING (
    publisher_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM content_outputs co
      JOIN runs r ON r.id = co.run_id
      WHERE co.id = content_output_posts.content_output_id
        AND r.publisher_id = auth.uid()
    )
  );

CREATE POLICY "Users can insert their own content output posts"
  ON content_output_posts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    publisher_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM content_outputs co
      JOIN runs r ON r.id = co.run_id
      WHERE co.id = content_output_posts.content_output_id
        AND r.publisher_id = auth.uid()
    )
  );

CREATE POLICY "Users can update their own content output posts"
  ON content_output_posts
  FOR UPDATE
  TO authenticated
  USING (
    publisher_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM content_outputs co
      JOIN runs r ON r.id = co.run_id
      WHERE co.id = content_output_posts.content_output_id
        AND r.publisher_id = auth.uid()
    )
  )
  WITH CHECK (
    publisher_id = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM content_outputs co
      JOIN runs r ON r.id = co.run_id
      WHERE co.id = content_output_posts.content_output_id
        AND r.publisher_id = auth.uid()
    )
  );

-- Keep updated_at fresh
CREATE OR REPLACE FUNCTION set_content_output_posts_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_content_output_posts_updated_at ON content_output_posts;
CREATE TRIGGER trg_set_content_output_posts_updated_at
BEFORE UPDATE ON content_output_posts
FOR EACH ROW
EXECUTE FUNCTION set_content_output_posts_updated_at();

-- Backfill legacy columns from content_outputs into content_output_posts
-- YouTube
INSERT INTO content_output_posts (
  publisher_id,
  content_output_id,
  platform,
  method,
  status,
  external_id,
  url,
  error_message,
  payload
)
SELECT
  r.publisher_id,
  co.id,
  'youtube' AS platform,
  'api' AS method,
  co.youtube_upload_status AS status,
  co.youtube_video_id AS external_id,
  co.youtube_url AS url,
  co.youtube_upload_error AS error_message,
  NULL::jsonb AS payload
FROM content_outputs co
JOIN runs r ON r.id = co.run_id
WHERE co.youtube_upload_status IS NOT NULL
ON CONFLICT (content_output_id, platform) DO UPDATE
  SET status = EXCLUDED.status,
      external_id = EXCLUDED.external_id,
      url = EXCLUDED.url,
      error_message = EXCLUDED.error_message;

-- TikTok
INSERT INTO content_output_posts (
  publisher_id,
  content_output_id,
  platform,
  method,
  status,
  external_id,
  url,
  payload
)
SELECT
  r.publisher_id,
  co.id,
  'tiktok' AS platform,
  'api' AS method,
  co.tiktok_upload_status AS status,
  co.tiktok_video_id AS external_id,
  co.tiktok_url AS url,
  CASE
    WHEN co.tiktok_publish_id IS NULL THEN NULL::jsonb
    ELSE jsonb_build_object('publish_id', co.tiktok_publish_id)
  END AS payload
FROM content_outputs co
JOIN runs r ON r.id = co.run_id
WHERE co.tiktok_upload_status IS NOT NULL
ON CONFLICT (content_output_id, platform) DO UPDATE
  SET status = EXCLUDED.status,
      external_id = EXCLUDED.external_id,
      url = EXCLUDED.url,
      payload = EXCLUDED.payload;

-- Facebook
INSERT INTO content_output_posts (
  publisher_id,
  content_output_id,
  platform,
  method,
  status,
  external_id,
  url,
  payload
)
SELECT
  r.publisher_id,
  co.id,
  'facebook' AS platform,
  'api' AS method,
  co.facebook_upload_status AS status,
  co.facebook_video_id AS external_id,
  co.facebook_url AS url,
  NULL::jsonb AS payload
FROM content_outputs co
JOIN runs r ON r.id = co.run_id
WHERE co.facebook_upload_status IS NOT NULL
ON CONFLICT (content_output_id, platform) DO UPDATE
  SET status = EXCLUDED.status,
      external_id = EXCLUDED.external_id,
      url = EXCLUDED.url;
