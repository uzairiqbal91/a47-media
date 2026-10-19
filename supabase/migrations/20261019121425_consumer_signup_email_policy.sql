-- ENG-1448. Deploy and seed before enabling the Before User Created hook.
-- This does not enable hosted Auth hooks or CAPTCHA and does not modify billing.
BEGIN;

CREATE TABLE public.signup_email_rules (
  kind text NOT NULL CHECK (kind IN ('domain', 'email')),
  value text NOT NULL CHECK (value = lower(value) AND value = btrim(value) AND length(value) BETWEEN 3 AND 254 AND value !~ '[[:space:]]'),
  decision text NOT NULL CHECK (decision IN ('allow', 'block')),
  source text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, value),
  CHECK ((kind = 'domain' AND value ~ '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$' AND position('.' IN value) > 0 AND position('..' IN value) = 0)
    OR (kind = 'email' AND decision = 'block' AND value ~ '^[^@]+@[^@]+$'))
);
ALTER TABLE public.signup_email_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.signup_email_rules FROM PUBLIC, anon, authenticated, supabase_auth_admin, service_role;
GRANT SELECT ON TABLE public.signup_email_rules TO supabase_auth_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.signup_email_rules TO service_role;
CREATE POLICY signup_email_rules_auth_read ON public.signup_email_rules
  FOR SELECT TO supabase_auth_admin USING (true);
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;

CREATE FUNCTION public.before_user_created_signup_policy(event jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  v_email text := lower(event->'user'->>'email');
  v_domain text;
BEGIN
  IF jsonb_typeof(event->'user'->'email') IS DISTINCT FROM 'string'
    OR length(v_email) NOT BETWEEN 3 AND 254 OR v_email ~ '[[:space:]]'
    OR v_email !~ '^[^@]+@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$' THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'Please enter a valid email address.'));
  END IF;
  v_domain := split_part(v_email, '@', 2);

  IF EXISTS (SELECT 1 FROM public.signup_email_rules WHERE kind = 'email' AND value = v_email AND decision = 'block') THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Unable to create an account with this email address.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.signup_email_rules WHERE kind = 'domain' AND value = v_domain AND decision = 'allow') THEN
    RETURN '{}'::jsonb;
  END IF;
  -- Generate exact label-boundary suffixes, enabling indexed lookups rather than a
  -- scan of the entire domain list on every signup. Never compare a TLD alone.
  IF EXISTS (
    SELECT 1 FROM public.signup_email_rules r
    WHERE r.kind = 'domain' AND r.decision = 'block' AND r.value IN (
      SELECT array_to_string(parts[i:cardinality(parts)], '.')
      FROM (SELECT string_to_array(v_domain, '.') parts) d,
        generate_series(1, cardinality(parts) - 1) i
    )
  ) THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403,
      'message', 'Please use a permanent email address to create an account.'));
  END IF;
  RETURN '{}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.before_user_created_signup_policy(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.before_user_created_signup_policy(jsonb) TO supabase_auth_admin;

-- One atomic snapshot replacement: operator exceptions cannot be overwritten by
-- a concurrent importer. Source-owned obsolete rows are removed, operator rows stay.
CREATE FUNCTION public.import_signup_disposable_domains(p_domains text[])
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE v_count integer;
BEGIN
  IF p_domains IS NULL OR cardinality(p_domains) NOT BETWEEN 1 AND 100000 OR EXISTS (
    SELECT 1 FROM unnest(p_domains) d WHERE d IS NULL OR d <> lower(d)
      OR length(d) NOT BETWEEN 3 AND 253 OR d !~ '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?$'
  ) THEN RAISE EXCEPTION 'Invalid disposable domain snapshot'; END IF;
  INSERT INTO public.signup_email_rules AS r(kind, value, decision, source)
    SELECT 'domain', d, 'block', 'upstream:disposable-email-domains' FROM (SELECT DISTINCT unnest(p_domains) d) domains
    ON CONFLICT (kind, value) DO UPDATE SET decision = 'block', updated_at = now()
      WHERE r.source = 'upstream:disposable-email-domains' AND r.decision <> 'allow';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  DELETE FROM public.signup_email_rules r WHERE r.kind = 'domain'
    AND r.source = 'upstream:disposable-email-domains' AND r.decision = 'block'
    AND NOT EXISTS (SELECT 1 FROM unnest(p_domains) d WHERE d = r.value);
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.import_signup_disposable_domains(text[]) FROM PUBLIC, anon, authenticated, supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.import_signup_disposable_domains(text[]) TO service_role;

COMMIT;
