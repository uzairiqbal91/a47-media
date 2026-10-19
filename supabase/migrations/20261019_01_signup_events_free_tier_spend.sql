-- ENG-1422 — observe only: log where each new account signed up from, and measure what free usage
-- costs us per day. Nothing here blocks, limits or changes what any user can do.
--
--   signup_events               — one row per new account: IP, user agent, country, sign-in method.
--                                 Written on the account's first dashboard visit (signup itself runs
--                                 in the browser, and an email confirmation never reaches our server).
--                                 Service role only. Kept 90 days: `prune_signup_events()` deletes
--                                 older rows, called by the hourly `/api/cron/free-usage-watch`.
--   free_tier_vendor_spend()    — the vendor cost of non-staff users without a paid plan
--                                 (`usage_allowances.plan` 'none', 'free' or no row) over a window.
--                                 OpenRouter is read from `ai_call_usage` only, like
--                                 `staff_vendor_cost_report`, so a call in both tables counts once.
--
-- Additive only. Does not touch billing tables, only reads `usage_allowances.plan`.

BEGIN;

CREATE TABLE IF NOT EXISTS public.signup_events (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  ip inet,
  user_agent text CHECK (user_agent IS NULL OR char_length(user_agent) <= 512),
  country text CHECK (country IS NULL OR char_length(country) <= 8),
  method text CHECK (method IS NULL OR char_length(method) <= 32)
);

COMMENT ON TABLE public.signup_events IS
  'ENG-1422: where each account signed up from (first dashboard visit). Personal data: service role only, deleted after 90 days by prune_signup_events(). Observe only — nothing reads it to block anyone.';

CREATE INDEX IF NOT EXISTS signup_events_created_idx ON public.signup_events (created_at);
CREATE INDEX IF NOT EXISTS signup_events_ip_idx ON public.signup_events (ip) WHERE ip IS NOT NULL;

ALTER TABLE public.signup_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.signup_events TO service_role;

CREATE OR REPLACE FUNCTION public.prune_signup_events()
RETURNS integer
LANGUAGE sql
SET search_path = public
AS $$
  WITH gone AS (
    DELETE FROM signup_events WHERE created_at < now() - interval '90 days' RETURNING 1
  )
  SELECT count(*)::integer FROM gone
$$;

REVOKE ALL ON FUNCTION public.prune_signup_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_signup_events() TO service_role;

CREATE OR REPLACE FUNCTION public.free_tier_vendor_spend(p_since timestamptz, p_until timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH costs AS (
    SELECT l.actor_user_id AS user_id, l.cost_usd
    FROM workspace_cost_ledger l
    WHERE l.created_at >= p_since AND l.created_at < p_until
      AND l.provider <> 'openrouter' AND l.actor_user_id IS NOT NULL
    UNION ALL
    SELECT u.publisher_id, u.cost_usd
    FROM ai_call_usage u
    WHERE u.created_at >= p_since AND u.created_at < p_until
      AND u.cost_usd IS NOT NULL AND u.publisher_id IS NOT NULL
  ),
  per_user AS (
    SELECT c.user_id, sum(c.cost_usd) AS usd
    FROM costs c
    LEFT JOIN usage_allowances a ON a.publisher_id = c.user_id
    LEFT JOIN publishers p ON p.id = c.user_id
    WHERE coalesce(p.is_staff, false) = false
      AND coalesce(a.plan, 'none') IN ('none', 'free')
    GROUP BY c.user_id
  ),
  top AS (
    SELECT user_id, usd FROM per_user ORDER BY usd DESC LIMIT 10
  )
  SELECT jsonb_build_object(
    'usd', coalesce(round((SELECT sum(usd) FROM per_user), 2), 0),
    'users', (SELECT count(*) FROM per_user),
    'top', coalesce(
      (SELECT jsonb_agg(jsonb_build_object('user_id', user_id, 'usd', round(usd, 2)) ORDER BY usd DESC) FROM top),
      '[]'::jsonb
    )
  )
$$;

REVOKE ALL ON FUNCTION public.free_tier_vendor_spend(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.free_tier_vendor_spend(timestamptz, timestamptz) TO service_role;

COMMIT;
