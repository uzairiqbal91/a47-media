-- ============================================
-- Create editorial_guidelines — parent row, one per client_workspace.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-004-feat-editorial-guideline-pipeline-plan.md (U1)
--
-- Mirrors the `lenses` → `lens_versions` shape used elsewhere in the Clients
-- pipeline (see 20260511_link_lenses_to_client_workspaces.sql). This is the
-- parent table; the append-only version log lives in
-- editorial_guideline_versions (separate migration).
--
-- Constraints:
--   - One active (non-archived) editorial guideline per workspace. Enforced
--     by a partial UNIQUE INDEX so archived rows don't block re-creation if
--     soft-delete is added later.
--
-- FK cascade: client_workspaces → editorial_guidelines → editorial_guideline_versions.
-- Test-workspace cleanup migrations must include both child tables in the
-- right dependency order if they delete client_workspaces directly.
--
-- RLS: staff-only, single FOR ALL policy (matches client_interviews, not the
-- append-only client_workspace_audit_log shape — editorial guideline rows
-- are mutable via the saver). service_role bypasses RLS automatically.
-- ============================================

CREATE TABLE IF NOT EXISTS editorial_guidelines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

COMMENT ON TABLE editorial_guidelines IS
  'Parent row for the per-client editorial guideline. One active row per '
  'client_workspace; versions live in editorial_guideline_versions. '
  'archived_at is reserved for future soft-delete (unused in v1).';

COMMENT ON COLUMN editorial_guidelines.archived_at IS
  'Nullable timestamp for future soft-delete; unused in v1. The partial '
  'unique index on (client_workspace_id) excludes archived rows so future '
  're-creation after archive is possible without dropping the constraint.';

-- One active editorial guideline per workspace. Partial unique index also
-- doubles as the read index for the common lookup
-- (WHERE client_workspace_id = X AND archived_at IS NULL).
CREATE UNIQUE INDEX IF NOT EXISTS idx_editorial_guidelines_workspace_active
  ON editorial_guidelines (client_workspace_id)
  WHERE archived_at IS NULL;

-- ─── RLS: staff only ───
ALTER TABLE editorial_guidelines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage editorial_guidelines" ON editorial_guidelines;
CREATE POLICY "Staff can manage editorial_guidelines" ON editorial_guidelines
  FOR ALL
  TO authenticated
  USING (is_staff(auth.uid()))
  WITH CHECK (is_staff(auth.uid()));
