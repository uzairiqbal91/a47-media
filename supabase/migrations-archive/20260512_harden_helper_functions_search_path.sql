-- ============================================
-- Harden helper functions: pin search_path = public + replace fragile JWT-
-- claim check on prevent_self_update_is_staff with an allowlist on
-- service_role.
-- Date: 2026-05-12
-- Plan: code-review residuals dm-4 (P3) + sec-05/dm-3 (P2)
--
-- ─── dm-4 (P3) ───
-- Five helper functions were created without an explicit `SET search_path`.
-- Without it, a malicious search_path on the caller's session can route
-- unqualified table/function references through a shadow schema. None of
-- these functions reference unqualified objects today, but pinning
-- search_path = public defends against future refactors and matches the
-- pattern used by promote_master_to_definitive.
--
-- The bodies below are reproduced VERBATIM from their originating migrations
-- (only addition: `SET search_path = public`). Source migrations:
--   - is_staff(uid uuid)                           → 20260511_add_is_staff_to_publishers.sql
--   - prevent_self_update_is_staff()               → 20260511_add_is_staff_to_publishers.sql  (BODY ALSO REPLACED — see sec-05 below)
--   - increment_client_workspace_version()         → 20260512_skip_version_bump_on_sample_inputs_only.sql (latest definition)
--   - set_client_interview_updated_at()            → 20260511_create_client_interviews.sql
--   - set_editorial_guideline_version_updated_at() → 20260511_create_editorial_guideline_versions.sql
--
-- ─── sec-05 / dm-3 (P2) ───
-- The original prevent_self_update_is_staff() body checks
-- `current_setting('request.jwt.claim.role', true) = 'authenticated'`. The
-- second arg `true` makes current_setting return NULL when the GUC is
-- unset, and NULL != 'authenticated' → the IF branch is skipped → the
-- update is allowed. Concretely: any context that does not set the GUC
-- (raw psql, background workers, broken request pipelines) silently
-- bypasses the trigger.
--
-- Replacement uses an allowlist on `auth.role()` (the same helper other
-- migrations use): only service_role is permitted to flip is_staff. NULL
-- callers no longer bypass — they fall through to the RAISE EXCEPTION
-- branch.
-- ============================================

-- ─── is_staff(uid uuid) ───
CREATE OR REPLACE FUNCTION is_staff(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT COALESCE((SELECT is_staff FROM publishers WHERE id = uid), false)
$$;

-- ─── prevent_self_update_is_staff() ───
-- Body REPLACED: allowlist on service_role (was: denylist on authenticated).
CREATE OR REPLACE FUNCTION prevent_self_update_is_staff()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Allowlist: only service_role may change is_staff. Every other caller
  -- (including NULL / unset GUC) is blocked when the column is changing.
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    IF NEW.is_staff IS DISTINCT FROM OLD.is_staff THEN
      RAISE EXCEPTION 'is_staff is not user-mutable; only service_role may flip this column';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ─── increment_client_workspace_version() ───
-- Body preserved verbatim from 20260512_skip_version_bump_on_sample_inputs_only.sql.
CREATE OR REPLACE FUNCTION public.increment_client_workspace_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  -- If only sample_inputs changed (plus the derived updated_by / updated_at),
  -- treat as a draft-only update and preserve version.
  IF NEW.sample_inputs IS DISTINCT FROM OLD.sample_inputs
     AND NEW.name = OLD.name
     AND NEW.slug = OLD.slug
     AND NEW.lens_id IS NOT DISTINCT FROM OLD.lens_id
     AND NEW.brand_kit_id IS NOT DISTINCT FROM OLD.brand_kit_id
     AND NEW.agent_config IS NOT DISTINCT FROM OLD.agent_config
     AND NEW.am_user_id IS NOT DISTINCT FROM OLD.am_user_id
     AND NEW.editorial_owner_name IS NOT DISTINCT FROM OLD.editorial_owner_name
     AND NEW.interview_date IS NOT DISTINCT FROM OLD.interview_date
     AND NEW.primary_beats IS NOT DISTINCT FROM OLD.primary_beats
     AND NEW.next_refresh_due IS NOT DISTINCT FROM OLD.next_refresh_due
     AND NEW.archived_at IS NOT DISTINCT FROM OLD.archived_at
  THEN
    NEW.version := OLD.version;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- Editorial-tier update — bump version.
  NEW.version := COALESCE(OLD.version, 0) + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

-- ─── set_client_interview_updated_at() ───
-- Body preserved verbatim from 20260511_create_client_interviews.sql.
CREATE OR REPLACE FUNCTION set_client_interview_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ─── set_editorial_guideline_version_updated_at() ───
-- Body preserved verbatim from 20260511_create_editorial_guideline_versions.sql.
CREATE OR REPLACE FUNCTION public.set_editorial_guideline_version_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION prevent_self_update_is_staff() IS
  'BEFORE UPDATE trigger on publishers. Allowlist: only auth.role() = '
  '''service_role'' may change is_staff. Replaces the original fragile '
  'current_setting(''request.jwt.claim.role'', true) = ''authenticated'' '
  'denylist (NULL GUC silently bypassed the check).';
