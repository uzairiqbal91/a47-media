-- ============================================================
-- 1. OAuth tokens bucket (private) — secrets separate from videos
-- Path pattern: {publisher_id}/{platform}/token.json
--
-- Security: Bucket is private (public = false). We do NOT add any
-- storage.objects policies for this bucket, so anon and authenticated
-- have no ALLOW and cannot read/write. Only the service role (backend)
-- can access, as it bypasses RLS. This is intentional.
-- ============================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('oauth_tokens', 'oauth_tokens', false)
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 2. Drop unused token columns from social_connections
-- Tokens are stored in storage (oauth_tokens bucket), not in DB.
-- RLS on social_connections is unchanged (already set at table creation:
-- users can CRUD only their own rows via publisher_id = auth.uid()).
-- ============================================================
ALTER TABLE social_connections
  DROP COLUMN IF EXISTS access_token,
  DROP COLUMN IF EXISTS refresh_token;
