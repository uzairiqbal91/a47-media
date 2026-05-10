-- ============================================
-- Extend client_workspaces for the Clients section + House Lens pipeline.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U2)
--
-- Adds account-manager + editorial-owner attribution, interview-date sort
-- column, primary beats tagging, next-refresh-due reminder, plus the
-- optimistic-locking machinery (`version` + BEFORE UPDATE trigger).
-- All operations are idempotent so the migration can be re-run safely.
-- ============================================

-- ─── 1. Add new columns (all IF NOT EXISTS) ───
ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS am_user_id uuid REFERENCES publishers(id) ON DELETE SET NULL;

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS editorial_owner_name text;

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS interview_date timestamptz;

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS primary_beats text[] NOT NULL DEFAULT '{}';

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS next_refresh_due date;

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES publishers(id) ON DELETE SET NULL;

ALTER TABLE client_workspaces
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

COMMENT ON COLUMN client_workspaces.am_user_id IS
  'Internal A47 account manager assigned to this client. References publishers(id). '
  'Nullable on creation; required before the Master Lens can be made definitive.';

COMMENT ON COLUMN client_workspaces.editorial_owner_name IS
  'Free-text name of the client-side editorial owner (external party — no FK).';

COMMENT ON COLUMN client_workspaces.interview_date IS
  'Denormalized from the most recent client_interviews row so the Clients index '
  'can sort/filter by interview recency without a join.';

COMMENT ON COLUMN client_workspaces.primary_beats IS
  'Editorial beats this client publishes against (e.g. {politics, climate}). '
  'Used for filtering on the Clients CRM table.';

COMMENT ON COLUMN client_workspaces.next_refresh_due IS
  'Date when the House Lens for this client should be reviewed / refreshed. '
  'Drives the refresh-reminder pill on the Clients index.';

COMMENT ON COLUMN client_workspaces.updated_by IS
  'Publisher who most recently mutated this row (set by application code; '
  'distinct from created_by which is immutable).';

COMMENT ON COLUMN client_workspaces.version IS
  'Optimistic-locking counter. Incremented by trg_increment_client_workspace_version '
  'on every UPDATE. Clients send the last-seen version on mutation requests so '
  'concurrent writes can be detected and rejected.';

-- ─── 2. Optimistic-locking trigger ───
-- Increments `version` and stamps `updated_at` on every UPDATE.
-- Defined as CREATE OR REPLACE so re-running the migration just refreshes
-- the function body.
CREATE OR REPLACE FUNCTION increment_client_workspace_version()
RETURNS TRIGGER AS $$
BEGIN
  NEW.version := COALESCE(OLD.version, 0) + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_increment_client_workspace_version ON client_workspaces;
CREATE TRIGGER trg_increment_client_workspace_version
  BEFORE UPDATE ON client_workspaces
  FOR EACH ROW
  EXECUTE FUNCTION increment_client_workspace_version();
