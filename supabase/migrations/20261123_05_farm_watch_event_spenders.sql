-- ENG-2293. Observe only, not a billing migration: splits one farm watch signal.
--
-- ENG-2270 alerts when 10 new free accounts spend usage in a day. A real event day does that too:
-- the PIVOT event (17 Nov 2026) brought 45 sign-ups and 10 spent on day one. Sign-ups through an
-- event link (/e/<event>, ENG-2271) are tagged in ad_attributions with source 'event:<slug>'.
-- They now leave new_free_spenders_24h and are counted in event_free_spenders_24h, with a count per
-- event in event_free_spenders_by_event_24h. Anyone can open /e/<any-name>, so that line keeps its
-- own, higher alert (30, src/lib/ops/farm-watch.ts) and a farm hiding behind a made-up event still
-- shows. Same function as 20261123_03 otherwise. Undo: re-run farm_watch_metrics from 20261123_03.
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
  ),
  spenders AS (
    -- ENG-2293: who signed up through an event link (/e/<event>, ENG-2271) is counted on its own line.
    SELECT nu.id,
           (SELECT substr(a.source, 7) FROM ad_attributions a
             WHERE a.user_id = nu.id AND a.source LIKE 'event:%' LIMIT 1) AS event_slug
    FROM nu
    WHERE nu.plan = 'free' AND NOT public.has_unlimited_usage(nu.id)
      AND EXISTS (SELECT 1 FROM usage_charges c WHERE c.publisher_id = nu.id)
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
    'new_free_spenders_24h', (
      SELECT count(*) FROM spenders WHERE event_slug IS NULL
    ),
    'event_free_spenders_24h', (
      SELECT count(*) FROM spenders WHERE event_slug IS NOT NULL
    ),
    'event_free_spenders_by_event_24h', (
      SELECT jsonb_agg(x ORDER BY x.n DESC) FROM (
        SELECT event_slug AS ev, count(*) AS n FROM spenders WHERE event_slug IS NOT NULL GROUP BY event_slug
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
