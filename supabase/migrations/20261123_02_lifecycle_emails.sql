-- ENG-2256. Three short emails to free users: a welcome (day 0), "your free usage is waiting"
-- (day 2, only to people who have made nothing) and "your free week is back" (when a week they
-- used up resets). Not a billing migration: no usage, plan or price data is written.
--
-- lifecycle_emails: one row per person per email (per week for the reset email). The cron claims
-- a row BEFORE it sends, so an email goes out at most once; a failed send releases the claim.
-- claim_lifecycle_emails(kind, limit, not_before): who is due now.
--   welcome  free, confirmed email, signed up 10 minutes to 3 days ago (and not before not_before)
--   nudge    free, signed up 2 to 4 days ago (and not before not_before), no usage charged ever
--   reset    free, a week they used up has ended (and the row has not rolled yet), within a day
-- `not_before` keeps the first run from emailing everyone who signed up before the switch-on.
-- Service role only. Undo: DROP FUNCTION public.claim_lifecycle_emails(text, integer, timestamptz);
--   DROP FUNCTION public.release_lifecycle_email(uuid, text, text); DROP TABLE public.lifecycle_emails;
BEGIN;

CREATE TABLE IF NOT EXISTS public.lifecycle_emails (
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('welcome', 'nudge', 'reset')),
  period_key text NOT NULL DEFAULT '',
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, kind, period_key)
);
COMMENT ON TABLE public.lifecycle_emails IS
  'ENG-2256: which free-user lifecycle email (welcome, nudge, reset) was claimed for whom. period_key is the reset day for reset emails. Service role only.';
ALTER TABLE public.lifecycle_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lifecycle_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.lifecycle_emails TO service_role;

CREATE OR REPLACE FUNCTION public.claim_lifecycle_emails(p_kind text, p_limit integer, p_not_before timestamptz)
RETURNS TABLE (publisher_id uuid, period_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_kind NOT IN ('welcome', 'nudge', 'reset') THEN RAISE EXCEPTION 'Unknown lifecycle email %', p_kind; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT u.id AS pid,
           CASE WHEN p_kind = 'reset' THEN to_char(a.period_start + interval '7 days', 'YYYY-MM-DD') ELSE '' END AS key
      FROM auth.users AS u
      JOIN public.usage_allowances AS a ON a.publisher_id = u.id
     WHERE u.email_confirmed_at IS NOT NULL
       AND a.plan = 'free'
       AND NOT public.has_unlimited_usage(u.id)
       AND (
         (p_kind = 'welcome'
           AND u.created_at <= now() - interval '10 minutes'
           AND u.created_at > greatest(now() - interval '3 days', p_not_before))
         OR (p_kind = 'nudge'
           AND u.created_at <= now() - interval '2 days'
           AND u.created_at > greatest(now() - interval '4 days', p_not_before)
           AND NOT EXISTS (SELECT 1 FROM public.usage_charges AS c WHERE c.publisher_id = u.id))
         OR (p_kind = 'reset'
           AND a.limit_reached_at IS NOT NULL
           AND now() >= a.period_start + interval '7 days'
           AND now() < a.period_start + interval '8 days'
           AND a.period_start + interval '7 days' > p_not_before)
       )
     ORDER BY u.created_at
     LIMIT greatest(coalesce(p_limit, 0), 0)
  )
  INSERT INTO public.lifecycle_emails AS l (publisher_id, kind, period_key)
  SELECT due.pid, p_kind, due.key FROM due
  ON CONFLICT DO NOTHING
  RETURNING l.publisher_id, l.period_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_lifecycle_email(p_publisher_id uuid, p_kind text, p_period_key text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.lifecycle_emails
   WHERE publisher_id = p_publisher_id AND kind = p_kind AND period_key = coalesce(p_period_key, '');
$$;

REVOKE ALL ON FUNCTION public.claim_lifecycle_emails(text, integer, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_lifecycle_email(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_lifecycle_emails(text, integer, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_lifecycle_email(uuid, text, text) TO service_role;

COMMIT;
