-- ENG-648 — stop the green-dog Postgres Error Rate storm from record_agent_task_input.
--
-- The wait-consumption RPC raised application conflicts with ERRCODE 40001
-- (serialization_failure). PostgREST and clients treat 40001 as retryable, so
-- "already consumed" / "stale wait" re-hit the same RAISE and flooded ERROR
-- (~780k / ~780k Postgres errors in a 2h window on green-dog).
--
-- 22023 (invalid_parameter_value) is already used in this function for bad
-- args. Class 22 is never in the Postgres retry set (40001 / 40P01), so both
-- conflict raises use it. Happy-path insert and FOR UPDATE locking are unchanged.
-- Same-payload replay (client_request_id + actor + content) still returns the row.

CREATE OR REPLACE FUNCTION public.record_agent_task_input(
  p_workspace_id uuid,
  p_task_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_wait_sequence integer,
  p_content jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_task public.agent_tasks%ROWTYPE;
  v_conversation public.agent_conversations%ROWTYPE;
  v_input public.agent_task_inputs%ROWTYPE;
BEGIN
  IF p_client_request_id IS NULL OR p_wait_sequence < 1 OR p_content IS NULL
     OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 16384 THEN
    RAISE EXCEPTION 'invalid task input' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.client_workspaces WHERE id = p_workspace_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'workspace not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO v_task FROM public.agent_tasks WHERE id = p_task_id FOR UPDATE;
  IF NOT FOUND OR v_task.runtime IS DISTINCT FROM 'workflow-agent-v1'
     OR v_task.workspace_id IS DISTINCT FROM p_workspace_id THEN
    RAISE EXCEPTION 'workflow task identity mismatch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_conversation
    FROM public.agent_conversations
   WHERE id = v_task.conversation_id;
  IF NOT FOUND OR v_conversation.archived_at IS NOT NULL
     OR v_conversation.started_by IS DISTINCT FROM p_actor_user_id THEN
    RAISE EXCEPTION 'only the conversation starter may provide input' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_input
    FROM public.agent_task_inputs
   WHERE task_id = p_task_id AND wait_sequence = p_wait_sequence
   FOR UPDATE;
  IF FOUND THEN
    IF v_input.client_request_id = p_client_request_id
       AND v_input.actor_user_id = p_actor_user_id
       AND v_input.content = p_content THEN
      RETURN to_jsonb(v_input);
    END IF;
    RAISE EXCEPTION 'task input wait has already been consumed' USING ERRCODE = '22023';
  END IF;

  IF v_task.status IS DISTINCT FROM 'waiting'
     OR v_task.status_reason IS DISTINCT FROM 'user_input'
     OR v_task.wait_sequence IS DISTINCT FROM p_wait_sequence THEN
    RAISE EXCEPTION 'task input wait sequence is stale' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.agent_task_inputs(
    workspace_id, task_id, wait_sequence, client_request_id, actor_user_id, content
  ) VALUES (
    p_workspace_id, p_task_id, p_wait_sequence, p_client_request_id, p_actor_user_id, p_content
  ) RETURNING * INTO v_input;
  RETURN to_jsonb(v_input);
END;
$function$;
