-- ENG-2275 — a free week counts as used up once less than the smallest free video is left.
--
-- `usage_allowances.limit_reached_at` ("at the wall") was set only at exactly 100%
-- (used_cents >= weekly_limit_cents). Charges rarely land on the limit, so free users stopped at
-- ~90% with 30¢ left and nothing they could make (the smallest free video, MiniMax H3 480p 3 s,
-- is 37¢), and the 48-hour Editor offer (ENG-2255), the "week used up" email (ENG-1142 b) and the
-- reset email (ENG-2256) never fired. Found in the production test on 23 Nov 2026.
--
-- Free only; paid plans keep exactly 100%. Billing migration: Andre's written OK for production,
-- 23 Nov 2026 ("Fix it everywhere").

-- 1. The threshold. Mirrors FREE_WALL_CENTS in src/lib/usage/prices.ts (a test keeps them equal).
CREATE OR REPLACE FUNCTION public.usage_free_wall_cents()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$ SELECT 37 $$;

-- 2. "This week is used up": 100% on any plan, or on Free less than the smallest video left.
CREATE OR REPLACE FUNCTION public.usage_week_used_up(p_plan text, p_used_cents integer, p_limit_cents integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  -- Used is clamped at 0, as freeWeekAtWall does in the app.
  SELECT COALESCE(p_limit_cents, 0) > 0
     AND (greatest(COALESCE(p_used_cents, 0), 0) >= p_limit_cents
          OR (p_plan = 'free' AND p_limit_cents - greatest(COALESCE(p_used_cents, 0), 0) < public.usage_free_wall_cents()))
$$;

-- Both stay executable by every role: pure arithmetic on their arguments, no data, and the
-- trigger below calls them as whichever role updates usage_allowances.

-- 3. The trigger that keeps limit_reached_at: same as 20261008_02, with the new rule. It also runs
--    when the plan changes, so a free user at 90% who upgrades leaves the wall at once.
CREATE OR REPLACE FUNCTION public.usage_allowances_track_limit_reached()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF public.usage_week_used_up(NEW.plan, NEW.used_cents, NEW.weekly_limit_cents) THEN
    -- Keep the first moment of THIS window's crossing; a new window or a fresh crossing restarts it.
    IF TG_OP = 'INSERT'
       OR OLD.limit_reached_at IS NULL
       OR OLD.period_start IS DISTINCT FROM NEW.period_start THEN
      NEW.limit_reached_at := now();
    END IF;
  ELSE
    NEW.limit_reached_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS usage_allowances_track_limit_reached ON public.usage_allowances;
CREATE TRIGGER usage_allowances_track_limit_reached
  BEFORE INSERT OR UPDATE OF used_cents, weekly_limit_cents, period_start, plan ON public.usage_allowances
  FOR EACH ROW EXECUTE FUNCTION public.usage_allowances_track_limit_reached();

REVOKE ALL ON FUNCTION public.usage_allowances_track_limit_reached() FROM PUBLIC, anon, authenticated;

-- 4. The "week used up" email claim: same as 20261014_02, with the new rule in both checks.
CREATE OR REPLACE FUNCTION public.claim_usage_limit_emails(p_publisher_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_min_age interval DEFAULT '00:10:00'::interval)
 RETURNS TABLE(publisher_id uuid, period_start timestamp with time zone, resets_at timestamp with time zone, extra_cents integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT a.publisher_id
      FROM public.usage_allowances AS a
     WHERE (p_publisher_id IS NULL OR a.publisher_id = p_publisher_id)
       AND public.usage_week_used_up(a.plan, a.used_cents, a.weekly_limit_cents)
       AND a.limit_reached_at IS NOT NULL
       AND a.limit_reached_at <= now() - greatest(COALESCE(p_min_age, interval '10 minutes'), interval '0')
       AND now() < a.period_start + interval '7 days'
       AND a.limit_email_sent_for_period IS DISTINCT FROM a.period_start
       AND NOT public.has_unlimited_usage(a.publisher_id)
     ORDER BY a.limit_reached_at
     LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.usage_allowances AS a
       SET limit_email_sent_for_period = a.period_start
      FROM due
     WHERE a.publisher_id = due.publisher_id
       -- Re-checked under the row lock: still used up.
       AND public.usage_week_used_up(a.plan, a.used_cents, a.weekly_limit_cents)
    RETURNING a.publisher_id, a.period_start
  )
  SELECT c.publisher_id,
         c.period_start,
         c.period_start + interval '7 days',
         greatest(0, COALESCE(cr.balance, 0))
    FROM claimed AS c
    LEFT JOIN public.credits AS cr ON cr.publisher_id = c.publisher_id;
END;
$function$;

-- 5. Free users stuck right now: mark them at the wall. Touching used_cents fires the trigger,
--    which stamps limit_reached_at = now(). Weeks that ended in the last day are included so
--    those people still get the reset email (its window is days 7–8); the limit email only
--    goes out inside the week.
UPDATE public.usage_allowances
   SET used_cents = used_cents
 WHERE plan = 'free'
   AND limit_reached_at IS NULL
   AND now() < period_start + interval '8 days'
   AND public.usage_week_used_up(plan, used_cents, weekly_limit_cents);
