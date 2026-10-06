-- ENG-1072 — refresh today's card hours after the morning card, without touching settings.
--
-- Andre, 6 Oct 2026: "sometimes i want to refresh the cards say 8 hours or 10 hours after the last
-- card is updated without waiting for the next day." A refresh reads only what the watched accounts
-- posted since the last card, offers new stories that wait for a person's Approve, and replaces the
-- stories nobody has decided on yet.
--
-- 1. `daily_plans.refreshing_since` — the refresh's lock and the card's "Refreshing…" note. Taken
--    with a conditional UPDATE; a lock older than six minutes is stale (the run's ceiling is 300 s,
--    and a function killed at its limit never reaches the code that clears it).
-- 2. `editorial_routine_runs.kind` gains 'refresh', so a refresh's cost and failure are recorded the
--    way a morning's are.
-- 3. `supersede_for_refresh` — replaces, in ONE statement, every story a refresh may replace. The
--    predicate is the product rule (Andre, 6 Oct): never a story that is posted, made or being made
--    (a content output or an agent task exists), never one a PERSON decided on (`decided_by`, or a backup they swapped in), never
--    one held for any reason but "nobody has approved it yet". Written as one UPDATE so the
--    execution sweep's queued→making claim and this either commit first or find the row changed —
--    there is no read-then-write window. The superseded row keeps its kind (a pick stays a pick in
--    the record) and is marked in `material.replaced_by_refresh_at`.
--
-- Service role only.

BEGIN;

ALTER TABLE public.daily_plans
  ADD COLUMN IF NOT EXISTS refreshing_since timestamptz;

COMMENT ON COLUMN public.daily_plans.refreshing_since IS
  'ENG-1072 — set while a refresh of this card runs (its lock); stale after six minutes.';

ALTER TABLE public.editorial_routine_runs
  DROP CONSTRAINT IF EXISTS editorial_routine_runs_kind_check;
ALTER TABLE public.editorial_routine_runs
  ADD CONSTRAINT editorial_routine_runs_kind_check
  CHECK (kind IN ('morning', 'execution', 'deadline_sweep', 'publish', 'weekly_review', 'refresh'));

CREATE OR REPLACE FUNCTION public.supersede_for_refresh(
  p_plan_id uuid,
  p_keep_ids uuid[],
  p_at timestamptz
)
RETURNS SETOF uuid
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.daily_plan_items
     SET execution_status = 'cancelled',
         decision = CASE WHEN kind = 'pick' THEN 'drop' ELSE decision END,
         held_reason = NULL,
         material = COALESCE(material, '{}'::jsonb) || jsonb_build_object('replaced_by_refresh_at', p_at)
   WHERE plan_id = p_plan_id
     AND kind IN ('pick', 'backup')
     AND execution_status IN ('pending', 'queued', 'held')
     AND content_output_id IS NULL
     AND agent_task_id IS NULL
     AND decided_by IS NULL
     -- A backup a person swapped in carries the decision on the pick it replaced, not on itself.
     AND swapped_from_item_id IS NULL
     AND (
       held_reason IS NULL
       OR held_reason IN ('no_approval', 'silence_cap', 'risk_flagged_on_silence', 'outlet_trust_pending', 'refresh_awaiting_approval')
     )
     AND NOT (id = ANY (COALESCE(p_keep_ids, '{}'::uuid[])))
  RETURNING id;
$$;

REVOKE ALL ON FUNCTION public.supersede_for_refresh(uuid, uuid[], timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.supersede_for_refresh(uuid, uuid[], timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.supersede_for_refresh(uuid, uuid[], timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.supersede_for_refresh(uuid, uuid[], timestamptz) TO service_role;

COMMIT;
