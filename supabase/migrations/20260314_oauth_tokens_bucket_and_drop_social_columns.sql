-- ============================================================
-- 1. OAuth tokens bucket (private) — secrets separate from videos
-- Path pattern: {publisher_id}/{platform}/token.json
-- Access: service role only (no public/authenticated policies)
-- ============================================================
INSERT INTO storage.buckets (id, name, public)
VALUES ('oauth_tokens', 'oauth_tokens', false)
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 2. Drop unused token columns from social_connections
-- Tokens are stored in storage (oauth_tokens bucket), not in DB
-- ============================================================
ALTER TABLE social_connections
  DROP COLUMN IF EXISTS access_token,
  DROP COLUMN IF EXISTS refresh_token;
