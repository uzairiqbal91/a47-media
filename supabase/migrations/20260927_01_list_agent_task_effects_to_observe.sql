-- ENG-851: let the reconciler read a task's submitted / indeterminate effects.
--
-- The reconciler read `agent_runtime.effects` through the Supabase REST client. PostgREST only
-- exposes `public` (and `graphql_public`), and service_role has no USAGE on `agent_runtime`, so that
-- read always failed with `PGRST106 Invalid schema: agent_runtime`. A task left at
-- `running / effect_submitted` therefore made the reconciler throw for it every tick: its submitted
-- effects were never observed and an indeterminate one was never escalated to
-- `needs_reconciliation`.
--
-- The effect ledger is private by design: every other read and write goes through a
-- `public.*agent_effect*` SECURITY DEFINER function (see 20260723161627_settle_agent_task_cancellation).
-- This adds the read the reconciler needs in the same shape: only the two columns it uses, only the
-- two states it acts on, for one task.
--
-- EXECUTE is service_role only. Default privileges on this project grant EXECUTE to anon and
-- authenticated at CREATE time, so REVOKE FROM PUBLIC alone would leave it open; all three are
-- revoked by name.

BEGIN;

CREATE OR REPLACE FUNCTION public.list_agent_task_effects_to_observe(p_task_id uuid)
RETURNS TABLE (id uuid, state text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT e.id, e.state
    FROM agent_runtime.effects e
   WHERE e.task_id = p_task_id
     AND e.state IN ('submitted', 'indeterminate')
   ORDER BY e.created_at, e.id
$function$;

ALTER FUNCTION public.list_agent_task_effects_to_observe(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.list_agent_task_effects_to_observe(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_agent_task_effects_to_observe(uuid)
  TO service_role;

COMMENT ON FUNCTION public.list_agent_task_effects_to_observe(uuid) IS
  'ENG-851: id and state of a task''s submitted/indeterminate effects in the private effect ledger, for the reconciler; service-role only.';

COMMIT;

-- Verify (run on BOTH staging and production):
--
--   SELECT p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) AS owner,
--          has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role,
--          has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated,
--          has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
--     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND p.proname = 'list_agent_task_effects_to_observe';
--
--   Expected: exactly one row: t | {"search_path=\"\""} | postgres | t | f | f
--
--   SET ROLE service_role;
--   SELECT * FROM public.list_agent_task_effects_to_observe(gen_random_uuid());  -- 0 rows, no error
--   RESET ROLE;
