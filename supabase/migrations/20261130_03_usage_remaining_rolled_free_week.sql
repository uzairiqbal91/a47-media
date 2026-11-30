-- ENG-2496. PRODUCTION BILLING MIGRATION: Andre's explicit written OK is required before applying
-- this to production, even once staging has passed (AGENTS.md).
--
-- usage_remaining() is the read-only "usage left" peek (balances echoed after Music / Sound Scenes
-- jobs, balance_after in the ledger). When a week has ended but nothing has rolled the row yet, it
-- returned the ENDED week's weekly_limit_cents. Since ENG-2254 (20261122_03) a free account's first
-- week is 300 and every later week is 100, so right after the first week it said 300 (+ extra) when
-- the next charge rolls the week to 100.
--
-- Now an ended week reports what usage_lock_and_roll will roll it to: the normal free limit on
-- 'free', the stored limit on every other plan. Nothing is written and no lock is taken, as before.
-- No charge or refund path changes: usage_take still decides every charge under the row lock.
-- Known gap, deliberately kept: the peek does not re-run the free-plan gate. If a 'free' account
-- stopped passing is_free_plan_eligible, the next charge drops it to 'none' first, so the peek can
-- still show the free week for an account that cannot spend it. The running-week peek had the same
-- gap before; usage_take still refuses the charge, so no usage is given away.
-- TS mirrors: weeklyLeftCents / usageSnapshotFromRead (usage-left.ts) and rolledUsage (usage-snapshot.ts).
-- Same signature, so CREATE OR REPLACE; grants stay service role only.
-- Undo: re-run usage_remaining from 20261007_02_usage_allowances.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.usage_remaining(p_publisher_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_balance integer;
  v_allowance public.usage_allowances%ROWTYPE;
  v_weekly_left integer := 0;
BEGIN
  SELECT c.balance INTO v_balance FROM public.credits AS c WHERE c.publisher_id = p_publisher_id;
  SELECT * INTO v_allowance FROM public.usage_allowances AS a WHERE a.publisher_id = p_publisher_id;
  IF FOUND THEN
    IF now() >= v_allowance.period_start + interval '604800 seconds' THEN
      -- ENG-2496: the limit the week rolls to (usage_lock_and_roll), not the ended week's.
      v_weekly_left := greatest(0, CASE WHEN v_allowance.plan = 'free'
        THEN public.usage_plan_limit_cents('free')
        ELSE v_allowance.weekly_limit_cents END);
    ELSE
      v_weekly_left := greatest(0, v_allowance.weekly_limit_cents - v_allowance.used_cents);
    END IF;
  END IF;
  RETURN v_weekly_left + greatest(0, COALESCE(v_balance, 0));
END;
$function$;

REVOKE ALL ON FUNCTION public.usage_remaining(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.usage_remaining(uuid) TO service_role;

COMMIT;
