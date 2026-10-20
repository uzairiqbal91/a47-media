-- ENG-1448: signup eligibility only; existing account identities and billing are preserved.
BEGIN;

CREATE SCHEMA signup_private;
REVOKE ALL ON SCHEMA signup_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA signup_private TO supabase_auth_admin;

-- Used only for signup eligibility, never to select an account or grant access.
CREATE FUNCTION signup_private.mailbox_key(email text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT CASE WHEN split_part(lower(email), '@', 2) IN ('gmail.com', 'googlemail.com')
    THEN replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') || '@gmail.com'
    ELSE split_part(split_part(lower(email), '@', 1), '+', 1) || '@' || split_part(lower(email), '@', 2)
  END
  WHERE email <> '' AND position('@' IN email) > 1;
$$;
REVOKE ALL ON FUNCTION signup_private.mailbox_key(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION signup_private.mailbox_key(text) TO supabase_auth_admin;

-- An array preserves every existing account when legacy aliases already collide.
-- Only the trigger may add/remove members; a new account must claim an empty key.
CREATE TABLE signup_private.mailboxes (
  mailbox text PRIMARY KEY,
  user_ids uuid[] NOT NULL
);
ALTER TABLE signup_private.mailboxes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE signup_private.mailboxes FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;
GRANT SELECT ON TABLE signup_private.mailboxes TO supabase_auth_admin;
CREATE POLICY signup_mailboxes_auth_read ON signup_private.mailboxes
  FOR SELECT TO supabase_auth_admin USING (true);

-- Prevent a signup/email change from slipping between the backfill and trigger install.
LOCK TABLE auth.users IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO signup_private.mailboxes(mailbox, user_ids)
  SELECT signup_private.mailbox_key(email), array_agg(id ORDER BY id)
  FROM auth.users WHERE signup_private.mailbox_key(email) IS NOT NULL
  GROUP BY signup_private.mailbox_key(email);

CREATE FUNCTION signup_private.guard_mailbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  old_key text;
  new_key text;
  members uuid[];
BEGIN
  IF TG_OP <> 'INSERT' THEN old_key := signup_private.mailbox_key(OLD.email); END IF;
  IF TG_OP <> 'DELETE' THEN
    new_key := signup_private.mailbox_key(NEW.email);
    IF (TG_OP = 'INSERT' OR NEW.email IS DISTINCT FROM OLD.email)
      AND position('+' IN split_part(NEW.email, '@', 1)) > 0 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Please use your main email address without a + suffix.';
    END IF;
  END IF;
  IF old_key IS NOT DISTINCT FROM new_key THEN RETURN NULL; END IF;

  IF new_key IS NOT NULL THEN
    -- The primary key serializes competing inserts, including at stronger isolation levels.
    INSERT INTO signup_private.mailboxes(mailbox, user_ids) VALUES (new_key, ARRAY[NEW.id])
      ON CONFLICT (mailbox) DO NOTHING;
    SELECT user_ids INTO members FROM signup_private.mailboxes WHERE mailbox = new_key FOR UPDATE;
    IF NOT coalesce(NEW.id = ANY(members), false) THEN
      RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Unable to create an account with this email address.';
    END IF;
  END IF;

  IF old_key IS NOT NULL THEN
    UPDATE signup_private.mailboxes SET user_ids = array_remove(user_ids, OLD.id) WHERE mailbox = old_key;
    DELETE FROM signup_private.mailboxes WHERE mailbox = old_key AND cardinality(user_ids) = 0;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION signup_private.guard_mailbox() FROM PUBLIC, anon, authenticated, service_role, supabase_auth_admin;

CREATE TRIGGER guard_signup_mailbox
  AFTER INSERT OR UPDATE OF email OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION signup_private.guard_mailbox();

CREATE OR REPLACE FUNCTION public.before_user_created_signup_policy(event jsonb)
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

  IF position('+' IN split_part(v_email, '@', 1)) > 0 THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 400,
      'message', 'Please use your main email address without a + suffix.'));
  END IF;
  IF EXISTS (SELECT 1 FROM signup_private.mailboxes WHERE mailbox = signup_private.mailbox_key(v_email)) THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 422,
      'message', 'If this email is eligible, you will receive a verification link. Already have an account? Sign in or reset your password.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.signup_email_rules WHERE kind = 'email' AND value = v_email AND decision = 'block') THEN
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Unable to create an account with this email address.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.signup_email_rules WHERE kind = 'domain' AND value = v_domain AND decision = 'allow') THEN
    RETURN '{}'::jsonb;
  END IF;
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

COMMIT;
