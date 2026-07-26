-- ============================================
-- promote_master_to_definitive — fix the already_definitive branch (ENG-122, P1)
-- Date: 2026-07-25
-- Plan: docs/plans/2026-07-25-002-fix-eng122-master-lens-definitive-500-plan.md (U1)
--
-- ─── The bug ───
--
-- The `already_definitive` branch read `v_target_row.updated_at`. `lens_versions` has no
-- such column — its columns are id, lens_id, version_number, json_payload, is_current,
-- created_at, is_definitive, created_by, lens_type. plpgsql resolves record fields at RUN
-- time, so `CREATE FUNCTION` accepted it happily and the branch raised
-- `record "v_target_row" has no field "updated_at"` (SQLSTATE 42703) every time it executed.
--
-- It shipped with the function's creation (20260511) and survived every later redefinition,
-- unnoticed for two months, because the branch only runs on a SECOND promotion of the same
-- version. The route maps `already_definitive` to a graceful HTTP 200 — but the SQL raises
-- before any status can be returned, so the operator gets a 500 instead. Confirmed in prod
-- 2026-07-24 09:29–09:30, four times in ninety seconds, when an AM clicked Submit again after
-- the first click appeared to do nothing.
--
-- ─── The fix ───
--
-- Return `NULL::timestamptz` for `definitive_at` on this branch (KTD1). NULL — not
-- `created_at`, which is when the DRAFT was written rather than when it was promoted, and
-- would be quietly wrong. It also matches every other early-return branch in this function,
-- and the route already hardcodes `definitive_at: null` for this case, so no consumer changes.
--
-- Idempotent via CREATE OR REPLACE FUNCTION. The full body below is the complete definition —
-- Postgres requires it; you cannot ALTER a function body without rewriting it. Everything
-- other than the one RETURN QUERY line is preserved VERBATIM from
-- `20260512_promote_master_to_definitive_require_am.sql` (lock/FOR UPDATE, not_found, stale,
-- AM-required no_am, clear-prior-Definitive, set-target, client_workspaces.lens_id repoint,
-- audit row). `__tests__/integration/promote-master-definitive.test.ts` asserts each sibling
-- guard against a real Postgres precisely so an accidental behavioural change here is caught.
--
-- ─── The revoke footer ───
--
-- The baseline carries `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL
-- ON FUNCTIONS TO anon, authenticated, service_role`, and migrations run AS postgres. That is
-- the sec-new-01 footgun: a SECURITY DEFINER RPC taking a caller-supplied `p_user_id` lands
-- executable by any signed-in user via PostgREST, who can then forge `changed_by` audit
-- attribution and mutate Definitive state across every workspace. This function is named by
-- name in docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md
-- as having been exposed exactly that way (fixed 2026-06-23, issue #270). Note also that
-- `REVOKE ... FROM PUBLIC` alone does NOT close it — the grants are attached to the roles
-- directly, not inherited from PUBLIC.
--
-- Measured on PG17 (2026-07-25), because the precise trigger matters and is easy to get wrong:
--
--     CREATE FUNCTION            → anon=true   (default privileges attach)
--     + full revoke footer       → anon=false
--     CREATE OR REPLACE, no footer → anon=false (ACL of an EXISTING function is PRESERVED)
--     DROP + CREATE, no footer   → anon=true   (a new object: privileges attach again)
--
-- So a pure replace like this one does not by itself re-open anything, and prod confirms it
-- (proacl was `{postgres=X/postgres,service_role=X/postgres}` both before and after this
-- migration applied). The footer stays anyway: it is idempotent, it is what makes this file
-- safe to re-run against a database where the function does NOT already exist, and it covers
-- the day someone changes the signature — which is a DROP + CREATE, where the grants really do
-- come back. `scripts/compliance/revoke-probe.sql` runs in the migrations-fresh-replay CI job
-- and would catch that case; the integration test asserts this function by name as well.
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

COMMENT ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) IS
  'Atomically promote a Master House Lens version to Definitive. Clears any '
  'prior Definitive for the same lens_id, sets is_definitive=true on the '
  'target, points client_workspaces.lens_id at the lens row, and writes an '
  'audit row. Returns status (ok|not_found|stale|already_definitive|no_am) '
  'plus metadata. Called via .rpc() from U7''s Definitive route. '
  'EXECUTE is restricted to service_role — direct authenticated calls would '
  'bypass the route-level staff gate and forge audit attribution (sec-new-01). '
  'The already_definitive branch returns definitive_at = NULL: it is a no-op, '
  'so there is no promotion timestamp to report (ENG-122, 2026-07-25).';

-- ─── Permissions (see the header — this footer is mandatory on every replace) ───
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) TO service_role;
