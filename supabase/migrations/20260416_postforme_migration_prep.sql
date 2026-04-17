-- ============================================================
-- Post for Me Migration Prep
-- 1. Add postforme_account_id to social_connections
-- 2. Bulk disconnect all existing connections (users reconnect via Post for Me)
-- ============================================================

-- Add nullable column for Post for Me's social account identifier.
-- Used for disconnect API calls and webhook mapping.
ALTER TABLE social_connections
  ADD COLUMN IF NOT EXISTS postforme_account_id TEXT;

-- Bulk disconnect all existing connections.
-- Users will reconnect via Post for Me's Quickstart OAuth.
-- Without this, users see "connected" but posts fail because
-- no Post for Me account exists for their connection.
UPDATE social_connections
SET connected = false,
    connected_at = null
WHERE connected = true;
