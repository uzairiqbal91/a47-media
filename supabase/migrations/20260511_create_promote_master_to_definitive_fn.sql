-- ============================================
-- promote_master_to_definitive(p_lens_id, p_version_id, p_user_id)
-- Date: 2026-05-11
-- Plan: docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md (U7)
--
-- Atomically flip a Master House Lens version to Definitive. Single-
-- transaction implementation removes the race window between "clear prior
-- Definitive" and "set new Definitive" that the JS sequenced path leaves open
-- when two AMs hit the Definitive button simultaneously.
--
-- Steps (in order, inside one transaction):
--   1. Lock the target version row and verify it is the current draft and
--      not already Definitive. Errors are signalled via the result row
--      `status` so the application layer can map them to HTTP codes without
--      try/catch (per the pr216-credit-billing-anti-pattern rule).
--   2. Capture any previous Definitive version for the same lens_id (used
--      for the audit row).
--   3. Clear is_definitive on every prior version of this lens_id.
--   4. Set is_definitive = true on the target version.
--   5. UPDATE client_workspaces.lens_id to point at the lens row this
--      version belongs to. Idempotent — already pointing here is fine.
--   6. INSERT an audit row in client_workspace_audit_log with
--      field = 'definitive_transition'. The AM name is resolved via the
--      publishers row joined on p_user_id.
--
-- Returns a single-row result:
--   status text                — 'ok' | 'not_found' | 'stale' | 'already_definitive'
--   definitive_version_id uuid — the now-Definitive version id (NULL on error)
--   definitive_at timestamptz  — server clock at promotion time (NULL on error)
--   am_name text               — resolved AM display name (NULL when unknown)
--   previous_definitive_version_id uuid — for the audit row, NULL on first promotion
--
-- Security model:
--   SECURITY DEFINER + search_path = public so the function runs with the
--   migration-owner's privileges. The application enforces staff auth at the
--   route boundary (createStaffWorkspaceClient) BEFORE calling rpc(); RLS
--   would not help here since the service-role client bypasses it anyway.
-- ============================================

CREATE OR REPLACE FUNCTION promote_master_to_definitive(
  p_lens_id uuid,
  p_version_id uuid,
  p_user_id uuid
)
RETURNS TABLE (
  status text,
  definitive_version_id uuid,
  definitive_at timestamptz,
  am_name text,
  previous_definitive_version_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_row lens_versions%ROWTYPE;
  v_workspace_id uuid;
  v_previous_definitive_id uuid;
  v_am_name text;
  v_now timestamptz := now();
BEGIN
  -- Step 1: lock the target version. SELECT FOR UPDATE blocks concurrent
  -- promotions on the same lens_id from racing past us.
  SELECT * INTO v_target_row
    FROM lens_versions
    WHERE id = p_version_id
      AND lens_id = p_lens_id
      AND lens_type = 'master'
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  -- Stale guard: a Definitive promotion only makes sense on the current draft.
  IF v_target_row.is_current = false THEN
    RETURN QUERY SELECT 'stale'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  -- Already-Definitive guard: idempotent no-op.
  IF v_target_row.is_definitive = true THEN
    -- Still resolve AM name so the route can return a stable shape.
    SELECT COALESCE(display_name, name) INTO v_am_name
      FROM publishers WHERE id = p_user_id;
    RETURN QUERY SELECT 'already_definitive'::text, p_version_id, v_target_row.updated_at, v_am_name, p_version_id;
    RETURN;
  END IF;

  -- Step 2: capture the previous Definitive version id for the audit row.
  SELECT id INTO v_previous_definitive_id
    FROM lens_versions
    WHERE lens_id = p_lens_id
      AND is_definitive = true
    LIMIT 1;

  -- Step 3: clear is_definitive on every prior version of this lens_id.
  UPDATE lens_versions
    SET is_definitive = false
    WHERE lens_id = p_lens_id
      AND is_definitive = true;

  -- Step 4: set is_definitive = true on the target.
  UPDATE lens_versions
    SET is_definitive = true
    WHERE id = p_version_id;

  -- Step 5: ensure client_workspaces.lens_id points at this lens row.
  SELECT client_workspace_id INTO v_workspace_id
    FROM lenses WHERE id = p_lens_id;

  IF v_workspace_id IS NOT NULL THEN
    UPDATE client_workspaces
      SET lens_id = p_lens_id
      WHERE id = v_workspace_id;
  END IF;

  -- Resolve AM display name for the audit row + return payload.
  SELECT COALESCE(display_name, name) INTO v_am_name
    FROM publishers WHERE id = p_user_id;

  -- Step 6: INSERT audit row. Best-effort within the transaction — if the
  -- INSERT fails (FK violation, RLS), the whole transaction rolls back and
  -- the application sees the error from rpc().
  IF v_workspace_id IS NOT NULL THEN
    INSERT INTO client_workspace_audit_log (
      client_workspace_id, field, old_value, new_value, changed_by
    ) VALUES (
      v_workspace_id,
      'definitive_transition',
      jsonb_build_object('previous_definitive_version_id', v_previous_definitive_id),
      jsonb_build_object(
        'new_definitive_version_id', p_version_id,
        'am_name', v_am_name
      ),
      p_user_id
    );
  END IF;

  RETURN QUERY SELECT 'ok'::text, p_version_id, v_now, v_am_name, v_previous_definitive_id;
END;
$$;

COMMENT ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) IS
  'Atomically promote a Master House Lens version to Definitive. Clears any '
  'prior Definitive for the same lens_id, sets is_definitive=true on the '
  'target, points client_workspaces.lens_id at the lens row, and writes an '
  'audit row. Returns status (ok|not_found|stale|already_definitive) plus '
  'metadata. Called via .rpc() from U7''s Definitive route.';

-- ─── Permissions ───
-- The route uses the service-role client (bypasses RLS), but grant EXECUTE
-- to authenticated so future RLS-bound callers can use it too.
GRANT EXECUTE ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
