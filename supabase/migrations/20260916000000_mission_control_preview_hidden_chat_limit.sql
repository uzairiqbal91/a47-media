BEGIN;

ALTER TABLE public.mission_control_preview_daily_usage
  DROP CONSTRAINT IF EXISTS mission_control_preview_daily_usage_accepted_messages_check;
ALTER TABLE public.mission_control_preview_daily_usage
  ADD CONSTRAINT mission_control_preview_daily_usage_accepted_messages_check
  CHECK (accepted_messages BETWEEN 0 AND 100);

CREATE OR REPLACE FUNCTION public.create_mission_control_preview_turn(
  p_workspace_id uuid,
  p_session_id uuid,
  p_client_slug text,
  p_conversation_id uuid,
  p_actor_user_id uuid,
  p_client_request_id uuid,
  p_instruction text
) RETURNS TABLE(
  task_id uuid, conversation_id uuid, message_id uuid, created boolean,
  accepted_messages integer, remaining_messages integer, resets_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_session public.mission_control_preview_sessions%ROWTYPE;
  v_task public.agent_tasks%ROWTYPE;
  v_conversation public.agent_conversations%ROWTYPE;
  v_task_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_used integer;
  v_date date;
  v_reset timestamptz;
  v_constraint text;
  v_instruction text := btrim(p_instruction);
BEGIN
  IF p_workspace_id IS NULL OR p_session_id IS NULL OR p_actor_user_id IS NULL OR p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'preview identities are required' USING ERRCODE = '22004';
  END IF;
  IF v_instruction IS NULL OR char_length(v_instruction) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'instruction must contain 1 to 4000 trimmed characters' USING ERRCODE = '22023';
  END IF;
  IF p_client_slug IS NULL OR p_client_slug NOT IN ('meranti-coffee','lumen-health','northbank-homes','arc-and-stone') THEN
    RAISE EXCEPTION 'invalid preview client' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mission_control_preview:' || p_actor_user_id::text, 0));
  SELECT s.* INTO v_session FROM public.mission_control_preview_sessions s
    WHERE s.id = p_session_id FOR SHARE;
  IF NOT FOUND OR v_session.actor_user_id IS DISTINCT FROM p_actor_user_id
    OR v_session.workspace_id IS DISTINCT FROM p_workspace_id THEN
    RAISE EXCEPTION 'preview session access denied' USING ERRCODE = '42501';
  END IF;
  IF v_session.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'preview session expired' USING ERRCODE = 'PM003';
  END IF;
  PERFORM 1 FROM public.client_workspaces w
    WHERE w.id = p_workspace_id AND w.created_by = p_actor_user_id
      AND w.workspace_kind = 'mission_control_preview' AND w.archived_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'preview workspace access denied' USING ERRCODE = '42501';
  END IF;
  IF v_session.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'preview session expired' USING ERRCODE = 'PM003';
  END IF;
  IF NOT COALESCE((v_session.state->'clients') ? p_client_slug, false) THEN
    RAISE EXCEPTION 'client is not in preview session' USING ERRCODE = '23514';
  END IF;

  v_date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_reset := (v_date + 1)::timestamp AT TIME ZONE 'UTC';
  SELECT t.* INTO v_task FROM public.agent_tasks t
    WHERE t.triggered_by = p_actor_user_id AND t.client_request_id = p_client_request_id
      AND t.execution_profile = 'mission_control_preview';
  IF FOUND THEN
    IF v_task.workspace_id IS DISTINCT FROM p_workspace_id
      OR v_task.preview_session_id IS DISTINCT FROM p_session_id
      OR v_task.preview_client_slug IS DISTINCT FROM p_client_slug
      OR (p_conversation_id IS NOT NULL AND v_task.conversation_id IS DISTINCT FROM p_conversation_id)
      OR v_task.input->>'message' IS DISTINCT FROM v_instruction THEN
      RAISE EXCEPTION 'preview request identity mismatch' USING ERRCODE = '23514';
    END IF;
    SELECT c.* INTO v_conversation FROM public.agent_conversations c WHERE c.id = v_task.conversation_id;
    IF NOT FOUND OR v_conversation.workspace_id IS DISTINCT FROM p_workspace_id
      OR v_conversation.started_by IS DISTINCT FROM p_actor_user_id
      OR v_conversation.execution_profile IS DISTINCT FROM 'mission_control_preview'
      OR v_conversation.preview_session_id IS DISTINCT FROM p_session_id
      OR v_conversation.preview_client_slug IS DISTINCT FROM p_client_slug THEN
      RAISE EXCEPTION 'preview conversation identity mismatch' USING ERRCODE = '23514';
    END IF;
    SELECT m.id INTO v_message_id FROM public.agent_messages m
      WHERE m.task_id = v_task.id AND m.event_key = 'user:initial'
        AND m.conversation_id = v_task.conversation_id AND m.workspace_id = p_workspace_id
        AND m.sender_id = p_actor_user_id AND m.content = v_instruction;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'preview initial message missing' USING ERRCODE = '23514';
    END IF;
    SELECT u.accepted_messages INTO v_used FROM public.mission_control_preview_daily_usage u
      WHERE u.actor_user_id = p_actor_user_id AND u.usage_date = v_date;
    v_used := COALESCE(v_used, 0);
    RETURN QUERY SELECT v_task.id, v_task.conversation_id, v_message_id, false,
      LEAST(v_used, 10), GREATEST(10 - LEAST(v_used, 10), 0), v_reset;
    RETURN;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    SELECT c.* INTO v_conversation FROM public.agent_conversations c WHERE c.id = p_conversation_id FOR UPDATE;
    IF NOT FOUND OR v_conversation.archived_at IS NOT NULL
      OR v_conversation.workspace_id IS DISTINCT FROM p_workspace_id
      OR v_conversation.started_by IS DISTINCT FROM p_actor_user_id
      OR v_conversation.execution_profile IS DISTINCT FROM 'mission_control_preview'
      OR v_conversation.preview_session_id IS DISTINCT FROM p_session_id
      OR v_conversation.preview_client_slug IS DISTINCT FROM p_client_slug THEN
      RAISE EXCEPTION 'preview conversation identity mismatch' USING ERRCODE = '23514';
    END IF;
  END IF;

  v_date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_reset := (v_date + 1)::timestamp AT TIME ZONE 'UTC';
  INSERT INTO public.mission_control_preview_daily_usage(actor_user_id, usage_date)
    VALUES (p_actor_user_id, v_date) ON CONFLICT DO NOTHING;
  SELECT u.accepted_messages INTO v_used FROM public.mission_control_preview_daily_usage u
    WHERE u.actor_user_id = p_actor_user_id AND u.usage_date = v_date FOR UPDATE;
  IF v_session.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'preview session expired' USING ERRCODE = 'PM003';
  END IF;
  IF v_used >= 100 THEN
    RAISE EXCEPTION 'preview daily message limit reached' USING ERRCODE = 'PM001';
  END IF;

  v_conversation_id := p_conversation_id;
  IF v_conversation_id IS NULL THEN
    INSERT INTO public.agent_conversations(workspace_id, started_by, execution_profile, preview_session_id, preview_client_slug)
      VALUES (p_workspace_id, p_actor_user_id, 'mission_control_preview', p_session_id, p_client_slug)
      RETURNING id INTO v_conversation_id;
  END IF;
  BEGIN
    INSERT INTO public.agent_tasks(
      workspace_id, triggered_by, trigger_type, conversation_id, status, task_type, input,
      runtime, runtime_version, client_request_id, current_stage, execution_profile, preview_session_id, preview_client_slug
    ) VALUES (
      p_workspace_id, p_actor_user_id, 'chat', v_conversation_id, 'queued', 'agent_turn',
      jsonb_build_object('message', v_instruction), 'workflow-agent-v1', 1, p_client_request_id, 'queued',
      'mission_control_preview', p_session_id, p_client_slug
    ) RETURNING id INTO v_task_id;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint IN ('agent_tasks_one_active_preview_per_actor', 'agent_tasks_one_nonterminal_conversation') THEN
      RAISE EXCEPTION 'preview turn already active' USING ERRCODE = 'PM002';
    END IF;
    RAISE;
  END;
  INSERT INTO public.agent_messages(conversation_id, workspace_id, role, content, sender_id, task_id, event_key, metadata)
    VALUES (v_conversation_id, p_workspace_id, 'user', v_instruction, p_actor_user_id, v_task_id,
      'user:initial', jsonb_build_object('clientRequestId', p_client_request_id)) RETURNING id INTO v_message_id;
  INSERT INTO public.agent_task_events(workspace_id, task_id, event_key, event_type)
    VALUES (p_workspace_id, v_task_id, 'task:created', 'task_created');
  UPDATE public.mission_control_preview_daily_usage u
    SET accepted_messages = u.accepted_messages + 1, updated_at = clock_timestamp()
    WHERE u.actor_user_id = p_actor_user_id AND u.usage_date = v_date
    RETURNING u.accepted_messages INTO v_used;
  -- Preserve a 10-message-shaped private receipt while old app servers drain.
  RETURN QUERY SELECT v_task_id, v_conversation_id, v_message_id, true,
    LEAST(v_used, 10), GREATEST(10 - LEAST(v_used, 10), 0), v_reset;
END;
$function$;
ALTER FUNCTION public.create_mission_control_preview_turn(uuid,uuid,text,uuid,uuid,uuid,text) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.create_mission_control_preview_turn(uuid,uuid,text,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_mission_control_preview_turn(uuid,uuid,text,uuid,uuid,uuid,text) TO service_role;

COMMIT;
