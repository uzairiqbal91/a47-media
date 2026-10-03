-- ENG-1019 — Stop on a chat request that had already finished a step froze the conversation.
--
-- `settle_agent_task_cancellation` sent a cancelling task to `needs_reconciliation` when any of its
-- effects was `indeterminate` OR `succeeded`. Almost every turn has a succeeded effect (a research
-- step, `read_image_url`), so pressing Stop raised an ops alert and blocked new messages in that
-- conversation instead of ending `cancelled`. Nothing recorded why `succeeded` was on that list.
--
-- Decision (Andre, 3 Oct): a `succeeded` effect is known and finished, so it counts as resolved on
-- Stop. The task settles `cancelled`, anything it already made is kept, the conversation stays
-- usable. `indeterminate` still escalates to `needs_reconciliation`, and `pending` / `claimed` /
-- `submitted` / `cancel_requested` still keep the task `cancelling` until they settle — exactly as
-- before. This matches the ledger rule: unknown or indeterminate effects are observed or escalated.
--
-- Money: this function never refunds. It only SUMS `refunded_credits` already written by the
-- generation-specific refund paths, so a succeeded paid effect keeps its charge (it delivered).
--
-- The ONLY change from the live definition (md5 3a471bc302077a0644f7c3088460e1ac, identical on
-- staging and production, read with pg_get_functiondef on 3 Oct) is `'succeeded'` removed from the
-- unresolved-effects list. Signature, SECURITY DEFINER, search_path, lock order, return shapes and
-- the comment are unchanged.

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
     AND e.state IN ('indeterminate');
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

-- Grants as they are live on production: owner postgres, EXECUTE for service_role only. Restated,
-- not trusted: this repo's default privileges grant new functions to anon/authenticated
-- (supabase-secdef-default-privileges), and staging had drifted to PUBLIC/anon/authenticated EXECUTE
-- on this function — this footer brings staging back in line with production.
ALTER FUNCTION public.settle_agent_task_cancellation(uuid) OWNER TO postgres;
REVOKE EXECUTE ON FUNCTION public.settle_agent_task_cancellation(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_agent_task_cancellation(uuid)
  TO service_role;

COMMENT ON FUNCTION public.settle_agent_task_cancellation(uuid) IS
  'Atomically settles a cancelling workflow-agent task against the private effect ledger; service-role only.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT position('''succeeded''' in pg_get_functiondef(
--            'public.settle_agent_task_cancellation(uuid)'::regprocedure)) = 0 AS succeeded_resolved,
--          position('''indeterminate''' in pg_get_functiondef(
--            'public.settle_agent_task_cancellation(uuid)'::regprocedure)) > 0 AS indeterminate_escalates;
--   -- expected: t | t
--   SELECT proacl::text, proowner::regrole, prosecdef, proconfig::text
--     FROM pg_proc WHERE oid = 'public.settle_agent_task_cancellation(uuid)'::regprocedure;
--   -- expected: {postgres=X/postgres,service_role=X/postgres} | postgres | t
--   --           | {"search_path=pg_catalog, public, agent_runtime"}
--   SELECT has_function_privilege('anon', 'public.settle_agent_task_cancellation(uuid)', 'EXECUTE')
--       OR has_function_privilege('authenticated', 'public.settle_agent_task_cancellation(uuid)', 'EXECUTE');
--   -- expected: f
