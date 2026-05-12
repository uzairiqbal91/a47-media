-- Make the client_workspaces version-bump trigger column-aware.
--
-- Without this change, every sample_inputs auto-save (debounced as the AM
-- types writing samples) bumps the workspace version. The AM's open
-- ClientMetadataHeader holds a stale `expected_version` snapshot and gets
-- 409 on the next editorial save — even though the only thing that changed
-- in between was draft text.
--
-- This trigger now treats sample_inputs as a draft-tier column: changes
-- there don't bump version. All other meaningful editorial columns continue
-- to bump version on UPDATE. updated_at is still touched so reverse-chrono
-- queries reflect the most recent activity.
--
-- Idempotent: CREATE OR REPLACE FUNCTION.
--
-- ─── Maintenance trap (dm-8) ────────────────────────────────────────────
-- The IS-NOT-DISTINCT-FROM block below enumerates editorial-tier columns
-- EXPLICITLY (one IS-NOT-DISTINCT-FROM per column). This is intentional —
-- a generic `to_jsonb(NEW) - 'sample_inputs' = to_jsonb(OLD) - 'sample_inputs'`
-- form would auto-cover new columns but at the cost of opacity and
-- per-row JSON overhead on every UPDATE.
--
-- Cost of the explicit form: ANY new column added to `client_workspaces`
-- requires touching this trigger. Two scenarios to be aware of:
--
--   1. Adding a new EDITORIAL-tier column (e.g. a new beat/policy field):
--      add it to the IS-NOT-DISTINCT-FROM block below so edits to OTHER
--      columns (e.g. sample_inputs) don't falsely bypass the version
--      bump on a row that ALSO changed the new field. If you forget, the
--      sample_inputs-only path will mishandle combined writes — the
--      version stays put even though an editorial-tier column changed.
--
--   2. Adding a new DRAFT-tier column (a sibling to sample_inputs that
--      should NOT bump version): do NOT add it to the block. Without
--      action it will fall into the editorial-tier branch and bump
--      version on every keystroke — see the bug this migration fixes.
--      Instead, broaden the first `IF` predicate to also tolerate the
--      new draft column changing (mirror the `sample_inputs IS DISTINCT
--      FROM` clause).
--
-- If you find this trigger growing past ~15-20 columns, the to_jsonb
-- diff form becomes more defensible — revisit the trade-off then.

-- `SET search_path = public` mirrors the harden_helper_functions_search_path
-- migration. Without this line, CREATE OR REPLACE silently reverts the
-- hardening because function attributes (SET search_path among them) must be
-- re-stated on every redefinition — they're not preserved across redefines
-- (post-PR-222 ce-code-review dm-2).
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
