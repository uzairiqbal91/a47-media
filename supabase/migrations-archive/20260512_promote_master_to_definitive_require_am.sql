-- ============================================
-- promote_master_to_definitive(p_lens_id, p_version_id, p_user_id)
-- Date: 2026-05-12
-- Plan: docs/plans/2026-05-11-002-feat-clients-onboarding-gate-plan.md (U6)
--
-- Extends the existing function with an AM-required hard gate. The prior
-- plan (2026-05-11-001) and the origin onboarding-gate requirements doc both
-- asserted "AM must be assigned before a Master Lens can be marked
-- Definitive" — doc-review confirmed the gate did NOT actually exist. This
-- migration makes the claim true at the SQL function level so the route
-- handler does not need to pre-flight the workspace state.
--
-- New status returned: 'no_am' — workspace exists but has am_user_id IS NULL.
-- The JS-side helper maps this to `{ status: 'no_am' }`; the route maps it
-- to HTTP 400 with a copy directing staff to set am_user_id first.
--
-- Idempotent via CREATE OR REPLACE FUNCTION. The full body below is the
-- complete definition — Postgres requires it; you cannot ALTER a function
-- body without rewriting it.
--
-- All other behaviour (lock + is_current + already_definitive guards, clear
-- prior Definitive, set new Definitive, lens_id pointer, audit row) is
-- preserved verbatim from `20260511_create_promote_master_to_definitive_fn.sql`.
-- The only change is hoisting the `SELECT client_workspace_id INTO
-- v_workspace_id` from the workspace-link step to immediately after the
-- already-Definitive guard, plus the AM-required check that follows it.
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

  -- AM-required guard: the CRM cannot ship a content-generation lens for a
  -- client without naming who owns it. Enforced at the SQL function level so
  -- the route handler doesn't need to pre-flight the workspace state. The
  -- workspace_id read is hoisted from the later workspace-link step so we
  -- only fetch the row once. Race window with a PATCH that clears am_user_id
  -- is microseconds — for v1 a regular SELECT is sufficient (PATCH is
  -- staff-only). If absolute serializability matters later, add FOR SHARE.
  SELECT client_workspace_id INTO v_workspace_id
    FROM lenses WHERE id = p_lens_id;

  IF v_workspace_id IS NOT NULL THEN
    PERFORM 1 FROM client_workspaces
      WHERE id = v_workspace_id AND am_user_id IS NOT NULL;
    IF NOT FOUND THEN
      RETURN QUERY SELECT 'no_am'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
      RETURN;
    END IF;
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
  -- v_workspace_id was already populated above by the AM-required guard.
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
  'audit row. Returns status (ok|not_found|stale|already_definitive|no_am) '
  'plus metadata. Called via .rpc() from U7''s Definitive route. The no_am '
  'status fires when the parent client_workspaces row has am_user_id IS NULL '
  '— added in U6 (2026-05-12) to enforce the long-claimed AM-required gate.';

-- ─── Permissions ───
-- The route uses the service-role client (bypasses RLS), but grant EXECUTE
-- to authenticated so future RLS-bound callers can use it too.
GRANT EXECUTE ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
