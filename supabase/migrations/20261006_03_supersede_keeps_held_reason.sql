-- ENG-1075 — a story a refresh replaces remembers why it was held.
--
-- Found verifying the 6 Oct release on production (andre-trungphan (test)). The routine was set to
-- "don't post it", so the deadline held every pick (`no_approval`) and the card's header said
-- "Held — nobody approved by 11:00". A refresh then replaced those held picks, and
-- `supersede_for_refresh` cleared `held_reason`. With no `no_approval` row left, the header fell
-- through to "Approved automatically at 12:56 — nobody confirmed it by the deadline", which is
-- false: nothing was approved. The replaced row now keeps `material.replaced_held_reason`, so the
-- card can still tell what the deadline did.
--
-- Same predicate as 20261006_02; only the `material` written changes. Service role only.

BEGIN;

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
         material = COALESCE(material, '{}'::jsonb)
           || jsonb_build_object('replaced_by_refresh_at', p_at)
           || CASE WHEN held_reason IS NOT NULL THEN jsonb_build_object('replaced_held_reason', held_reason) ELSE '{}'::jsonb END,
         held_reason = NULL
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
