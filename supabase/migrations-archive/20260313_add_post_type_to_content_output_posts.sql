-- post_type is an informational column only. The table's UNIQUE constraint
-- remains on (content_output_id, platform) — one post per platform per content
-- output is intentional. Re-posting to the same platform overwrites the previous
-- record, which matches the UI's "Publish" → "Re-publish" flow.
ALTER TABLE content_output_posts ADD COLUMN post_type TEXT;

-- Backfill existing rows based on platform
UPDATE content_output_posts SET post_type = 'video' WHERE platform IN ('youtube', 'tiktok');
UPDATE content_output_posts SET post_type = 'video' WHERE platform = 'facebook' AND post_type IS NULL;
UPDATE content_output_posts SET post_type = 'reel' WHERE platform = 'instagram' AND post_type IS NULL;
UPDATE content_output_posts SET post_type = 'text' WHERE platform = 'linkedin';
UPDATE content_output_posts SET post_type = 'video_tweet' WHERE platform = 'x' AND payload->>'has_video' = 'true';
UPDATE content_output_posts SET post_type = 'text_thread' WHERE platform = 'x' AND post_type IS NULL;

