-- Carry validated, workspace-scoped chat attachment references into durable WorkflowAgent tasks
-- without exposing the model-facing attachment manifest in persisted user message text.

CREATE OR REPLACE FUNCTION public.create_agent_turn(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_instruction text,
  p_attachments jsonb
)
RETURNS TABLE(task_id uuid, conversation_id uuid, message_id uuid, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_task_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_created boolean;
BEGIN
  IF p_attachments IS NULL THEN
    p_attachments := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_attachments) <> 'array'
     OR jsonb_array_length(p_attachments) > 4 THEN
    RAISE EXCEPTION 'attachments must be an array with at most 4 items'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_attachments) AS item
     WHERE jsonb_typeof(item) <> 'object'
        OR jsonb_typeof(item->'path') <> 'string'
        OR length(item->>'path') = 0
        OR length(item->>'path') > 2000
        OR (
          item ? 'name'
          AND (
            jsonb_typeof(item->'name') <> 'string'
            OR length(item->>'name') > 120
          )
        )
  ) THEN
    RAISE EXCEPTION 'attachment entries are invalid' USING ERRCODE = '22023';
  END IF;

  SELECT result.task_id, result.conversation_id, result.message_id, result.created
    INTO v_task_id, v_conversation_id, v_message_id, v_created
    FROM public.create_agent_turn(
      p_workspace_id,
      p_conversation_id,
      p_actor_user_id,
      p_client_request_id,
      p_instruction
    ) AS result;

  IF v_created AND jsonb_array_length(p_attachments) > 0 THEN
    UPDATE public.agent_tasks
       SET input = jsonb_set(input, '{attachments}', p_attachments, true),
           updated_at = now()
     WHERE id = v_task_id;
  END IF;

  RETURN QUERY
    SELECT v_task_id, v_conversation_id, v_message_id, v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb)
  FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb)
  TO service_role;
ALTER FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb)
  OWNER TO postgres;

-- The durable entry point also carries the server-owned trigger identity and hard per-task tool
-- exclusions used by unattended automation turns. Keep this as an overload so already-deployed
-- callers of the five- and six-argument functions remain valid.
CREATE OR REPLACE FUNCTION public.create_agent_turn(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_instruction text,
  p_attachments jsonb,
  p_trigger_type text,
  p_forbidden_tools jsonb
)
RETURNS TABLE(task_id uuid, conversation_id uuid, message_id uuid, created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_task_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_created boolean;
  v_existing_trigger text;
  v_existing_forbidden jsonb;
BEGIN
  IF p_trigger_type NOT IN ('chat', 'automation', 'cron') THEN
    RAISE EXCEPTION 'unsupported agent trigger type' USING ERRCODE = '22023';
  END IF;
  IF p_forbidden_tools IS NULL THEN
    p_forbidden_tools := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_forbidden_tools) <> 'array'
     OR jsonb_array_length(p_forbidden_tools) > 20
     OR EXISTS (
       SELECT 1
         FROM jsonb_array_elements(p_forbidden_tools) AS item
        WHERE jsonb_typeof(item) <> 'string'
           OR length(btrim(item #>> '{}')) = 0
           OR length(item #>> '{}') > 100
     ) THEN
    RAISE EXCEPTION 'forbidden_tools must be an array of at most 20 tool names'
      USING ERRCODE = '22023';
  END IF;

  SELECT result.task_id, result.conversation_id, result.message_id, result.created
    INTO v_task_id, v_conversation_id, v_message_id, v_created
    FROM public.create_agent_turn(
      p_workspace_id,
      p_conversation_id,
      p_actor_user_id,
      p_client_request_id,
      p_instruction,
      p_attachments
    ) AS result;

  IF v_created THEN
    UPDATE public.agent_tasks
       SET trigger_type = p_trigger_type,
           input = jsonb_set(input, '{forbiddenTools}', p_forbidden_tools, true),
           updated_at = now()
     WHERE id = v_task_id;
  ELSE
    SELECT trigger_type, COALESCE(input->'forbiddenTools', '[]'::jsonb)
      INTO v_existing_trigger, v_existing_forbidden
      FROM public.agent_tasks
     WHERE id = v_task_id;
    IF v_existing_trigger IS DISTINCT FROM p_trigger_type
       OR v_existing_forbidden IS DISTINCT FROM p_forbidden_tools THEN
      RAISE EXCEPTION 'client request is already bound to different trigger policy'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN QUERY SELECT v_task_id, v_conversation_id, v_message_id, v_created;
END;
$function$;

REVOKE ALL ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb,text,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb,text,jsonb)
  TO service_role;
ALTER FUNCTION public.create_agent_turn(uuid,uuid,uuid,uuid,text,jsonb,text,jsonb)
  OWNER TO postgres;
