-- ENG-1022 — settle effect rows a Stop left `claimed` on a task that is already `cancelled`.
--
-- Pressing Stop mid-carousel ends the task `cancelled` (the reconciler mirrors the cancelled
-- workflow run), but the step that was running when the run died never writes its effect down: the
-- `generate_full_pipeline` row stays `claimed` with its lease running out (prod task c84b28f6,
-- 4 Oct). Nothing settles it afterwards — the reconciler only works non-terminal tasks.
--
-- The rule — an effect is settled `failed` ONLY when ALL of these hold:
--   * its task is `cancelled`. Once it is, `begin_agent_effect_operation_submission` refuses every new
--     tracked submission (it requires a `running` task with no cancel requested), so nothing tracked
--     can start after this point;
--   * the effect is `claimed` and its lease expired more than 15 minutes ago — past every step
--     ceiling, the same margin `reap-stranded-tasks` gives every other stranded row. Some pipeline
--     steps (prepare, run-compliance, render-carousel) call providers WITHOUT a tracked submission,
--     so "lease expired" alone could race a step still finishing; the margin is what rules that out;
--   * the effect-level `submission_started_at` is NULL (defensive: nothing writes it today);
--   * no credits were deducted (no refund question can arise);
--   * no operation is `submitted`, `indeterminate` or `cancel_requested`, and none is `claimed`
--     with a tracked submission begun — nothing tracked is in flight with an unknown outcome.
-- Operations that already `succeeded` (storyboard, angles) are known results and do not block: the
-- effect as a whole did not finish, which is what `failed` records. Everything else is left exactly
-- as it is: unknown effects are observed or escalated, never treated as failed.
--
-- Money: nothing. Only `state`, the claim/lease columns, `completed_at`, `safe_error` (kept when the
-- effect already had one) and `updated_at` change. Idempotent: a second call matches nothing.

BEGIN;

CREATE OR REPLACE FUNCTION public.settle_stale_claimed_effects_of_cancelled_tasks(p_limit integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'agent_runtime'
AS $function$
DECLARE
  v_settled integer;
BEGIN
  WITH stuck AS (
    SELECT e.id
      FROM agent_runtime.effects e
      JOIN public.agent_tasks t ON t.id = e.task_id
     WHERE t.status = 'cancelled'
       AND e.state = 'claimed'
       AND e.lease_expires_at < now() - interval '15 minutes'
       AND e.submission_started_at IS NULL
       AND e.deducted_credits = 0
       AND NOT EXISTS (
             SELECT 1
               FROM agent_runtime.effect_operations o
              WHERE o.effect_id = e.id
                AND (
                  o.state IN ('submitted', 'indeterminate', 'cancel_requested')
                  OR (o.state = 'claimed' AND o.submission_started_at IS NOT NULL)
                )
           )
     ORDER BY e.lease_expires_at
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
     FOR UPDATE OF e SKIP LOCKED
  )
  UPDATE agent_runtime.effects e
     SET state = 'failed',
         safe_error = COALESCE(
           e.safe_error,
           jsonb_build_object(
             'code', 'STOPPED_BEFORE_FINISH',
             'message', 'The request was stopped before this step finished.'
           )
         ),
         claim_token = NULL,
         lease_expires_at = NULL,
         completed_at = now(),
         updated_at = now()
    FROM stuck
   WHERE e.id = stuck.id
     AND e.state = 'claimed';

  GET DIAGNOSTICS v_settled = ROW_COUNT;
  RETURN v_settled;
END;
$function$;

ALTER FUNCTION public.settle_stale_claimed_effects_of_cancelled_tasks(integer) OWNER TO postgres;
-- Default privileges grant EXECUTE to anon and authenticated at CREATE time; revoke all three by name.
REVOKE ALL ON FUNCTION public.settle_stale_claimed_effects_of_cancelled_tasks(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_stale_claimed_effects_of_cancelled_tasks(integer)
  TO service_role;

COMMENT ON FUNCTION public.settle_stale_claimed_effects_of_cancelled_tasks(integer) IS
  'ENG-1022: settles failed the claimed effects of cancelled tasks whose lease expired 15+ minutes ago, with zero credits and no tracked submission in flight; called by reap-stranded-tasks; service-role only.';

COMMIT;

-- ─── Dry run (run BEFORE, on both databases; read-only) ───
--
--   SELECT e.task_id, e.tool_name, e.lease_expires_at
--     FROM agent_runtime.effects e JOIN public.agent_tasks t ON t.id = e.task_id
--    WHERE t.status = 'cancelled' AND e.state = 'claimed' AND e.lease_expires_at < now() - interval '15 minutes'
--      AND e.submission_started_at IS NULL AND e.deducted_credits = 0
--      AND NOT EXISTS (SELECT 1 FROM agent_runtime.effect_operations o WHERE o.effect_id = e.id
--            AND (o.state IN ('submitted','indeterminate','cancel_requested')
--                 OR (o.state = 'claimed' AND o.submission_started_at IS NOT NULL)));
--
-- ─── Verify (run AFTER, on both databases) ───
--
--   SELECT has_function_privilege('anon', 'public.settle_stale_claimed_effects_of_cancelled_tasks(integer)', 'EXECUTE')
--        , has_function_privilege('authenticated', 'public.settle_stale_claimed_effects_of_cancelled_tasks(integer)', 'EXECUTE')
--        , has_function_privilege('service_role', 'public.settle_stale_claimed_effects_of_cancelled_tasks(integer)', 'EXECUTE');
--   -- expect: false, false, true
