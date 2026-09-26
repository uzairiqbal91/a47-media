-- ENG-835: Studio paid-submit safety.
--
-- 1. studio_spent_since: the running Higgsfield balance sums charged estimates in SQL. The JS sum it
--    replaces was clipped at PostgREST's 1000-row page, and counted jobs by created_at, so a job
--    queued before the admin's confirmation but sent after it was never subtracted. A job counts
--    from when it was sent (submitted_at), or from when it was queued while it still waits. The
--    status set includes 'unconfirmed': a paid submit Higgsfield never acknowledged may have run.
--
--    A `failed` job still carrying a price is one Higgsfield completed (and charged) but sent no
--    file for; every other failure is written at $0. An expression index keeps the sum on recent
--    rows as the table grows (the overview polls it).
--
-- 2. studio_try_drain_lease / studio_release_drain_lease: one queue drain at a time. The cron, the
--    Generate route, the webhook and cancel all drain; each counted free slots and per-person slots
--    from its own snapshot, so two at once could exceed both. Times come from the database clock.
--    The holder renews by calling try again with its own token. A missing settings row is
--    recreated with its defaults, so the lease can never be refused forever.
--
-- 3. studio_settings.submit_paused_until: after a paid submit Higgsfield did not answer, every
--    drain holds the line for a few minutes, so a hung Higgsfield does not take one job per drain.
--    studio_generations.adopted_at: when a callback proved an unconfirmed job ran. Reconcile times
--    the 45-minute give-up from it; submitted_at stays the charge time the balance counts from.
--
-- Every function is SECURITY INVOKER and executable by service_role only: default privileges on
-- this project grant EXECUTE to anon/authenticated, so REVOKE FROM PUBLIC alone is not enough.

BEGIN;

ALTER TABLE public.studio_settings
  ADD COLUMN IF NOT EXISTS drain_lease_token uuid,
  ADD COLUMN IF NOT EXISTS drain_lease_until timestamptz,
  ADD COLUMN IF NOT EXISTS submit_paused_until timestamptz;

ALTER TABLE public.studio_generations
  ADD COLUMN IF NOT EXISTS adopted_at timestamptz;

CREATE INDEX IF NOT EXISTS studio_generations_charged_at_idx
  ON public.studio_generations ((coalesce(submitted_at, created_at)));

CREATE OR REPLACE FUNCTION public.studio_spent_since(p_since timestamptz)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT coalesce(sum(g.cost_estimate_usd), 0)
  FROM public.studio_generations g
  WHERE (g.status IN ('waiting', 'rendering', 'saving', 'ready', 'unconfirmed')
         OR (g.status = 'failed' AND g.cost_estimate_usd > 0))
    AND coalesce(g.submitted_at, g.created_at) >= p_since
$$;

CREATE OR REPLACE FUNCTION public.studio_try_drain_lease(p_token uuid, p_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.studio_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  UPDATE public.studio_settings
     SET drain_lease_token = p_token,
         drain_lease_until = now() + make_interval(secs => p_seconds)
   WHERE id = 1
     AND (drain_lease_until IS NULL OR drain_lease_until < now() OR drain_lease_token = p_token);
  RETURN FOUND;
END
$$;

CREATE OR REPLACE FUNCTION public.studio_release_drain_lease(p_token uuid)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.studio_settings
     SET drain_lease_token = NULL,
         drain_lease_until = NULL
   WHERE id = 1
     AND drain_lease_token = p_token
$$;

REVOKE ALL ON FUNCTION public.studio_spent_since(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.studio_try_drain_lease(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.studio_release_drain_lease(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_spent_since(timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.studio_try_drain_lease(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.studio_release_drain_lease(uuid) TO service_role;

COMMIT;
