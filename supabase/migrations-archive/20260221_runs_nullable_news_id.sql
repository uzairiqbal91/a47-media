-- ============================================
-- Allow skipped automation runs with no article
-- Run this in the Supabase SQL Editor
-- ============================================

-- 1. Make news_id nullable so skipped runs (no matching articles) can be recorded
ALTER TABLE runs
ALTER COLUMN news_id DROP NOT NULL;

-- 2. Add skip_reason column if it doesn't exist
ALTER TABLE runs
ADD COLUMN IF NOT EXISTS skip_reason TEXT;

-- 3. Drop any existing status check constraint (no replacement needed —
--    status values are validated in application code)
DO $$
BEGIN
  ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_status_check;
EXCEPTION
  WHEN undefined_object THEN NULL;
END $$;
