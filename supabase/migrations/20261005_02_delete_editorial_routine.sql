-- ENG-1059 — delete a workspace's morning editorial so the client can start afresh.
--
-- Andre, 5 Oct 2026: "there needs to be a way or a button whereby a user could just delete their
-- morning editorial whenever they want to start afresh." Pausing keeps everything, "start setup
-- again" keeps the history, and an archived routine is terminal (`saveRoutineSetup` refuses it), so
-- before this there was no way back to the fresh setup screen.
--
-- Deleting the routine row cascades to everything the morning editorial owns: `daily_plans` (and
-- their items and events), `editorial_routine_runs`, `editorial_routine_events` and
-- `editorial_weekly_reviews`. Pieces already made (`content_outputs`) are not in the cascade and
-- stay in the Content Library; the workspace's own publications and brand guideline are untouched.
--
-- ── Why a function and not a client-side check then delete ──
-- A piece that is `publishing` has been handed to Post for Me: the post may already be live, and
-- deleting its record would leave an external effect nobody can observe (critical invariant: unknown
-- external effects are observed or escalated, never dropped). A `making` piece is a paid task in
-- flight. Checking that from the app and then
-- deleting leaves a window in which the sweep claims a piece between the two. Here the routine row
-- and every one of its items are locked FOR UPDATE first, so a concurrent claim either committed
-- before us (and we see it and refuse) or waits and then finds no row.
--
-- Accepted gap (the same one a pause accepts in `execution-dispatch.ts`): when dispatch creates a turn
-- and then fails to start it, the item goes back to `queued` with no task id while the turn may still
-- run. Deleting then leaves that turn to finish as an unpublished draft — the headless run cannot
-- publish, and nothing is lost but its cost.
--
-- Returns 'deleted', 'not_found' or 'piece_in_flight'. Service role only.

BEGIN;

CREATE OR REPLACE FUNCTION public.delete_editorial_routine(p_workspace_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_routine_id uuid;
BEGIN
  SELECT r.id INTO v_routine_id
    FROM public.editorial_routines r
   WHERE r.client_workspace_id = p_workspace_id
   FOR UPDATE;

  IF v_routine_id IS NULL THEN
    RETURN 'not_found';
  END IF;

  PERFORM 1
     FROM public.daily_plan_items i
     JOIN public.daily_plans p ON p.id = i.plan_id
    WHERE p.routine_id = v_routine_id
      FOR UPDATE OF i;

  IF EXISTS (
    SELECT 1
      FROM public.daily_plan_items i
      JOIN public.daily_plans p ON p.id = i.plan_id
     WHERE p.routine_id = v_routine_id
       AND i.execution_status IN ('making', 'publishing')
  ) THEN
    RETURN 'piece_in_flight';
  END IF;

  DELETE FROM public.editorial_routines WHERE id = v_routine_id;
  RETURN 'deleted';
END;
$function$;

COMMENT ON FUNCTION public.delete_editorial_routine(uuid) IS
  'ENG-1059 — delete a workspace''s editorial routine and everything that cascades from it, refusing while a piece is being made or posted. Returns deleted | not_found | piece_in_flight.';

-- Default privileges on this project grant EXECUTE on every new function to anon and authenticated
-- at CREATE time, so revoking PUBLIC alone leaves it open. All three, by full signature.
REVOKE EXECUTE ON FUNCTION public.delete_editorial_routine(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_editorial_routine(uuid) TO service_role;

COMMIT;
