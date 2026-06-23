-- ============================================================================
-- Phase A / U1 — GCC finance compliance platform: workspace foundation.
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U1)
--
-- Adds:
--   1. compliance_workspace_config        — per-workspace jurisdiction config.
--                                            jurisdiction IS NOT NULL ⇒ regulated.
--   2. compliance_workspace_approvers      — workspace-scoped approver role,
--                                            self-grant prevented at the DB.
--   3. is_workspace_approver(uid, ws)      — RLS/RPC predicate (mirrors is_staff).
--
-- All net-new objects (no live-table ALTERs). Idempotent.
-- ============================================================================

-- ── 1. Per-workspace compliance config ─────────────────────────────────────
-- A workspace is "regulated" iff jurisdiction IS NOT NULL. Config is configuration
-- (not audit), so ON DELETE CASCADE with the workspace is acceptable here — unlike
-- the audit log (U2) which uses ON DELETE RESTRICT.
CREATE TABLE IF NOT EXISTS compliance_workspace_config (
  client_workspace_id    uuid PRIMARY KEY REFERENCES client_workspaces(id) ON DELETE CASCADE,
  jurisdiction           text,           -- e.g. 'AE-DFSA'. NULL ⇒ not regulated.
  regulator              text,           -- e.g. 'DFSA'
  data_residency_region  text,           -- R16 residency decision, recorded per workspace
  brand_pack_ready       boolean NOT NULL DEFAULT false,
  settings               jsonb   NOT NULL DEFAULT '{}'::jsonb,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE compliance_workspace_config IS
  'Per client_workspace finance/compliance config. jurisdiction IS NOT NULL ⇒ the '
  'workspace is regulated and every bound content piece must clear the gate (see '
  'compliance_pieces + publish-guard). brand_pack_ready + jurisdiction + >=1 approver '
  'are the three "first post" preconditions (R14).';

ALTER TABLE compliance_workspace_config ENABLE ROW LEVEL SECURITY;

-- Staff (A47) operate the white-glove config; client_workspaces are staff-visible.
DROP POLICY IF EXISTS "staff read compliance config" ON compliance_workspace_config;
CREATE POLICY "staff read compliance config" ON compliance_workspace_config
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));
-- No INSERT/UPDATE/DELETE policy for authenticated ⇒ provisioning is service-role only.

-- ── 2. Workspace-scoped approver role membership ───────────────────────────
CREATE TABLE IF NOT EXISTS compliance_workspace_approvers (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id  uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE CASCADE,
  approver_id          uuid NOT NULL REFERENCES publishers(id) ON DELETE RESTRICT,
  role                 text NOT NULL DEFAULT 'compliance_officer'
                         CHECK (role IN ('compliance_officer','mlro')),
  granted_by           uuid REFERENCES publishers(id) ON DELETE SET NULL,
  granted_at           timestamptz NOT NULL DEFAULT now(),
  revoked_at           timestamptz
);

-- At most one active grant per (workspace, approver).
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_workspace_approver
  ON compliance_workspace_approvers (client_workspace_id, approver_id)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE compliance_workspace_approvers IS
  'Workspace-scoped binding-approver role (compliance officer / MLRO), DISTINCT from '
  'publishers.is_staff — is_staff is never sufficient to approve regulated content '
  '(KTD5). Provisioning is privileged: service-role only in v1.0, and the self-grant '
  'trigger blocks a user granting the role to themselves even if a self-serve INSERT '
  'policy is added later.';

ALTER TABLE compliance_workspace_approvers ENABLE ROW LEVEL SECURITY;

-- A user may read their own active grants; staff read all (to show ">=1 approver").
DROP POLICY IF EXISTS "read own or staff approvers" ON compliance_workspace_approvers;
CREATE POLICY "read own or staff approvers" ON compliance_workspace_approvers
  FOR SELECT TO authenticated
  USING (approver_id = auth.uid() OR is_staff(auth.uid()));
-- No write policies for authenticated ⇒ service-role provisioning only (v1.0).

-- Self-grant prevention (mirrors the HARDENED prevent_self_update_is_staff from
-- 20260512_harden_helper_functions_search_path.sql — sec-05/dm-3 + dm-4).
-- Allowlist on auth.role(), NOT the fragile current_setting('request.jwt.claim.role',true)
-- denylist: that form returns NULL when the GUC is unset and NULL != 'authenticated',
-- so the guard would silently fail OPEN (raw psql, background workers, a future broken
-- request pipeline). Allowlist fails CLOSED. search_path pinned (dm-4). Defense-in-depth:
-- still fires if a self-serve INSERT/UPDATE policy is added later.
CREATE OR REPLACE FUNCTION prevent_self_grant_approver()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     AND NEW.approver_id = auth.uid()
     AND NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'Cannot grant the compliance approver role to yourself';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_self_grant_approver ON compliance_workspace_approvers;
CREATE TRIGGER trg_prevent_self_grant_approver
  BEFORE INSERT OR UPDATE ON compliance_workspace_approvers
  FOR EACH ROW EXECUTE FUNCTION prevent_self_grant_approver();

-- ── 3. is_workspace_approver(uid, ws) predicate ────────────────────────────
-- Mirrors is_staff: plain SQL STABLE, invoker rights. The common call checks the
-- caller's own membership (visible via the SELECT policy); the gate RPC runs as
-- service_role and sees all rows. Read-only ⇒ allow-listed in the REVOKE probe.
CREATE OR REPLACE FUNCTION is_workspace_approver(p_uid uuid, p_workspace_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM compliance_workspace_approvers
    WHERE approver_id = p_uid
      AND client_workspace_id = p_workspace_id
      AND revoked_at IS NULL
  );
$$;

COMMENT ON FUNCTION is_workspace_approver(uuid, uuid) IS
  'True iff the publisher holds an active approver grant for the workspace. Used in '
  'RLS read policies and the gate RPC separation-of-duties check (KTD5).';
