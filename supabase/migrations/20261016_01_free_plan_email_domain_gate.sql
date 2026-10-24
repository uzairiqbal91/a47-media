-- ENG-1362: stop free-allowance farming via disposable email domains.
-- The free weekly allowance used to be granted to any account with a confirmed email.
-- It now also requires a Google identity OR an email domain on public.email_domain_allowlist.
-- Existing usage_allowances rows are not touched (INSERT ... ON CONFLICT DO NOTHING below).

CREATE TABLE IF NOT EXISTS public.email_domain_allowlist (
  domain     text PRIMARY KEY CHECK (domain = lower(domain) AND domain <> ''),
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.email_domain_allowlist ENABLE ROW LEVEL SECURITY;
-- No policies: only service role / SECURITY DEFINER functions can read or write it.

INSERT INTO public.email_domain_allowlist (domain, note) VALUES
  ('gmail.com', 'major provider'), ('googlemail.com', 'major provider'),
  ('outlook.com', 'major provider'), ('outlook.my', 'major provider'),
  ('hotmail.com', 'major provider'), ('live.com', 'major provider'), ('live.com.my', 'major provider'), ('msn.com', 'major provider'),
  ('yahoo.com', 'major provider'), ('ymail.com', 'major provider'),
  ('icloud.com', 'major provider'), ('me.com', 'major provider'), ('mac.com', 'major provider'),
  ('a47.ae', 'internal'), ('a47media.test', 'internal test'), ('uzair-mc-review.test', 'internal test'),
  ('carsome.com', 'pre-attack'), ('cleve.ai', 'pre-attack'), ('myco.io', 'pre-attack'), ('epnox.com', 'pre-attack'),
  ('asb.edu.my', 'pre-attack'), ('craftsmenmedia.com', 'pre-attack'), ('gendigital.com', 'pre-attack'),
  ('glowmalaysia.my', 'pre-attack'), ('kaveman.sg', 'pre-attack'), ('klovr.co', 'pre-attack'),
  ('parasquid.com', 'pre-attack'), ('veracious.ai', 'pre-attack'), ('youthopia.co', 'pre-attack'),
  ('11x.ventures', 'pre-attack'), ('500.co', 'pre-attack'), ('airasia.com', 'pre-attack'),
  ('algorithmventure.com', 'pre-attack'), ('amazon.com', 'pre-attack'), ('bentoml.com', 'pre-attack'),
  ('blueboltlabs.com', 'pre-attack'), ('bold-one.com', 'pre-attack'), ('bytedance.com', 'pre-attack'),
  ('disruptive-doctors.com', 'pre-attack'), ('djc.ai', 'pre-attack'), ('dreamsbox.io', 'pre-attack'),
  ('durioo.com', 'pre-attack'), ('econstruct.com.my', 'pre-attack'), ('efg.gg', 'pre-attack'),
  ('emalupe.com', 'pre-attack'), ('energielite.com.my', 'pre-attack'), ('fotomomo.com', 'pre-attack'),
  ('fulhive.com', 'pre-attack'), ('gatefoldsolutions.com', 'pre-attack'), ('hudzer.com', 'pre-attack'),
  ('ian.ng', 'pre-attack'), ('imagineersfilm.com', 'pre-attack'), ('inc.com.my', 'pre-attack'),
  ('infini8ai.com', 'pre-attack'), ('infrev.com', 'pre-attack'), ('invest2innovate.com', 'pre-attack'),
  ('itsgabbymarketing.com', 'pre-attack'), ('jxingtech.ai', 'pre-attack'), ('lightbound.uk', 'pre-attack'),
  ('maqesense.com', 'pre-attack'), ('mba2025.asb.edu.my', 'pre-attack'), ('mena-fintech.org', 'pre-attack'),
  ('mimos-services.my', 'pre-attack'), ('mimos.my', 'pre-attack'), ('planmalaysia.gov.my', 'pre-attack'),
  ('pmdeal.com', 'pre-attack'), ('recomn.com', 'pre-attack'), ('redzashahid.com', 'pre-attack'),
  ('scalenextmedia.com', 'pre-attack'), ('sedaniagroup.com', 'pre-attack'), ('siswa.um.edu.my', 'pre-attack'),
  ('smihost.com', 'pre-attack'), ('student.tarc.edu.my', 'pre-attack'), ('tatefarm.com', 'pre-attack'),
  ('theaihq.net', 'pre-attack'), ('thoughtfull.world', 'pre-attack'), ('wearelol.asia', 'pre-attack'),
  ('workstack.com', 'pre-attack'), ('zedech.com', 'pre-attack')
ON CONFLICT (domain) DO NOTHING;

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
         OR COALESCE(u.raw_app_meta_data -> 'providers', '[]'::jsonb) ? 'google'
         OR u.raw_app_meta_data ->> 'provider' = 'google'
         OR EXISTS (
           SELECT 1 FROM public.email_domain_allowlist AS d
            WHERE d.domain = lower(split_part(u.email, '@', 2))
         )
       )
      FROM auth.users AS u
     WHERE u.id = p_publisher_id
  ), false);
$function$;

REVOKE ALL ON FUNCTION public.is_free_plan_eligible(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ensure_usage_allowance(p_publisher_id uuid)
 RETURNS usage_allowances
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_confirmed boolean;
  v_row public.usage_allowances%ROWTYPE;
BEGIN
  IF p_publisher_id IS NULL THEN RAISE EXCEPTION 'Publisher is required'; END IF;

  INSERT INTO public.credits (publisher_id, balance)
    VALUES (p_publisher_id, 0)
    ON CONFLICT (publisher_id) DO NOTHING;
  -- Lock order everywhere: credits row first, then the allowance row.
  PERFORM 1 FROM public.credits AS c WHERE c.publisher_id = p_publisher_id FOR UPDATE;

  -- ENG-1362: confirmed email alone is not enough; require Google or an allowlisted domain.
  v_confirmed := public.is_free_plan_eligible(p_publisher_id);

  INSERT INTO public.usage_allowances (publisher_id, plan, weekly_limit_cents)
    VALUES (
      p_publisher_id,
      CASE WHEN v_confirmed THEN 'free' ELSE 'none' END,
      CASE WHEN v_confirmed THEN public.usage_plan_limit_cents('free') ELSE 0 END
    )
    ON CONFLICT (publisher_id) DO NOTHING;

  IF v_confirmed THEN
    UPDATE public.usage_allowances AS a
       SET plan = 'free', weekly_limit_cents = public.usage_plan_limit_cents('free'), updated_at = now()
     WHERE a.publisher_id = p_publisher_id AND a.plan = 'none'
       -- ENG-1143: a subscriber paused for a failed payment stays at 'none' until an invoice is paid.
       AND NOT EXISTS (
         SELECT 1 FROM public.billing_subscriptions AS b
          WHERE b.publisher_id = p_publisher_id AND b.plan_state = 'paused'
       );
  END IF;

  SELECT * INTO v_row FROM public.usage_allowances WHERE publisher_id = p_publisher_id;
  RETURN v_row;
END;
$function$;
