-- ENG-1362 (part 2): one free allowance per real inbox.
-- Aliases (anything after '+', and dots in Gmail local parts) normalise to the same inbox.
-- A post-attack account is not eligible if an earlier account already uses the same normalised inbox.
-- Accounts created before 2026-10-10 stay grandfathered (incl. existing alias accounts).

-- example.com cannot receive mail, so only admin-created (pre-confirmed) test accounts use it.
-- test.local is what the integration-test helper (seedUser) uses; .local cannot receive mail either.
INSERT INTO public.email_domain_allowlist (domain, note)
  VALUES ('example.com', 'internal test (cannot receive mail)'),
         ('test.local', 'integration tests (cannot receive mail)')
  ON CONFLICT (domain) DO NOTHING;

CREATE OR REPLACE FUNCTION public.normalize_email_inbox(p_email text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN p_email IS NULL OR position('@' IN p_email) = 0 THEN lower(p_email)
    WHEN lower(split_part(p_email, '@', 2)) IN ('gmail.com', 'googlemail.com')
      THEN replace(split_part(lower(split_part(p_email, '@', 1)), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(lower(split_part(p_email, '@', 1)), '+', 1) || '@' || lower(split_part(p_email, '@', 2))
  END;
$function$;

CREATE OR REPLACE FUNCTION public.is_free_plan_eligible(p_publisher_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT COALESCE((
    SELECT u.email_confirmed_at IS NOT NULL
       AND (
         -- Grandfather every account created before the farming started.
         u.created_at < '2026-10-10T00:00:00Z'
         OR (
           (
             COALESCE(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
             OR u.raw_app_meta_data ->> 'provider' = 'google'
             OR EXISTS (
               SELECT 1 FROM public.email_domain_allowlist AS d
                WHERE d.domain = lower(split_part(u.email, '@', 2))
             )
           )
           -- One free allowance per inbox: an earlier account on the same normalised inbox wins.
           AND NOT EXISTS (
             SELECT 1 FROM auth.users AS o
              WHERE o.id <> u.id
                AND (o.created_at, o.id) < (u.created_at, u.id)
                AND public.normalize_email_inbox(o.email) = public.normalize_email_inbox(u.email)
           )
         )
       )
      FROM auth.users AS u
     WHERE u.id = p_publisher_id
  ), false);
$function$;

REVOKE ALL ON FUNCTION public.is_free_plan_eligible(uuid) FROM PUBLIC, anon, authenticated;
