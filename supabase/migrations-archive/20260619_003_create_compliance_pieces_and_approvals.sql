-- ============================================================================
-- Phase A / U1 — gate-state row (compliance_pieces) + binding approvals.
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U1, U4)
--
-- compliance_pieces is the HTD state-machine row, bound server-side + immutably to
-- its client_workspace at generation (KTD7). The audit log + the atomic
-- transition RPC (append_compliance_audit_and_transition) land in U2; the gate
-- flow + separation-of-duties enforcement land in U4. Net-new objects. Idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS compliance_pieces (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id    uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE RESTRICT,
  content_output_id      uuid REFERENCES content_outputs(id) ON DELETE RESTRICT,
  created_by             uuid NOT NULL REFERENCES publishers(id) ON DELETE RESTRICT,
  last_editor_id         uuid REFERENCES publishers(id) ON DELETE RESTRICT,
  status                 text NOT NULL DEFAULT 'draft' CHECK (status IN (
                           'draft','disclaimer_injected','advisory_checked',
                           'in_approval_queue','approved','rejected',
                           'publishing','published','partially_published','publish_failed',
                           'retracted',
                           'not_regulated','legacy_exempt')),
  language               text NOT NULL DEFAULT 'en',
  ruleset_snapshot_id    uuid REFERENCES compliance_ruleset_snapshots(id) ON DELETE RESTRICT,
  approved_artifact_hash text,
  current_approval_id    uuid,  -- FK added below, once compliance_approvals exists
  version                integer NOT NULL DEFAULT 1,   -- CAS optimistic concurrency
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- A live content_output maps to at most one (non-forked) compliance piece.
CREATE UNIQUE INDEX IF NOT EXISTS uq_compliance_piece_content_output
  ON compliance_pieces (content_output_id)
  WHERE content_output_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_compliance_pieces_workspace_status
  ON compliance_pieces (client_workspace_id, status);

COMMENT ON TABLE compliance_pieces IS
  'Per content piece compliance gate state (HTD spine). Bound server-side + immutably '
  'to its client_workspace at generation; the binding is never read from a request body '
  '(KTD7). Regulated-ness DERIVES from the workspace jurisdiction, not from this row — '
  'the not_regulated/legacy_exempt sentinel can never be set in a jurisdiction-configured '
  'workspace (laundering guard below).';

-- Laundering guard: a piece in a jurisdiction-configured workspace can never be marked
-- not_regulated/legacy_exempt (which would mint clean bytes that skip the gate).
-- SECURITY DEFINER + pinned search_path (dm-4): the guard MUST read
-- compliance_workspace_config regardless of the caller's RLS. With invoker rights, the
-- moment a future authenticated INSERT policy lands, RLS would hide config from the
-- trigger, jurisdiction would read NULL, and the guard would silently bypass.
CREATE OR REPLACE FUNCTION enforce_regulated_piece_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jurisdiction text;
BEGIN
  IF NEW.status IN ('not_regulated','legacy_exempt') THEN
    SELECT jurisdiction INTO v_jurisdiction
      FROM compliance_workspace_config
      WHERE client_workspace_id = NEW.client_workspace_id;
    IF v_jurisdiction IS NOT NULL THEN
      RAISE EXCEPTION
        'Cannot mark piece in jurisdiction-configured workspace % as % (laundering guard)',
        NEW.client_workspace_id, NEW.status;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Trigger functions fire regardless of EXECUTE grant, so revoking does not break them.
-- REVOKE from anon + authenticated + PUBLIC, NOT just PUBLIC: Supabase's
-- `ALTER DEFAULT PRIVILEGES ... GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role`
-- auto-grants new functions to anon/authenticated, so a bare REVOKE FROM PUBLIC leaves a
-- SECURITY DEFINER routine authenticated-executable (sec-new-01 / AE15).
REVOKE EXECUTE ON FUNCTION enforce_regulated_piece_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_regulated_piece_status ON compliance_pieces;
CREATE TRIGGER trg_enforce_regulated_piece_status
  BEFORE INSERT OR UPDATE ON compliance_pieces
  FOR EACH ROW EXECUTE FUNCTION enforce_regulated_piece_status();

-- Config-side counterpart: once not_regulated/legacy_exempt pieces exist, a workspace
-- cannot later be configured with a jurisdiction without first resolving them — closes
-- the "mint a clean piece, THEN turn on regulation" laundering window. SECURITY DEFINER
-- so it always sees compliance_pieces. (Defined here, after compliance_pieces exists; the
-- trigger attaches to compliance_workspace_config from 20260619_001.)
CREATE OR REPLACE FUNCTION enforce_jurisdiction_set_no_exempt_pieces()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.jurisdiction IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.jurisdiction IS DISTINCT FROM OLD.jurisdiction) THEN
    IF EXISTS (
      SELECT 1 FROM compliance_pieces
      WHERE client_workspace_id = NEW.client_workspace_id
        AND status IN ('not_regulated','legacy_exempt')
    ) THEN
      RAISE EXCEPTION
        'Cannot configure jurisdiction for workspace % while not_regulated/legacy_exempt pieces exist (resolve them first)',
        NEW.client_workspace_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION enforce_jurisdiction_set_no_exempt_pieces() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_jurisdiction_set_no_exempt ON compliance_workspace_config;
