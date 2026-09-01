-- Archiving a client workspace PAUSES every automation attached to it.
--
-- Archiving is already honoured by every read path (`listClientWorkspaces`, `createStaffWorkspaceSession`,
-- the detail page) — but NOT by the automation cron. `getDueAutomations` selects on `status = 'active'`
-- alone and never looks at the workspace, so an archived client's automations kept generating drafts and
-- spending credits against a workspace staff can no longer even open. Archiving looked like a stop; it
-- was only a hide.
--
-- The rule lives in the DATABASE, not the archive route, because `archived_at` has more than one writer:
-- `archiveWorkspace()` today, plus hand-run SQL and any future admin tool. A trigger holds for all of
-- them; a line in the route holds only for the route.
--
-- ─── Deliberately one-way ───
--
-- UNARCHIVING DOES NOT RESUME. Pausing on archive is a safety stop; resuming is a spending decision, and
-- the trigger cannot know which of a workspace's automations were paused BY the archive versus paused by
-- a human weeks earlier. Restoring the wrong ones silently restarts billing on a client's behalf. Staff
-- re-enable the ones they want from the automations page — which is also where they'd notice one they
-- had meant to leave off.
--
-- Defence in depth, in the app layer (same commit): `getDueAutomations` skips archived workspaces
-- outright, and the toggle route refuses to re-activate an automation whose workspace is archived. The
-- trigger fires only on the archive TRANSITION, so without those two an automation flipped back on
-- afterwards would run again.

BEGIN;

CREATE OR REPLACE FUNCTION public.client_workspaces_pause_automations_on_archive()
RETURNS trigger AS $$
BEGIN
  -- `status <> 'paused'` keeps the write to the rows that actually change, so an already-paused
  -- automation's `updated_at` is not disturbed (it would otherwise read as "edited when archived").
  UPDATE public.automations
     SET status = 'paused',
         updated_at = now()
   WHERE client_workspace_id = NEW.id
     AND status <> 'paused';

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

COMMENT ON FUNCTION public.client_workspaces_pause_automations_on_archive() IS
  'Pauses every automation on a client workspace at the moment it is archived. One-way by design: unarchiving does not resume them (see the migration header). SECURITY DEFINER so the pause lands regardless of which identity performed the archive.';

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES on this project; keep the function out of
-- the Data API (CLAUDE.md / supabase-secdef-default-privileges).
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM anon;
REVOKE ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() FROM authenticated;
GRANT ALL ON FUNCTION public.client_workspaces_pause_automations_on_archive() TO service_role;

-- AFTER, not BEFORE: the pause is a side effect on another table, not a correction to this row.
-- The WHEN clause pins the ARCHIVE transition only — an unarchive (NOT NULL -> NULL) and an ordinary
-- edit to an already-archived workspace both leave automations alone.
DROP TRIGGER IF EXISTS client_workspaces_pause_automations_on_archive ON public.client_workspaces;
CREATE TRIGGER client_workspaces_pause_automations_on_archive
  AFTER UPDATE OF archived_at ON public.client_workspaces
  FOR EACH ROW
  WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
  EXECUTE FUNCTION public.client_workspaces_pause_automations_on_archive();

-- ─── Backfill ───
-- Workspaces archived BEFORE this trigger existed still have live automations. Bring them to the
-- state the rule would have produced.
UPDATE public.automations a
   SET status = 'paused',
       updated_at = now()
  FROM public.client_workspaces w
 WHERE w.id = a.client_workspace_id
   AND w.archived_at IS NOT NULL
   AND a.status <> 'paused';

COMMIT;
