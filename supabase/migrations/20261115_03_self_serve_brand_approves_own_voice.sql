-- ENG-2115 (Andre, 15 Nov): a customer approves their own brand's voice.
--
-- `promote_master_to_definitive` returned `no_am` for any workspace without an account manager, so a
-- brand a customer created for themselves (ENG-2105: no account manager) could never go live. The
-- account-manager guard now also passes when the approver is that brand's own creator, and the brand
-- is a self-serve one: not personal, a standard workspace, and not staff-owned. Agency client
-- workspaces (staff-created) keep the account-manager rule unchanged. The app calls this with
-- `p_user_id` = the authenticated person (service role only), and notifies staff afterwards.
--
-- Everything else is copied unchanged from 20260725_fix_promote_master_definitive_already_branch.sql.
-- Not billing.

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
    -- ENG-122: this used to read an `updated_at` field off v_target_row — a column
    -- lens_versions does not have, which made the branch raise instead of returning. NULL is
    -- the correct value: there is no promotion timestamp to report on a no-op, and the route
    -- hardcodes null here anyway. (The dotted form is spelled out only in the header comment,
    -- so the integration test can assert the deployed body contains no live reference to it.)
    RETURN QUERY SELECT 'already_definitive'::text, p_version_id, NULL::timestamptz, v_am_name, p_version_id;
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
    -- ENG-2115: or the approver created this self-serve brand themselves.
    PERFORM 1 FROM client_workspaces w
      WHERE w.id = v_workspace_id
        AND (
          w.am_user_id IS NOT NULL
          OR (
            w.created_by = p_user_id
            AND COALESCE(w.is_personal, false) = false
            AND COALESCE(w.workspace_kind, 'standard') = 'standard'
            AND NOT public.is_staff(w.created_by)
          )
        );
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

COMMENT ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) IS
  'Atomically promote a Master House Lens version to Definitive. Clears any '
  'prior Definitive for the same lens_id, sets is_definitive=true on the '
  'target, points client_workspaces.lens_id at the lens row, and writes an '
  'audit row. Returns status (ok|not_found|stale|already_definitive|no_am; a self-serve brand''s own creator passes the account-manager check, ENG-2115) '
  'plus metadata. Called via .rpc() from U7''s Definitive route. '
  'EXECUTE is restricted to service_role — direct authenticated calls would '
  'bypass the route-level staff gate and forge audit attribution (sec-new-01). '
  'The already_definitive branch returns definitive_at = NULL: it is a no-op, '
  'so there is no promotion timestamp to report (ENG-122, 2026-07-25).';

-- ─── Permissions (see the header — this footer is mandatory on every replace) ───
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
