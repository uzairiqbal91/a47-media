-- ============================================
-- Extend lens_versions for the Clients section + House Lens pipeline.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U2)
--
-- Adds:
--   - created_by  — publisher who authored this version (nullable for legacy
--                   rows that were created before this column existed; will
--                   be required for all new rows once application code is
--                   updated in U4).
--   - lens_type   — discriminates between the three lens kinds we now save
--                   for a client: 'sample' (initial scrape-based draft),
--                   'qa' (the existing /dashboard/lens wizard output — the
--                   current default for legacy rows) and 'master' (the
--                   refined output of the interview-driven pipeline).
--
-- Postgres backfills existing rows with the DEFAULT 'qa' at ADD COLUMN
-- time, so no explicit UPDATE is required. The CHECK constraint is added
-- via a DO block so the migration is idempotent (re-runs won't trip
-- duplicate_object).
-- ============================================

ALTER TABLE lens_versions
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES publishers(id) ON DELETE SET NULL;

ALTER TABLE lens_versions
  ADD COLUMN IF NOT EXISTS lens_type text NOT NULL DEFAULT 'qa';

-- Add the CHECK constraint via a DO block so we can skip it on re-runs.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lens_versions_lens_type_check'
  ) THEN
    ALTER TABLE lens_versions
      ADD CONSTRAINT lens_versions_lens_type_check
      CHECK (lens_type IN ('sample','qa','master'));
  END IF;
END$$;

COMMENT ON COLUMN lens_versions.lens_type IS
  'Which kind of lens this version belongs to. ''qa'' is the legacy default '
  '(existing /dashboard/lens wizard); ''sample'' and ''master'' added for '
  'the Clients pipeline.';

COMMENT ON COLUMN lens_versions.created_by IS
  'Publisher who created this version. Null on legacy backfilled rows; '
  'required for new rows authored after the Clients section ships.';
