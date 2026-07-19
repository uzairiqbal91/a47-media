-- ============================================
-- Presenter & Voice Registry Migration
-- Date: 2026-04-20
-- Purpose: Extend presenters table with HeyGen cache columns,
--          create video_voices table for ElevenLabs voice registry,
--          add slug immutability triggers, backfill system presenter data
-- ============================================

-- ============================================
-- PART 1: Extend presenters table
-- ============================================

-- 1a. Add HeyGen cache columns (populated by pipeline on first use)
ALTER TABLE presenters
  ADD COLUMN IF NOT EXISTS heygen_image_key TEXT,
  ADD COLUMN IF NOT EXISTS heygen_talking_photo_id TEXT;

-- 1b. Add updated_at column (missing from original migration)
ALTER TABLE presenters
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

-- 1c. Backfill existing presenters with known HeyGen talking photo IDs
UPDATE presenters SET heygen_talking_photo_id = '352f7fe68c6a4b63a53a187e3cee21ee'
  WHERE slug = 'ali' AND heygen_talking_photo_id IS NULL;

UPDATE presenters SET heygen_talking_photo_id = 'cddc5c1478e94d0cb7e7f661a4fae47a'
  WHERE slug = 'aisha' AND heygen_talking_photo_id IS NULL;

-- 1d. Backfill thumbnail_url for system presenters (was NULL in original seed)
-- These URLs are needed for: PresenterSelector grid display AND command builder portrait URL
UPDATE presenters SET thumbnail_url = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/ali/studio.png'
  WHERE slug = 'ali' AND thumbnail_url IS NULL;

UPDATE presenters SET thumbnail_url = 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/video_gen_A47/presenters/aisha/studio.png'
  WHERE slug = 'aisha' AND thumbnail_url IS NULL;

-- 1e. Add slug format CHECK constraint (NOT VALID to avoid ACCESS EXCLUSIVE lock).
-- IMPORTANT: Before applying, verify no existing row violates the regex:
--   SELECT id, slug FROM presenters WHERE slug !~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$';
-- VALIDATE CONSTRAINT will abort the migration if any row fails.
DO $$ BEGIN
  ALTER TABLE presenters
    ADD CONSTRAINT presenters_slug_format
    CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
    NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE presenters VALIDATE CONSTRAINT presenters_slug_format;

-- 1f. Add updated_at trigger (idempotent)
DO $$ BEGIN
  CREATE TRIGGER presenters_updated_at
    BEFORE UPDATE ON presenters
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 1g. Slug immutability trigger (shared function, used by both tables)
CREATE OR REPLACE FUNCTION prevent_slug_change()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.slug IS DISTINCT FROM NEW.slug THEN
    RAISE EXCEPTION 'Slug cannot be changed after creation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$ BEGIN
  CREATE TRIGGER presenters_prevent_slug_change
    BEFORE UPDATE ON presenters
    FOR EACH ROW EXECUTE FUNCTION prevent_slug_change();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================
-- PART 2: Create video_voices table
-- ============================================

CREATE TABLE IF NOT EXISTS video_voices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  elevenlabs_voice_id TEXT NOT NULL,
  elevenlabs_model TEXT DEFAULT 'eleven_multilingual_v2',
  sample_url TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,  -- nullable: NULL = system default
  is_default BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),

  CONSTRAINT video_voices_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_video_voices_created_by ON video_voices(created_by);
CREATE INDEX IF NOT EXISTS idx_video_voices_active_lookup
  ON video_voices(status, is_default DESC, name) WHERE status = 'active';

-- Enforce at most ONE default voice
CREATE UNIQUE INDEX IF NOT EXISTS video_voices_single_default
  ON video_voices (is_default) WHERE is_default = true;

-- Trigger: auto-update updated_at (idempotent)
DO $$ BEGIN
  CREATE TRIGGER video_voices_updated_at
    BEFORE UPDATE ON video_voices
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Trigger: prevent slug changes after creation (idempotent)
DO $$ BEGIN
  CREATE TRIGGER video_voices_prevent_slug_change
    BEFORE UPDATE ON video_voices
    FOR EACH ROW EXECUTE FUNCTION prevent_slug_change();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================
-- PART 3: RLS policies for video_voices
-- ============================================

ALTER TABLE video_voices ENABLE ROW LEVEL SECURITY;

-- Read: system defaults (is_default=true OR created_by=NULL) visible to all, user-created visible to owner only
CREATE POLICY "Read active voices"
  ON video_voices FOR SELECT
  TO authenticated
  USING (status = 'active' AND (is_default = true OR created_by IS NULL OR created_by = auth.uid()));

-- Insert: authenticated users can create their own voices
CREATE POLICY "Users create own voices"
  ON video_voices FOR INSERT
  TO authenticated
  WITH CHECK (created_by = auth.uid());

-- Update: users can update (soft-delete) their own voices only
CREATE POLICY "Users update own voices"
  ON video_voices FOR UPDATE
  TO authenticated
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

-- No DELETE policy: soft-delete only via status='inactive'

-- ============================================
-- PART 4: Seed default voice (Liam)
-- ============================================

INSERT INTO video_voices (name, slug, elevenlabs_voice_id, elevenlabs_model, created_by, is_default)
VALUES (
  'Liam',
  'liam',
  'TX3LPaxmHKxFdv7VOQHJ',
  'eleven_multilingual_v2',
  NULL,  -- system default has no owner (matches presenters.publisher_id=NULL pattern)
  true
) ON CONFLICT (slug) DO NOTHING;
