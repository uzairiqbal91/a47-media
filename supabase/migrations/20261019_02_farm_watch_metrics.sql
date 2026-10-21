-- ENG-1420 — the ENG-1362 farm watch as one read-only function, so a daily app cron
-- (/api/cron/farm-watch) can replace the Claude scheduled task that ran this query by hand.
--
--   farm_watch_metrics()  — the last 24 hours of signup and video signals, counting only accounts
--                           created after the ENG-1362 fix went live (2026-10-16 13:00 UTC) that are
--                           not banned. Same query as the scheduled task; the alert thresholds live
--                           in src/lib/ops/farm-watch.ts.
--
-- Read only: nothing here writes, bans or limits anyone. SECURITY DEFINER because it reads
-- auth.users, which service_role cannot select; executable by service_role only.
--
-- plpgsql (not sql) on purpose: the ENG-1362 helpers it calls (email_domain_allowlist,
-- is_free_plan_eligible, normalize_email_inbox) exist on staging and production but reach the
-- repo only with PR #1835, so a sql-language body would fail the fresh-replay CI at CREATE time
-- if this merges first.

BEGIN;

CREATE OR REPLACE FUNCTION public.farm_watch_metrics()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_metrics jsonb;
BEGIN
  WITH nu AS (
    SELECT u.id, u.email, u.created_at, lower(split_part(u.email, '@', 2)) AS dom,
           u.raw_app_meta_data->>'provider' AS prov,
           coalesce(p.display_name, p.name) AS nm, a.plan
    FROM auth.users u
    LEFT JOIN publishers p ON p.id = u.id
    LEFT JOIN usage_allowances a ON a.publisher_id = u.id
    WHERE u.created_at > greatest(now() - interval '24 hours', '2026-10-16 13:00+00'::timestamptz)
      AND u.banned_until IS NULL
  )
  SELECT jsonb_build_object(
    'signups_24h', (SELECT count(*) FROM nu),
    'unknown_domain_signups_24h', (
      SELECT count(*) FROM nu
      WHERE prov <> 'google' AND dom NOT IN (SELECT domain FROM email_domain_allowlist)
    ),
    'repeated_names_24h', (
      SELECT jsonb_agg(x) FROM (
        SELECT nm, count(*) AS n FROM nu WHERE nm IS NOT NULL GROUP BY nm HAVING count(*) >= 3
      ) x
    ),
    'repeated_unknown_domains_24h', (
      SELECT jsonb_agg(x) FROM (
        SELECT dom, count(*) AS n FROM nu
        WHERE prov <> 'google' AND dom NOT IN (SELECT domain FROM email_domain_allowlist)
        GROUP BY dom HAVING count(*) >= 3
      ) x
    ),
    'gate_failures', (
      SELECT count(*) FROM nu WHERE plan = 'free' AND NOT public.is_free_plan_eligible(id)
    ),
    'alias_signups_24h', (
      SELECT count(*) FROM nu n1
      WHERE EXISTS (
        SELECT 1 FROM auth.users o
        WHERE o.id <> n1.id AND o.created_at < n1.created_at
          AND public.normalize_email_inbox(o.email) = public.normalize_email_inbox(n1.email)
      )
    ),
    'new_account_videos_24h', (
      SELECT count(*) FROM ai_video_generations g JOIN nu ON nu.id = g.publisher_id
      WHERE g.created_at > now() - interval '24 hours'
    ),
    'h3_videos_24h_all', (
      SELECT count(*) FROM ai_video_generations g
      WHERE g.created_at > now() - interval '24 hours' AND g.model ILIKE '%h3%'
    ),
    'reused_reference_files_24h', (
      SELECT jsonb_agg(x) FROM (
        SELECT r->>'fileName' AS f, count(DISTINCT g.publisher_id) AS accts
        FROM ai_video_generations g
        JOIN nu ON nu.id = g.publisher_id,
        jsonb_array_elements(g.options->'references') r
        GROUP BY 1 HAVING count(DISTINCT g.publisher_id) >= 3
      ) x
    ),
    'banned_account_videos_24h', (
      SELECT count(*) FROM ai_video_generations g JOIN auth.users u ON u.id = g.publisher_id
      WHERE u.banned_until = '2999-10-16 00:00:00+00'
        AND g.created_at > greatest(now() - interval '24 hours', '2026-10-16 12:45+00'::timestamptz)
    )
  )
  INTO v_metrics;

  RETURN v_metrics;
END;
$function$;

REVOKE ALL ON FUNCTION public.farm_watch_metrics() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.farm_watch_metrics() TO service_role;

COMMIT;
