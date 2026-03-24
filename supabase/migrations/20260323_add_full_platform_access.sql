-- Add full_platform_access flag to publishers table
-- Existing users get true (they already have full access)
-- New sign-ups default to false (hackathon users see simplified experience)

ALTER TABLE publishers
  ADD COLUMN full_platform_access boolean NOT NULL DEFAULT false;

-- Set all existing users to full access
UPDATE publishers SET full_platform_access = true;

COMMENT ON COLUMN publishers.full_platform_access IS
  'When true, user sees the full sidebar and can access all platform features. '
  'When false, user sees only AI Videos, AI Images, Settings, Help. '
  'New sign-ups default to false. Existing users were set to true on migration.';
