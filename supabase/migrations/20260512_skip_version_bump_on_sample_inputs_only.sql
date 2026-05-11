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

CREATE OR REPLACE FUNCTION public.increment_client_workspace_version()
RETURNS trigger
LANGUAGE plpgsql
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
