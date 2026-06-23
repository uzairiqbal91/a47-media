-- ============================================================
-- AI Avatar Studio — PRIVATE bucket for user-uploaded portraits
-- (real-person likeness photos; consent-gated).
--
-- Uploaded photos were originally written to the public `ai_avatars` bucket, where
-- the URL is permanent and unauthenticated — a privacy risk for real faces. Move
-- them to a private bucket: clients see them only via short-lived signed URLs, and
-- the render path downloads them server-side via the service role (no public URL,
-- no SSRF surface). AI-generated portraits (not a real person) and final videos
-- stay in the public `ai_avatars` bucket.
--
-- ⚠ MANUAL MIGRATION — run by hand in the Supabase SQL Editor (never apply_migration via MCP).
-- ⚠ DEPLOY GATE — apply BEFORE deploying the code: upload-photo writes here and the
--   submit route downloads from here. Without the bucket, uploads 500.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ai_avatar_uploads', 'ai_avatar_uploads', false,  -- PRIVATE
  5242880,  -- 5 MB (client compresses to ~1.5MB; server caps at 4MB)
  ARRAY['image/jpeg','image/png','image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- No storage RLS policies: this bucket is service-role only. createServiceClient()
-- bypasses storage RLS for writes/downloads, and clients receive time-limited signed
-- URLs (createSignedUrl) for the upload preview — never a permanent public URL.
