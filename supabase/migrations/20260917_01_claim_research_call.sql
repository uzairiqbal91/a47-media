-- ENG-573 — the research budget's counter, in ONE locked step.
--
-- `research_topic` is capped at five calls per operator per minute (U12/R24). The cap lived in a
-- per-process Map, and the first production turn after it reached the durable handler (2026-09-17
-- 08:00 MYT) fanned six calls across instances inside 2.3 s: none saw the others, all six ran.
-- A first database version counted in two requests (insert the claim, then read the window) and
-- had two holes the review confirmed: a failure between the writes left a phantom slot, and two
-- claims committing at the same instant could both be admitted. This function closes both: one
-- advisory lock per operator, one count, one row, one decision.
--
-- The record is `agent_task_events` (browser-readable through RLS — counts and ids only, never
-- the topic). One row per attempt, keyed on the tool call id so a durable replay of the same call
-- finds its own row and is not counted twice; the decision is the row's `event_type`:
--   research_call_claimed — allowed, occupies a slot for the window
--   research_call_refused — over budget, occupies nothing (a retrying model cannot lock itself out)
-- A refused call replayed after the window has drained takes the slot that is now free: its row
-- flips to `research_call_claimed`, so the answer follows the budget, not the first attempt.
--
-- Whether a turn is attended is decided by the caller (the handler claims only for chat turns —
-- an automation runs under the workspace owner's id and is bounded by its scheduler), so every
-- row here is an attended call and the count needs no trigger filter. The budget's number and
-- window are REQUIRED arguments owned by `research-rate-limit.ts`; this function puts no ceiling
-- on them, so a product change there cannot be refused here. Callable by the service role only.

BEGIN;

-- The first cut of this function carried DEFAULTs for the budget; Postgres refuses to drop
-- defaults through CREATE OR REPLACE, and nothing deployed calls the function yet.
DROP FUNCTION IF EXISTS public.claim_research_call(uuid, text, uuid, integer, integer);

CREATE OR REPLACE FUNCTION public.claim_research_call(
  p_task_id uuid,
  p_tool_call_id text,
  p_effect_id uuid,
  p_max_calls integer,
  p_window_seconds integer
)
RETURNS TABLE(allowed boolean, prior_calls integer, retry_after_sec integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_actor uuid;
  v_workspace uuid;
  v_key text;
  v_existing_id uuid;
  v_existing_type text;
  v_cutoff timestamptz;
  v_prior integer;
  v_frees_at timestamptz;
BEGIN
  -- NULL is checked by name: `NULL < 1` is NULL, not TRUE, and an IF that does not fire would
  -- silently lift the cap instead of refusing the call.
  IF p_tool_call_id IS NULL OR length(btrim(p_tool_call_id)) = 0 OR length(p_tool_call_id) > 500
     OR p_max_calls IS NULL OR p_max_calls < 1
     OR p_window_seconds IS NULL OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'invalid research-call claim' USING ERRCODE = '22023';
  END IF;

  -- Only the two columns this needs: the task's `input` grows with the turn and is not read here.
  SELECT triggered_by, workspace_id INTO v_actor, v_workspace FROM public.agent_tasks WHERE id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task not found' USING ERRCODE = 'P0002'; END IF;

  -- The event key is bounded like `appendTaskEvent` bounds it (200 chars); a long provider id is
  -- kept whole in `tool_call_id` and hashed into the key so the replay lookup still matches.
  v_key := 'research_call:' || CASE WHEN length(p_tool_call_id) <= 180
                                    THEN p_tool_call_id ELSE md5(p_tool_call_id) END;

  -- One operator at a time. Serialises the count-then-record below across every instance, which
  -- is the whole point; the lock is released with the transaction. Same key shape as the other
  -- per-id locks in this schema (`hashtextextended('<namespace>:' || id, 0)`).
  PERFORM pg_advisory_xact_lock(hashtextextended('research_call:' || v_actor::text, 0));

  -- A durable replay of the same tool call. An allowed one is allowed again, no second row.
  SELECT id, event_type INTO v_existing_id, v_existing_type
    FROM public.agent_task_events
   WHERE task_id = p_task_id AND event_key = v_key;
  IF v_existing_type = 'research_call_claimed' THEN
    RETURN QUERY SELECT true, 0, 0;
    RETURN;
  END IF;

  -- The operator's calls in the window. The JOIN is the operator scope (events carry no operator).
  v_cutoff := now() - make_interval(secs => p_window_seconds);
  SELECT count(*)::integer INTO v_prior
    FROM public.agent_task_events e
    JOIN public.agent_tasks t ON t.id = e.task_id
   WHERE e.event_type = 'research_call_claimed'
     AND e.created_at > v_cutoff
     AND t.triggered_by = v_actor;

  IF v_prior < p_max_calls THEN
    IF v_existing_id IS NOT NULL THEN
      -- A refused call replayed once the window drained: the slot is free now, so take it.
      UPDATE public.agent_task_events
         SET event_type = 'research_call_claimed', created_at = now()
       WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.agent_task_events (workspace_id, task_id, event_key, event_type, tool_call_id, effect_id)
      VALUES (v_workspace, p_task_id, v_key, 'research_call_claimed', p_tool_call_id, p_effect_id);
    END IF;
    RETURN QUERY SELECT true, v_prior, 0;
    RETURN;
  END IF;

  -- Over budget. The honest wait is until enough counted calls age out that one slot frees: the
  -- (v_prior - p_max_calls + 1)-th oldest row leaving the window, which is the oldest row only
  -- while the count sits exactly at the cap (a lowered cap can leave it above for one window).
  SELECT e.created_at + make_interval(secs => p_window_seconds) INTO v_frees_at
    FROM public.agent_task_events e
    JOIN public.agent_tasks t ON t.id = e.task_id
   WHERE e.event_type = 'research_call_claimed'
     AND e.created_at > v_cutoff
     AND t.triggered_by = v_actor
   ORDER BY e.created_at
  OFFSET greatest(0, v_prior - p_max_calls) LIMIT 1;
  IF v_existing_id IS NULL THEN
    INSERT INTO public.agent_task_events (workspace_id, task_id, event_key, event_type, tool_call_id, effect_id)
    VALUES (v_workspace, p_task_id, v_key, 'research_call_refused', p_tool_call_id, p_effect_id);
  END IF;
  RETURN QUERY SELECT false, v_prior,
    greatest(1, ceil(extract(epoch FROM (v_frees_at - now())))::integer);
END;
$function$;

COMMENT ON FUNCTION public.claim_research_call(uuid, text, uuid, integer, integer) IS
  'ENG-573 — count-then-record one research_topic call for the task''s operator under a per-operator lock; one agent_task_events row per attempt, decision in event_type.';

REVOKE ALL ON FUNCTION public.claim_research_call(uuid, text, uuid, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_research_call(uuid, text, uuid, integer, integer) TO service_role;

-- The window count touches only these rows; the partial index keeps it off the full event log.
-- (Refused rows ride along in the predicate although only the unique key ever finds them: a
-- narrower predicate would mean dropping the live index under an exclusive lock for no
-- measurable gain — 0.13 ms today.)
CREATE INDEX IF NOT EXISTS agent_task_events_research_call_created_idx
  ON public.agent_task_events (created_at)
  WHERE event_type IN ('research_call_claimed', 'research_call_refused');

COMMIT;

-- Verify (run on BOTH databases):
--   select proname, prosecdef, pg_get_function_arguments(oid) from pg_proc where proname = 'claim_research_call';
--     → one row, prosecdef = true, five arguments with no DEFAULTs
--   select has_function_privilege('service_role', 'public.claim_research_call(uuid, text, uuid, integer, integer)', 'EXECUTE'),
--          has_function_privilege('authenticated', 'public.claim_research_call(uuid, text, uuid, integer, integer)', 'EXECUTE');
--     → true, false
--   select indexname from pg_indexes where indexname = 'agent_task_events_research_call_created_idx';
--     → one row
--   select count(*) from agent_task_events where event_type like 'research_call_%';
--     → 0 on a fresh apply (rows appear only once the handler claims)
