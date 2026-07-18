-- ============================================================================
-- Phase A / U2 — hash-chained, tamper-evident compliance audit log + the atomic
-- append_compliance_audit_and_transition RPC.
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U2, U4 / R6, R7, KTD1, KTD3, KTD6)
--
-- The append IS the gate transition: one SECURITY DEFINER plpgsql function (implicit
-- transaction) that FOR UPDATEs the per-workspace chain head, derives seq + prev_hash under
-- that lock, performs the piece mutation, and inserts the audit row — atomic by construction,
-- mirroring replace_current_editorial_guideline_version. The HMAC is computed in the APP
-- (KTD3, key never in Postgres) and passed in; the DB only derives the sha256 chain linkage
-- (no secret needed). Append-only is enforced by a trigger that RAISEs on UPDATE/DELETE even
-- for service_role; ON DELETE is RESTRICT everywhere (never the editorial-audit CASCADE).
-- ============================================================================

-- ── Per-workspace chain head (serialization point) ─────────────────────────
CREATE TABLE IF NOT EXISTS compliance_audit_chain_head (
  client_workspace_id  uuid PRIMARY KEY REFERENCES client_workspaces(id) ON DELETE RESTRICT,
  last_seq             bigint NOT NULL DEFAULT 0,
  last_entry_hash      text,
  updated_at           timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE compliance_audit_chain_head IS
  'One row per workspace; FOR UPDATE-locked by the append RPC to serialize appends and derive '
  'a linear seq. last_entry_hash links the next row. Initialised with the app-computed '
  'unforgeable genesis prev_hash on the first append (seq 0).';

-- ── The append-only hash chain ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS compliance_audit_log (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id  uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE RESTRICT,
  seq                  bigint NOT NULL,
  prev_hash            text NOT NULL,
  entry_hash           text NOT NULL,
  payload_hmac         text NOT NULL,
  hmac_key_version     integer NOT NULL,
  hmac_schema_version  integer NOT NULL,
  compliance_piece_id  uuid REFERENCES compliance_pieces(id) ON DELETE RESTRICT,
  action               text NOT NULL,
  decision             text,
  actor_id             uuid REFERENCES publishers(id) ON DELETE RESTRICT,
  ruleset_snapshot_id  uuid REFERENCES compliance_ruleset_snapshots(id) ON DELETE RESTRICT,
  rendered_output_hash text,
  content              jsonb NOT NULL,
  -- The EXACT canonical string the HMAC covers. Verification recomputes the HMAC over THESE
  -- bytes, never over the jsonb-roundtripped `content` (Postgres numeric/jsonb normalization can
  -- diverge from JS Number stringification and would falsely fail verification → fail-closed P0).
  content_canonical    text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_audit_workspace_seq UNIQUE (client_workspace_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_compliance_audit_workspace_seq
  ON compliance_audit_log (client_workspace_id, seq);
CREATE INDEX IF NOT EXISTS idx_compliance_audit_piece
  ON compliance_audit_log (compliance_piece_id, created_at DESC);

COMMENT ON TABLE compliance_audit_log IS
  'Hash-chained, tamper-evident, append-only compliance audit trail (R6). payload_hmac is '
  'app-computed (HMAC over the canonical signed content; key never in Postgres). entry_hash = '
  'sha256(prev_hash || seq || payload_hmac), derived in the append RPC under the chain-head '
  'lock. UNIQUE(workspace, seq) backstops a forked append (23505). actor_id is server-resolved '
  '(never from a request body). Retained >=6yr (DFSA/FSRA); WORM-anchored independently.';

-- ── Append-only enforcement (fires even for service_role) ──────────────────
CREATE OR REPLACE FUNCTION block_compliance_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'compliance_audit_log is append-only (% denied)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_compliance_audit_update ON compliance_audit_log;
CREATE TRIGGER trg_block_compliance_audit_update
  BEFORE UPDATE ON compliance_audit_log
  FOR EACH ROW EXECUTE FUNCTION block_compliance_audit_mutation();

DROP TRIGGER IF EXISTS trg_block_compliance_audit_delete ON compliance_audit_log;
CREATE TRIGGER trg_block_compliance_audit_delete
  BEFORE DELETE ON compliance_audit_log
  FOR EACH ROW EXECUTE FUNCTION block_compliance_audit_mutation();

-- ── RLS: staff + workspace approvers may READ; nobody writes via PostgREST ──
ALTER TABLE compliance_audit_chain_head ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_audit_log        ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff read chain head" ON compliance_audit_chain_head;
CREATE POLICY "staff read chain head" ON compliance_audit_chain_head
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));

DROP POLICY IF EXISTS "read audit log in workspace" ON compliance_audit_log;
CREATE POLICY "read audit log in workspace" ON compliance_audit_log
  FOR SELECT TO authenticated
  USING (is_staff(auth.uid()) OR is_workspace_approver(auth.uid(), client_workspace_id));
-- No INSERT/UPDATE/DELETE policies + the block trigger ⇒ writes only via the append RPC.
REVOKE INSERT, UPDATE, DELETE ON compliance_audit_log FROM PUBLIC, anon, authenticated;

-- ── The atomic append + gate transition RPC ────────────────────────────────
CREATE OR REPLACE FUNCTION append_compliance_audit_and_transition(
  p_client_workspace_id uuid,
  p_compliance_piece_id uuid,
  p_expected_version    integer,
  p_new_status          text,
  p_action              text,
  p_decision            text,
  p_actor_id            uuid,
  p_ruleset_snapshot_id uuid,
  p_rendered_output_hash text,
  p_content             jsonb,
  p_content_canonical   text,
  p_payload_hmac        text,
  p_hmac_key_version    integer,
  p_hmac_schema_version integer,
  p_genesis_prev_hash   text,
  p_approval            jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_piece        compliance_pieces;
  v_existing     compliance_approvals;
  v_head         compliance_audit_chain_head;
  v_prev         text;
  v_seq          bigint;
  v_entry_hash   text;
  v_approval_id  uuid;
  v_new_version  integer;
BEGIN
  -- Lock the piece first (consistent lock order: piece → chain head), if any.
  IF p_compliance_piece_id IS NOT NULL THEN
    SELECT * INTO v_piece FROM compliance_pieces WHERE id = p_compliance_piece_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'compliance piece % not found', p_compliance_piece_id;
    END IF;
    IF v_piece.client_workspace_id <> p_client_workspace_id THEN
      RAISE EXCEPTION 'piece % is not bound to workspace %', p_compliance_piece_id, p_client_workspace_id;
    END IF;

    -- Idempotent approve: same approver + same approved artifact already live ⇒ no-op. Gated on the
    -- version NOT having drifted (CAS) so a stale-version re-approve during a concurrent edit falls
    -- through to the explicit CAS check below instead of short-circuiting to a (now-stale) success.
    IF p_action = 'approve' AND v_piece.status = 'approved' AND v_piece.current_approval_id IS NOT NULL THEN
      SELECT * INTO v_existing FROM compliance_approvals WHERE id = v_piece.current_approval_id;
      IF FOUND
         AND v_existing.approver_id = p_actor_id
         AND v_existing.approved_artifact_hash = (p_approval->>'approved_artifact_hash')
         AND (p_expected_version IS NULL OR v_piece.version = p_expected_version) THEN
        RETURN jsonb_build_object(
          'already_approved', true, 'approval_id', v_existing.id,
          'piece_version', v_piece.version, 'seq', NULL
        );
      END IF;
    END IF;

    IF p_expected_version IS NOT NULL AND v_piece.version <> p_expected_version THEN
      RAISE EXCEPTION 'stale compliance piece (expected version %, got %)',
        p_expected_version, v_piece.version USING ERRCODE = '40001';
    END IF;

    -- Validate approve authority UP FRONT (fail fast, before touching the chain). Atomic
    -- rollback would undo a post-append failure too, but validating here keeps the chain clean.
    IF p_new_status IS NOT NULL AND p_action = 'approve' THEN
      IF p_actor_id IS NULL THEN
        RAISE EXCEPTION 'approve requires a server-resolved actor_id';
      END IF;
      -- Separation of duties: approver must differ from creator AND last editor (R4, AE11).
      IF p_actor_id = v_piece.created_by OR p_actor_id = v_piece.last_editor_id THEN
        RAISE EXCEPTION 'separation of duties: approver % may not be the creator or last editor', p_actor_id;
      END IF;
      -- DB-enforced approver authority; is_staff is never sufficient (R4, AE8).
      IF NOT is_workspace_approver(p_actor_id, p_client_workspace_id) THEN
        RAISE EXCEPTION 'actor % is not a configured approver for workspace %', p_actor_id, p_client_workspace_id;
      END IF;
      IF p_ruleset_snapshot_id IS NULL
         OR (p_approval->>'approved_artifact_hash') IS NULL
         OR COALESCE(p_approval->>'approver_name', '') = '' THEN
        RAISE EXCEPTION 'approve requires ruleset_snapshot_id, approved_artifact_hash, and a resolved approver_name (never Unknown)';
      END IF;
    END IF;
  END IF;

  -- Lock + advance the chain head, derive seq + prev, append the audit row.
  SELECT * INTO v_head FROM compliance_audit_chain_head
    WHERE client_workspace_id = p_client_workspace_id FOR UPDATE;
  IF NOT FOUND THEN
    IF p_genesis_prev_hash IS NULL THEN
      RAISE EXCEPTION 'first append for workspace % requires a genesis prev_hash', p_client_workspace_id;
    END IF;
    v_prev := p_genesis_prev_hash;
    v_seq  := 1;
    INSERT INTO compliance_audit_chain_head (client_workspace_id, last_seq, last_entry_hash)
      VALUES (p_client_workspace_id, 0, p_genesis_prev_hash);
  ELSE
    v_prev := v_head.last_entry_hash;
    v_seq  := v_head.last_seq + 1;
  END IF;
  IF v_prev IS NULL THEN
    RAISE EXCEPTION 'chain head for workspace % has a NULL prev_hash', p_client_workspace_id;
  END IF;

  -- MUST byte-match audit-chain.ts computeEntryHash: sha256(prev || seq || payload_hmac).
  v_entry_hash := encode(sha256(convert_to(v_prev || v_seq::text || p_payload_hmac, 'UTF8')), 'hex');

  INSERT INTO compliance_audit_log (
    client_workspace_id, seq, prev_hash, entry_hash, payload_hmac, hmac_key_version,
    hmac_schema_version, compliance_piece_id, action, decision, actor_id,
    ruleset_snapshot_id, rendered_output_hash, content, content_canonical
  ) VALUES (
    p_client_workspace_id, v_seq, v_prev, v_entry_hash, p_payload_hmac, p_hmac_key_version,
    p_hmac_schema_version, p_compliance_piece_id, p_action, p_decision, p_actor_id,
    p_ruleset_snapshot_id, p_rendered_output_hash, p_content, p_content_canonical
  );

  UPDATE compliance_audit_chain_head
     SET last_seq = v_seq, last_entry_hash = v_entry_hash, updated_at = now()
   WHERE client_workspace_id = p_client_workspace_id;

  -- Apply the gate transition atomically with the append.
  IF p_compliance_piece_id IS NOT NULL AND p_new_status IS NOT NULL THEN
    IF p_action = 'approve' THEN
      -- Authority + separation of duties + required fields are validated above (R4, AE8, AE11).
      INSERT INTO compliance_approvals (
        compliance_piece_id, client_workspace_id, approver_id, approver_name,
        ruleset_snapshot_id, approved_artifact_hash
      ) VALUES (
        p_compliance_piece_id, p_client_workspace_id, p_actor_id, p_approval->>'approver_name',
        p_ruleset_snapshot_id, p_approval->>'approved_artifact_hash'
      ) RETURNING id INTO v_approval_id;

      UPDATE compliance_pieces
         SET status = 'approved', current_approval_id = v_approval_id,
             ruleset_snapshot_id = p_ruleset_snapshot_id,
             approved_artifact_hash = p_approval->>'approved_artifact_hash',
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;

    ELSIF p_action = 'edit_void' THEN
      -- Any edit voids the live approval and returns to draft (R5).
      UPDATE compliance_approvals
         SET superseded_at = now(), superseded_reason = COALESCE(p_decision, 'edit')
       WHERE compliance_piece_id = p_compliance_piece_id AND superseded_at IS NULL;
      UPDATE compliance_pieces
         SET status = p_new_status, current_approval_id = NULL, approved_artifact_hash = NULL,
             last_editor_id = COALESCE(p_actor_id, last_editor_id),
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;

    ELSE
      -- Non-edit transitions (submit / reject / publish_start / publish_rollup /
      -- requeue_stale_ruleset / retract) MUST NOT touch last_editor_id. That prong of
      -- separation-of-duties is maintained ONLY by genuine content edits (onContentEdited
      -- draft-tracking + the edit_void branch above). Overwriting it here — e.g. the creator
      -- submitting a draft that a DIFFERENT user last edited — would erase the real last-editor
      -- and let that editor later approve content they edited (defeats R4/KTD5 last-editor prong).
      UPDATE compliance_pieces
         SET status = p_new_status,
             version = version + 1, updated_at = now()
       WHERE id = p_compliance_piece_id;
    END IF;

    SELECT version INTO v_new_version FROM compliance_pieces WHERE id = p_compliance_piece_id;
  END IF;

  RETURN jsonb_build_object(
    'seq', v_seq, 'entry_hash', v_entry_hash,
    'approval_id', v_approval_id, 'piece_version', v_new_version
  );
END;
$$;

COMMENT ON FUNCTION append_compliance_audit_and_transition(uuid, uuid, integer, text, text, text, uuid, uuid, text, jsonb, text, text, integer, integer, text, jsonb) IS
  'Atomic gate transition + hash-chain audit append (KTD1/KTD6). Locks the piece then the '
  'chain head, CAS on piece.version, enforces separation-of-duties + approver authority for '
  'approve, supersedes the approval on edit_void, and appends the linked audit row — all in '
  'one implicit transaction. App-computed HMAC passed in; entry_hash derived here. '
  'service_role only.';

REVOKE ALL ON FUNCTION append_compliance_audit_and_transition(uuid, uuid, integer, text, text, text, uuid, uuid, text, jsonb, text, text, integer, integer, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION append_compliance_audit_and_transition(uuid, uuid, integer, text, text, text, uuid, uuid, text, jsonb, text, text, integer, integer, text, jsonb) TO service_role;