CREATE TRIGGER trg_enforce_jurisdiction_set_no_exempt
  BEFORE INSERT OR UPDATE ON compliance_workspace_config
  FOR EACH ROW EXECUTE FUNCTION enforce_jurisdiction_set_no_exempt_pieces();

-- Binding approval records (one live per piece; superseded on edit).
CREATE TABLE IF NOT EXISTS compliance_approvals (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  compliance_piece_id    uuid NOT NULL REFERENCES compliance_pieces(id) ON DELETE RESTRICT,
  client_workspace_id    uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE RESTRICT,
  approver_id            uuid NOT NULL REFERENCES publishers(id) ON DELETE RESTRICT,
  approver_name          text NOT NULL,
  ruleset_snapshot_id    uuid NOT NULL REFERENCES compliance_ruleset_snapshots(id) ON DELETE RESTRICT,
  approved_artifact_hash text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  superseded_at          timestamptz,
  superseded_reason      text
);

CREATE INDEX IF NOT EXISTS idx_compliance_approvals_piece
  ON compliance_approvals (compliance_piece_id, created_at DESC);

-- At most one live (non-superseded) approval per piece.
CREATE UNIQUE INDEX IF NOT EXISTS uq_live_approval_per_piece
  ON compliance_approvals (compliance_piece_id)
  WHERE superseded_at IS NULL;

COMMENT ON TABLE compliance_approvals IS
  'Binding human approval records. The approver must hold the workspace approver role '
  'and differ from creator + last editor (separation of duties) — enforced inside the '
  'atomic gate RPC (U2/U4), not at the route. approver_name is snapshotted (hard-fail if '
  'unresolved, never "Unknown"). Rejections live in the audit log (U2). Superseded when a '
  'queued/approved piece is edited (R5).';

-- Wire piece → current approval FK now that both tables exist (deferred-FK pattern).
ALTER TABLE compliance_pieces
  DROP CONSTRAINT IF EXISTS fk_compliance_pieces_current_approval;
ALTER TABLE compliance_pieces
  ADD CONSTRAINT fk_compliance_pieces_current_approval
  FOREIGN KEY (current_approval_id) REFERENCES compliance_approvals(id) ON DELETE SET NULL;

-- RLS: staff, workspace approvers, and the creator may read pieces in their workspace.
-- All writes go through the service-role gate RPC (U2/U4) — no authenticated write policy.
ALTER TABLE compliance_pieces    ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read pieces in workspace" ON compliance_pieces;
CREATE POLICY "read pieces in workspace" ON compliance_pieces
  FOR SELECT TO authenticated
  USING (
    is_staff(auth.uid())
    OR created_by = auth.uid()
    OR is_workspace_approver(auth.uid(), client_workspace_id)
  );

DROP POLICY IF EXISTS "read approvals in workspace" ON compliance_approvals;
CREATE POLICY "read approvals in workspace" ON compliance_approvals
  FOR SELECT TO authenticated
  USING (
    is_staff(auth.uid())
    OR is_workspace_approver(auth.uid(), client_workspace_id)
  );
