-- ENG-1142 (b). "You've used all of this week's usage" email — at most ONE per person per weekly window,
-- and only for a week that has STAYED used up.
--
-- Additive only. The charge itself stays in usage_take (20261007_02); this migration records when
-- the week became used up, and which window an email was sent for, and gives the cron sweep one
-- atomic way to claim the send.
--
-- Why "stayed used up": several charges are temporary. Exact-cost items (GPT images, video Enhance,
-- prompt chat) hold a ceiling and settle down minutes later; a failed job is refunded. A hold that
-- briefly touches the limit must not burn the week's only email with a false "out of usage" notice.
-- So:
--   * limit_reached_at is set (by a trigger) when used_cents reaches weekly_limit_cents, kept while
--     it stays there, and cleared the moment usage drops back under the limit (a give-back) or the
--     window rolls (used_cents back to 0).
--   * claim_usage_limit_emails only claims rows used up for at least p_min_age (default 10 minutes),
--     re-checks used_cents >= weekly_limit_cents in the same statement, and stamps
--     limit_email_sent_for_period = period_start there too — so it can never claim twice.
--   * Only the cron sweep (/api/cron/usage-limit-emails) sends.
-- A give-back that drops usage under the limit and a second crossing in the same window send nothing
-- more: the stamp still matches period_start. The next window has a new period_start.

BEGIN;

ALTER TABLE public.usage_allowances
  ADD COLUMN IF NOT EXISTS limit_reached_at timestamptz,
  ADD COLUMN IF NOT EXISTS limit_email_sent_for_period timestamptz;

COMMENT ON COLUMN public.usage_allowances.limit_reached_at IS
  'ENG-1142 (b): when this window''s used_cents reached weekly_limit_cents; NULL while under the limit. Maintained by usage_allowances_track_limit_reached.';
COMMENT ON COLUMN public.usage_allowances.limit_email_sent_for_period IS
  'ENG-1142 (b): period_start of the weekly window whose "week used up" email was claimed. Written only by claim_usage_limit_emails / release_usage_limit_email.';

CREATE OR REPLACE FUNCTION public.usage_allowances_track_limit_reached()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.weekly_limit_cents > 0 AND NEW.used_cents >= NEW.weekly_limit_cents THEN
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
  BEFORE INSERT OR UPDATE OF used_cents, weekly_limit_cents, period_start ON public.usage_allowances
  FOR EACH ROW EXECUTE FUNCTION public.usage_allowances_track_limit_reached();

REVOKE ALL ON FUNCTION public.usage_allowances_track_limit_reached() FROM PUBLIC, anon, authenticated;

-- Claim due emails: up to p_limit rows used up for at least p_min_age. p_publisher_id narrows the
-- sweep to one person (tests, ops). Returns the claimed rows; the caller sends, and calls
-- release_usage_limit_email if the send itself fails. A crash between this claim and the send loses
-- that week's email — accepted (the banner still shows in the app).
DROP FUNCTION IF EXISTS public.claim_usage_limit_emails(uuid, integer);
CREATE OR REPLACE FUNCTION public.claim_usage_limit_emails(
  p_publisher_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_min_age interval DEFAULT interval '10 minutes'
)
RETURNS TABLE (
  publisher_id uuid,
  period_start timestamptz,
  resets_at timestamptz,
  extra_cents integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT a.publisher_id
      FROM public.usage_allowances AS a
     WHERE (p_publisher_id IS NULL OR a.publisher_id = p_publisher_id)
       AND a.weekly_limit_cents > 0
       AND a.used_cents >= a.weekly_limit_cents
       AND a.limit_reached_at IS NOT NULL
       AND a.limit_reached_at <= now() - greatest(COALESCE(p_min_age, interval '10 minutes'), interval '0')
       AND now() < a.period_start + interval '7 days'
       AND a.limit_email_sent_for_period IS DISTINCT FROM a.period_start
       AND NOT public.is_staff(a.publisher_id)
     ORDER BY a.limit_reached_at
     LIMIT greatest(1, least(COALESCE(p_limit, 50), 500))
     FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.usage_allowances AS a
       SET limit_email_sent_for_period = a.period_start
      FROM due
     WHERE a.publisher_id = due.publisher_id
       -- Re-checked under the row lock: still used up.
       AND a.used_cents >= a.weekly_limit_cents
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

-- Undo a claim whose send failed, so the next sweep retries. Only clears the stamp it set.
CREATE OR REPLACE FUNCTION public.release_usage_limit_email(p_publisher_id uuid, p_period_start timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.usage_allowances AS a
     SET limit_email_sent_for_period = NULL
   WHERE a.publisher_id = p_publisher_id
     AND a.limit_email_sent_for_period = p_period_start;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_usage_limit_emails(uuid, integer, interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_usage_limit_emails(uuid, integer, interval) TO service_role;
REVOKE ALL ON FUNCTION public.release_usage_limit_email(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_usage_limit_email(uuid, timestamptz) TO service_role;

COMMIT;
