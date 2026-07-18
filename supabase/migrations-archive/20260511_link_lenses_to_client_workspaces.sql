-- ============================================
-- Link lenses to client workspaces for the Clients section pipeline (U4).
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U4)
--
-- The Clients pipeline supports one lens per (workspace, type) — sample, qa,
-- master — with N versions each. The existing operator-scoped lenses (where
-- client_workspace_id IS NULL) are unaffected: both new columns are nullable
-- and the unique index is partial so legacy rows stay free of the constraint.
--
-- This bridge was deferred during U2 (which added lens_type to lens_versions
-- but did not link lenses to client_workspaces) — see "Outstanding Questions
-- → Resolve During Implementation" in the plan.
-- ============================================

ALTER TABLE lenses
  ADD COLUMN IF NOT EXISTS client_workspace_id uuid REFERENCES client_workspaces(id) ON DELETE CASCADE;

ALTER TABLE lenses
  ADD COLUMN IF NOT EXISTS lens_type text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'lenses_lens_type_check'
  ) THEN
    ALTER TABLE lenses
      ADD CONSTRAINT lenses_lens_type_check
      CHECK (lens_type IS NULL OR lens_type IN ('sample','qa','master'));
  END IF;
END$$;

-- One lens row per (workspace, type). Partial unique index so it only
-- applies to Clients-section lenses (operator-scoped lenses with NULL
-- client_workspace_id stay free of the constraint).
CREATE UNIQUE INDEX IF NOT EXISTS idx_lenses_workspace_type_unique
  ON lenses (client_workspace_id, lens_type)
  WHERE client_workspace_id IS NOT NULL AND lens_type IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lenses_workspace_id
  ON lenses (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

COMMENT ON COLUMN lenses.client_workspace_id IS
  'NULL for legacy operator-scoped lenses. Set on lenses created by the '
  'Clients pipeline; combined with lens_type uniquely identifies the lens.';

COMMENT ON COLUMN lenses.lens_type IS
  'NULL for legacy operator-scoped lenses. One of sample/qa/master for the '
  'Clients pipeline. Matches lens_versions.lens_type (per-version copy '
  'allows joining without re-reading the parent).';
