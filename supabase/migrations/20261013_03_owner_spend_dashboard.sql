-- ENG-1242 — owner-only spending dashboard (`/mission-control/spend`, Andre + Ken only).
--
-- Two additions, both read by the service role after the page's `isOwner()` check:
--
--   * `owner_spend_limits` — the daily / monthly USD numbers an alert fires above, per vendor.
--     Set on the page. No billing state: nothing here changes what anyone is charged or allowed.
--   * `owner_spend_by_user(p_since, p_until)` — per vendor, per user, per day: what our own records
--     say each person spent (`recorded_usd`) and how many seconds of video they made
--     (`video_seconds`, split by BytePlus account). The page spreads each vendor's REAL bill across
--     people by these weights. One SQL pass, so PostgREST's 1,000-row page cannot clip it.
--
-- Sources, chosen so nothing is counted twice:
--   * OpenRouter from `ai_call_usage` only (OpenRouter's own figure). Its user is `publisher_id`,
--     else the owner of the workspace the call ran in. The few OpenRouter rows the ledger also
--     holds are the same requests (same rule as `staff_vendor_cost_report`).
--   * Every other vendor from `workspace_cost_ledger`.
--   * Completed videos from `ai_video_generations`: length from `duration_sec`, else the requested
--     `options.duration` (the only length most rows have).
--
-- Additive only. No existing table, policy or function changes.

BEGIN;

CREATE TABLE IF NOT EXISTS public.owner_spend_limits (
  vendor text PRIMARY KEY,
  daily_usd numeric CHECK (daily_usd IS NULL OR daily_usd >= 0),
  monthly_usd numeric CHECK (monthly_usd IS NULL OR monthly_usd >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.owner_spend_limits ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role reads or writes, after the server-side owner check.
REVOKE ALL ON TABLE public.owner_spend_limits FROM anon, authenticated;

COMMENT ON TABLE public.owner_spend_limits IS
  'ENG-1242: per-vendor daily/monthly USD alert limits for the owner-only spending page. Display only; never caps usage.';

CREATE OR REPLACE FUNCTION public.owner_spend_by_user(p_since timestamptz, p_until timestamptz)
RETURNS TABLE (
  vendor text,
  user_id uuid,
  email text,
  day date,
  account_index integer,
  recorded_usd numeric,
  video_seconds numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH spend AS (
    SELECT l.provider AS vendor, l.actor_user_id AS user_id, (l.created_at AT TIME ZONE 'UTC')::date AS day,
           NULL::integer AS account_index, l.cost_usd AS usd, 0::numeric AS seconds
    FROM workspace_cost_ledger l
    WHERE l.created_at >= p_since AND l.created_at < p_until AND l.provider <> 'openrouter'
    UNION ALL
    SELECT 'openrouter', coalesce(u.publisher_id, w.created_by), (u.created_at AT TIME ZONE 'UTC')::date,
           NULL, u.cost_usd, 0
    FROM ai_call_usage u
    LEFT JOIN client_workspaces w ON w.id = u.workspace_id
    WHERE u.created_at >= p_since AND u.created_at < p_until AND u.cost_usd IS NOT NULL
    UNION ALL
    SELECT v.provider, v.publisher_id, (v.created_at AT TIME ZONE 'UTC')::date,
           CASE WHEN v.provider = 'byteplus' THEN coalesce(v.account_index, 0) END, 0,
           coalesce(
             v.duration_sec::numeric,
             nullif(regexp_replace(coalesce(v.options->>'duration', ''), '[^0-9.]', '', 'g'), '')::numeric,
             0
           )
    FROM ai_video_generations v
    WHERE v.created_at >= p_since AND v.created_at < p_until AND v.status = 'completed' AND v.provider IS NOT NULL
  )
  SELECT s.vendor, s.user_id, au.email::text, s.day, s.account_index,
         round(sum(s.usd), 6) AS recorded_usd, sum(s.seconds) AS video_seconds
  FROM spend s
  LEFT JOIN auth.users au ON au.id = s.user_id
  GROUP BY s.vendor, s.user_id, au.email, s.day, s.account_index
$$;

REVOKE ALL ON FUNCTION public.owner_spend_by_user(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_spend_by_user(timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.owner_spend_by_user(timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.owner_spend_by_user(timestamptz, timestamptz) TO service_role;

COMMIT;
