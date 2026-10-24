-- ENG-1412: abuse watch. A read-only view of who is generating, plus reviewer tags.
-- Tags are observations only: nothing reads them to block, ban, limit or refund anyone.

-- Append-only: every tag is a new row, so the history of who said what stays.
CREATE TABLE IF NOT EXISTS public.abuse_watch_tags (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  status       text NOT NULL CHECK (status IN ('suspected', 'cleared')),
  note         text CHECK (note IS NULL OR length(note) <= 2000),
  tagged_by    uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS abuse_watch_tags_publisher_created_idx
  ON public.abuse_watch_tags (publisher_id, created_at DESC);

ALTER TABLE public.abuse_watch_tags ENABLE ROW LEVEL SECURITY;
-- No policies and no grants: only the service role (the page's server code) reads or writes it.
REVOKE ALL ON public.abuse_watch_tags FROM PUBLIC, anon, authenticated;

-- One row per non-staff account that made a video or image since p_since.
CREATE OR REPLACE FUNCTION public.abuse_watch_accounts(p_since timestamptz)
 RETURNS TABLE (
   publisher_id             uuid,
   email                    text,
   display_name             text,
   account_created_at       timestamptz,
   sign_in_provider         text,
   email_confirmed          boolean,
   domain_allowlisted       boolean,
   free_plan_eligible       boolean,
   banned                   boolean,
   plan                     text,
   videos                   integer,
   images                   integer,
   failed                   integer,
   blocked                  integer,
   first_generation_ever_at timestamptz,
   last_generation_at       timestamptz,
   max_per_hour             integer,
   tag_status               text,
   tag_note                 text,
   tagged_at                timestamptz,
   tagged_by_name           text
 )
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH gens AS (
    SELECT g.publisher_id, 'video'::text AS kind, g.status, g.error_message, g.created_at
      FROM public.ai_video_generations AS g
     WHERE g.created_at >= p_since
    UNION ALL
    SELECT i.publisher_id, 'image'::text, i.status, i.error_message, i.created_at
      FROM public.ai_image_generations AS i
     WHERE i.created_at >= p_since
  ),
  per AS (
    SELECT gens.publisher_id,
           count(*) FILTER (WHERE kind = 'video')::integer AS videos,
           count(*) FILTER (WHERE kind = 'image')::integer AS images,
           count(*) FILTER (WHERE status = 'failed')::integer AS failed,
           -- A provider refused the prompt or the result (sexual, sensitive, real faces, ...).
           count(*) FILTER (
             WHERE error_message ~* '(content polic|blocked|sexual|sensitive|nsfw|real person face)'
           )::integer AS blocked,
           max(created_at) AS last_at
      FROM gens
     GROUP BY gens.publisher_id
  ),
  hourly AS (
    SELECT x.publisher_id, max(x.n)::integer AS max_per_hour
      FROM (
        SELECT gens.publisher_id, count(*) AS n
          FROM gens
         GROUP BY gens.publisher_id, date_trunc('hour', gens.created_at)
      ) AS x
     GROUP BY x.publisher_id
  ),
  latest_tag AS (
    SELECT DISTINCT ON (t.publisher_id) t.publisher_id, t.status, t.note, t.created_at, t.tagged_by
      FROM public.abuse_watch_tags AS t
     ORDER BY t.publisher_id, t.created_at DESC
  )
  SELECT per.publisher_id,
         u.email::text,
         coalesce(p.display_name, p.name),
         u.created_at,
         coalesce(u.raw_app_meta_data ->> 'provider', 'email'),
         u.email_confirmed_at IS NOT NULL,
         EXISTS (
           SELECT 1 FROM public.email_domain_allowlist AS d
            WHERE d.domain = lower(split_part(u.email, '@', 2))
         ),
         public.is_free_plan_eligible(per.publisher_id),
         coalesce(u.banned_until > now(), false),
         a.plan,
         per.videos,
         per.images,
         per.failed,
         per.blocked,
         LEAST(
           (SELECT min(v.created_at) FROM public.ai_video_generations AS v WHERE v.publisher_id = per.publisher_id),
           (SELECT min(im.created_at) FROM public.ai_image_generations AS im WHERE im.publisher_id = per.publisher_id)
         ),
         per.last_at,
         h.max_per_hour,
         lt.status,
         lt.note,
         lt.created_at,
         coalesce(tp.display_name, tp.name)
    FROM per
    JOIN auth.users AS u ON u.id = per.publisher_id
    JOIN public.publishers AS p ON p.id = per.publisher_id
    LEFT JOIN public.usage_allowances AS a ON a.publisher_id = per.publisher_id
    LEFT JOIN hourly AS h ON h.publisher_id = per.publisher_id
    LEFT JOIN latest_tag AS lt ON lt.publisher_id = per.publisher_id
    LEFT JOIN public.publishers AS tp ON tp.id = lt.tagged_by
   WHERE p.is_staff IS NOT TRUE;
$function$;

REVOKE ALL ON FUNCTION public.abuse_watch_accounts(timestamptz) FROM PUBLIC, anon, authenticated;

-- Generations per hour since p_since (non-staff only), and how many came from accounts under 7 days old.
CREATE OR REPLACE FUNCTION public.abuse_watch_hourly(p_since timestamptz)
 RETURNS TABLE (hour timestamptz, generations integer, from_new_accounts integer)
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH gens AS (
    SELECT g.publisher_id, g.created_at FROM public.ai_video_generations AS g WHERE g.created_at >= p_since
    UNION ALL
    SELECT i.publisher_id, i.created_at FROM public.ai_image_generations AS i WHERE i.created_at >= p_since
  )
  SELECT date_trunc('hour', gens.created_at),
         count(*)::integer,
         count(*) FILTER (WHERE u.created_at > gens.created_at - interval '7 days')::integer
    FROM gens
    JOIN auth.users AS u ON u.id = gens.publisher_id
    JOIN public.publishers AS p ON p.id = gens.publisher_id
   WHERE p.is_staff IS NOT TRUE
   GROUP BY 1
   ORDER BY 1;
$function$;

REVOKE ALL ON FUNCTION public.abuse_watch_hourly(timestamptz) FROM PUBLIC, anon, authenticated;
