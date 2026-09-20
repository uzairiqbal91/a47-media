BEGIN;

CREATE INDEX mission_control_preview_sessions_expiry
  ON public.mission_control_preview_sessions (expires_at, id);

CREATE INDEX mission_control_preview_daily_usage_date
  ON public.mission_control_preview_daily_usage (usage_date);

CREATE FUNCTION public.cleanup_mission_control_preview(p_limit integer)
RETURNS TABLE(
  "deleted" integer,
  "skippedActive" integer,
  "anomalous" integer,
  "remainingEligible" integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_candidate_ids uuid[] := ARRAY[]::uuid[];
  v_delete_ids uuid[] := ARRAY[]::uuid[];
  v_deleted integer := 0;
  v_skipped_active integer := 0;
  v_anomalous integer := 0;
  v_remaining_eligible integer := 0;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'cleanup limit must be between 1 and 1000' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(locked.id), ARRAY[]::uuid[])
    INTO v_candidate_ids
  FROM (
    SELECT s.id
    FROM public.mission_control_preview_sessions s
    WHERE s.expires_at <= clock_timestamp()
    ORDER BY
      (
        EXISTS (
          SELECT 1
          FROM public.agent_tasks active_task
          WHERE active_task.preview_session_id = s.id
            AND (
              active_task.status IS NULL
              OR active_task.status NOT IN ('completed', 'failed', 'cancelled')
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.agent_tasks effect_task
          JOIN agent_runtime.effects effect ON effect.task_id = effect_task.id
          WHERE effect_task.preview_session_id = s.id
        )
      ),
      s.expires_at,
      s.id
    LIMIT p_limit
    FOR UPDATE OF s SKIP LOCKED
  ) locked;

  WITH classified AS (
    SELECT
      s.id,
      EXISTS (
        SELECT 1
        FROM public.agent_tasks task
        JOIN agent_runtime.effects effect ON effect.task_id = task.id
        WHERE task.preview_session_id = s.id
      ) AS has_effect,
      EXISTS (
        SELECT 1
        FROM public.agent_tasks task
        WHERE task.preview_session_id = s.id
          AND (task.status IS NULL OR task.status NOT IN ('completed', 'failed', 'cancelled'))
      ) AS has_active_task
    FROM public.mission_control_preview_sessions s
    WHERE s.id = ANY(v_candidate_ids)
  )
  SELECT
    COALESCE(array_agg(id) FILTER (WHERE NOT has_effect AND NOT has_active_task), ARRAY[]::uuid[]),
    count(*) FILTER (WHERE NOT has_effect AND has_active_task)::integer,
    count(*) FILTER (WHERE has_effect)::integer
  INTO v_delete_ids, v_skipped_active, v_anomalous
  FROM classified;

  DELETE FROM public.agent_messages message
  WHERE message.task_id IN (
      SELECT task.id
      FROM public.agent_tasks task
      WHERE task.preview_session_id = ANY(v_delete_ids)
    )
    OR message.conversation_id IN (
      SELECT conversation.id
      FROM public.agent_conversations conversation
      WHERE conversation.preview_session_id = ANY(v_delete_ids)
    );

  DELETE FROM public.agent_tasks task
  WHERE task.preview_session_id = ANY(v_delete_ids)
    AND task.execution_profile = 'mission_control_preview'
    AND task.status IN ('completed', 'failed', 'cancelled');

  DELETE FROM public.agent_conversations conversation
  WHERE conversation.preview_session_id = ANY(v_delete_ids)
    AND conversation.execution_profile = 'mission_control_preview';

  DELETE FROM public.mission_control_preview_mutations mutation
  WHERE mutation.session_id = ANY(v_delete_ids);

  DELETE FROM public.mission_control_preview_sessions session
  WHERE session.id = ANY(v_delete_ids);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  DELETE FROM public.mission_control_preview_daily_usage usage
  WHERE usage.usage_date < (clock_timestamp() AT TIME ZONE 'UTC')::date;

  SELECT LEAST(count(*), 2147483647)::integer
    INTO v_remaining_eligible
  FROM public.mission_control_preview_sessions s
  WHERE s.expires_at <= clock_timestamp()
    AND NOT EXISTS (
      SELECT 1
      FROM public.agent_tasks task
      WHERE task.preview_session_id = s.id
        AND (task.status IS NULL OR task.status NOT IN ('completed', 'failed', 'cancelled'))
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.agent_tasks task
      JOIN agent_runtime.effects effect ON effect.task_id = task.id
      WHERE task.preview_session_id = s.id
    );

  -- Report retained evidence only on the pass that drains the eligible backlog. This counts every
  -- retained session exactly once across a cleanup loop, including when deletions filled the batch.
  IF v_remaining_eligible = 0 THEN
    SELECT
      count(*) FILTER (
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.agent_tasks task
          JOIN agent_runtime.effects effect ON effect.task_id = task.id
          WHERE task.preview_session_id = s.id
        )
        AND EXISTS (
          SELECT 1
          FROM public.agent_tasks task
          WHERE task.preview_session_id = s.id
            AND (task.status IS NULL OR task.status NOT IN ('completed', 'failed', 'cancelled'))
        )
      )::integer,
      count(*) FILTER (
        WHERE EXISTS (
          SELECT 1
          FROM public.agent_tasks task
          JOIN agent_runtime.effects effect ON effect.task_id = task.id
          WHERE task.preview_session_id = s.id
        )
      )::integer
    INTO v_skipped_active, v_anomalous
    FROM public.mission_control_preview_sessions s
    WHERE s.expires_at <= clock_timestamp();
  END IF;

  RETURN QUERY SELECT v_deleted, v_skipped_active, v_anomalous, v_remaining_eligible;
END;
$function$;

ALTER FUNCTION public.cleanup_mission_control_preview(integer) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.cleanup_mission_control_preview(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_mission_control_preview(integer)
  TO service_role;

COMMIT;
