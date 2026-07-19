-- ============================================
-- Create client_workspace_audit_log — append-only audit trail for the
-- handful of client_workspaces fields that need provenance.
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U2)
--
-- Only four fields are tracked:
--   - am_user_id              (reassignment of the account manager)
--   - editorial_owner_name    (client-side contact change)
--   - next_refresh_due        (when the lens refresh reminder moves)
--   - definitive_transition   (a Master Lens being promoted to definitive)
--
-- Append-only by convention: only SELECT + INSERT policies are defined.
-- No UPDATE or DELETE policy → both are denied for the authenticated role.
-- service_role bypasses RLS for backfills if ever needed.
-- ============================================

CREATE TABLE IF NOT EXISTS client_workspace_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE CASCADE,
  field text NOT NULL CHECK (field IN ('am_user_id','editorial_owner_name','next_refresh_due','definitive_transition')),
  old_value jsonb,
  new_value jsonb,
  changed_by uuid NOT NULL REFERENCES publishers(id) ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE client_workspace_audit_log IS
  'Append-only audit trail for a small set of client_workspaces fields '
  '(account-manager / editorial-owner reassignments, refresh-due changes, '
  'definitive-lens transitions). No UPDATE / DELETE policies — rows are '
  'immutable from the authenticated role.';

COMMENT ON COLUMN client_workspace_audit_log.field IS
  'Which client_workspaces column changed. Constrained to the four '
  'auditable fields; new fields require a CHECK-constraint migration.';

-- Lookup by workspace, newest first (used for the audit drawer in the UI).
CREATE INDEX IF NOT EXISTS idx_audit_log_workspace_id_changed_at
  ON client_workspace_audit_log (client_workspace_id, changed_at DESC);

-- ─── RLS: append-only, staff only ───
ALTER TABLE client_workspace_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read audit log" ON client_workspace_audit_log;
CREATE POLICY "Staff can read audit log" ON client_workspace_audit_log
  FOR SELECT
  TO authenticated
  USING (is_staff(auth.uid()));

DROP POLICY IF EXISTS "Staff can insert audit log" ON client_workspace_audit_log;
CREATE POLICY "Staff can insert audit log" ON client_workspace_audit_log
  FOR INSERT
  TO authenticated
  WITH CHECK (is_staff(auth.uid()));

-- Intentionally NO policies for UPDATE or DELETE — append-only by design.
-- With RLS enabled, the absence of a policy denies the operation for the
-- authenticated role. service_role still bypasses RLS for emergency
-- corrections (backfills, GDPR scrubs).
