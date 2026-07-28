-- Cancellation settlement must inspect the private effect ledger without exposing
-- agent_runtime through PostgREST. Keep this RPC service-role-only.
BEGIN;

CREATE OR REPLACE FUNCTION public.settle_agent_task_cancellation(
  p_task_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, agent_runtime
AS $function$
DECLARE
  v_workspace_id uuid;
  v_task public.agent_tasks%ROWTYPE;
  v_pending_effect_ids jsonb;
  v_unresolved_effect_ids jsonb;
  v_refunded_credits integer;
  v_error_id uuid;
BEGIN
  IF p_task_id IS NULL THEN
    RAISE EXCEPTION 'task_id is required' USING ERRCODE = '22004';
  END IF;

  SELECT workspace_id INTO v_workspace_id
    FROM public.agent_tasks
   WHERE id = p_task_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002';
  END IF;

  -- Match the task lifecycle lock order: workspace first, then task.
  PERFORM 1
    FROM public.client_workspaces
   WHERE id = v_workspace_id
   FOR UPDATE;
  SELECT * INTO v_task
    FROM public.agent_tasks
   WHERE id = p_task_id
   FOR UPDATE;

  IF v_task.runtime IS DISTINCT FROM 'workflow-agent-v1' THEN
    RAISE EXCEPTION 'workflow task not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_task.status = 'cancelled' THEN
    SELECT COALESCE(sum(e.refunded_credits), 0)::integer
      INTO v_refunded_credits
      FROM agent_runtime.effects e
     WHERE e.task_id = p_task_id;
    RETURN jsonb_build_object(
      'status', 'cancelled',
      'refundedCredits', v_refunded_credits
    );
  END IF;
  IF v_task.status <> 'cancelling' THEN
    RAISE EXCEPTION 'task is not cancelling from status %', v_task.status
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(jsonb_agg(e.id ORDER BY e.created_at), '[]'::jsonb)
    INTO v_pending_effect_ids
    FROM agent_runtime.effects e
   WHERE e.task_id = p_task_id
     AND e.state IN ('pending', 'claimed', 'submitted', 'cancel_requested');
  IF jsonb_array_length(v_pending_effect_ids) > 0 THEN
    RETURN jsonb_build_object(
      'status', 'cancelling',
      'pendingEffectIds', v_pending_effect_ids
    );
  END IF;

  SELECT COALESCE(jsonb_agg(e.id ORDER BY e.created_at), '[]'::jsonb)
    INTO v_unresolved_effect_ids
    FROM agent_runtime.effects e
   WHERE e.task_id = p_task_id
     AND e.state IN ('indeterminate', 'succeeded');
  IF jsonb_array_length(v_unresolved_effect_ids) > 0 THEN
    v_error_id := gen_random_uuid();
    UPDATE public.agent_tasks
       SET status = 'needs_reconciliation',
           reconciliation_reason = 'cancellation_unresolved_effects',
           last_error_code = 'cancellation_unresolved_effects',
           last_error_message = left(
             'Cancellation requires reconciliation for effects: '
             || v_unresolved_effect_ids::text,
             1000
           ),
           error_id = v_error_id,
           updated_at = now()
     WHERE id = p_task_id
       AND status = 'cancelling';
    RETURN jsonb_build_object(
      'status', 'needs_reconciliation',
      'effectIds', v_unresolved_effect_ids,
      'errorId', v_error_id
    );
  END IF;

  SELECT COALESCE(sum(e.refunded_credits), 0)::integer
    INTO v_refunded_credits
    FROM agent_runtime.effects e
   WHERE e.task_id = p_task_id;
  PERFORM public.mark_agent_task_terminal(
    p_task_id,
    'cancelled',
    jsonb_build_object('refundedCredits', v_refunded_credits),
    NULL,
    NULL
  );
  RETURN jsonb_build_object(
    'status', 'cancelled',
    'refundedCredits', v_refunded_credits
  );
END;
$function$;

ALTER FUNCTION public.settle_agent_task_cancellation(uuid) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.settle_agent_task_cancellation(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_agent_task_cancellation(uuid)
  TO service_role;

COMMENT ON FUNCTION public.settle_agent_task_cancellation(uuid) IS
  'Atomically settles a cancelling workflow-agent task against the private effect ledger; service-role only.';

COMMIT;
