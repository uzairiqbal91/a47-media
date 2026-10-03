-- ENG-1018 — Stop on a chat request that is WAITING (for the operator's answer to a question card,
-- for an approval, on a long step, or — since ENG-1001 — for a free compute slot) failed with
--   new row for relation "agent_tasks" violates check constraint "agent_tasks_wait_reason_check"
-- and the request could not be stopped at all.
--
-- `agent_tasks_wait_reason_check` allows a `status_reason` ONLY while `status = 'waiting'`, and
-- requires it to be NULL for every other status. `request_agent_cancellation` moved a waiting task
-- to `cancelling` but left its `status_reason` ('user_input' / 'approval' / 'external_job') in
-- place, so the update was refused. Every other transition out of `waiting` already clears it
-- (`acquire_agent_compute_slot`, `mark_agent_task_terminal`).
--
-- The ONLY change from the live definition (identical on staging and production, read with
-- pg_get_functiondef on 2 Oct) is `status_reason = NULL` in the UPDATE. Signature, SECURITY DEFINER,
-- search_path, the lock order (workspace, then task), the access check, the cancellable statuses
-- and the slot release are byte-for-byte what they were. `wait_sequence` and `waiting_at` are kept:
-- `wait_sequence` is the monotonic token the workflow hooks are keyed on, and nothing reads
-- `waiting_at` for a task that is not waiting.
--
-- What happens to a task with a paid external effect is unchanged: cancellation only REQUESTS the
-- stop; `settle_agent_task_cancellation` still keeps a task with a pending/submitted effect in
-- `cancelling` and sends one with an indeterminate/succeeded effect to `needs_reconciliation`.

CREATE OR REPLACE FUNCTION public.request_agent_cancellation(
  p_task_id uuid,
  p_requested_by uuid,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE v_workspace_id uuid; v_task public.agent_tasks%ROWTYPE; v_created_by uuid;
BEGIN
  SELECT workspace_id INTO v_workspace_id FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  SELECT created_by INTO v_created_by FROM public.client_workspaces WHERE id = v_workspace_id FOR UPDATE;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;
  IF v_created_by IS DISTINCT FROM p_requested_by AND NOT public.is_staff(p_requested_by) THEN
    RAISE EXCEPTION 'workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF v_task.status = 'cancelling' THEN RETURN false; END IF;
  IF v_task.status NOT IN ('queued','dispatching','running','waiting','needs_reconciliation') THEN
    RAISE EXCEPTION 'task is not cancellable from status %', v_task.status USING ERRCODE = '23514';
  END IF;
  UPDATE public.agent_tasks
     SET status = 'cancelling', status_reason = NULL, current_stage = 'cancelling',
         cancel_requested_at = now(), cancel_requested_by = p_requested_by,
         cancel_reason = p_reason, updated_at = now()
   WHERE id = p_task_id;
  DELETE FROM public.agent_workspace_compute_slots WHERE task_id = p_task_id;
  RETURN true;
END;
$function$;

-- Grants exactly as they are live: owner postgres, EXECUTE for service_role only. CREATE OR REPLACE
-- keeps the existing ACL, but this repo's default privileges grant every new function to anon and
-- authenticated, so the footer is restated rather than trusted (supabase-secdef-default-privileges).
ALTER FUNCTION public.request_agent_cancellation(uuid,uuid,text) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.request_agent_cancellation(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_agent_cancellation(uuid,uuid,text) TO service_role;

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT position('status_reason = NULL' in pg_get_functiondef(
--            'public.request_agent_cancellation(uuid,uuid,text)'::regprocedure)) > 0 AS clears_reason;
--   -- expected: t
--   SELECT proacl::text, proowner::regrole, prosecdef, proconfig::text
--     FROM pg_proc WHERE oid = 'public.request_agent_cancellation(uuid,uuid,text)'::regprocedure;
--   -- expected: {postgres=X/postgres,service_role=X/postgres} | postgres | t | {"search_path=pg_catalog, public"}
--   SELECT has_function_privilege('anon', 'public.request_agent_cancellation(uuid,uuid,text)', 'EXECUTE')
--       OR has_function_privilege('authenticated', 'public.request_agent_cancellation(uuid,uuid,text)', 'EXECUTE');
--   -- expected: f
--   -- Behaviour, inside a transaction that is rolled back: a task waiting on a question can be stopped.
--   BEGIN;
--   SELECT public.request_agent_cancellation(t.id, w.created_by, 'verify')
--     FROM public.agent_tasks t JOIN public.client_workspaces w ON w.id = t.workspace_id
--    WHERE t.status = 'waiting' AND t.status_reason = 'user_input' LIMIT 1;
--   -- expected: t (and no check-constraint error)
--   ROLLBACK;
