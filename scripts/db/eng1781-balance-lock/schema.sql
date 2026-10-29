-- ENG-1781 proof #5 — the smallest schema the balance read and charge path needs. LOCAL ONLY.
-- Loaded by run.sh into a throwaway database it creates itself. Columns are the ones the live
-- functions touch; RLS, grants and unrelated columns are left out. The functions themselves are
-- NOT here: run.sh copies them from supabase/migrations so the proof runs the live code.
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb
);

CREATE TABLE public.publishers (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  unlimited_usage boolean NOT NULL DEFAULT false
);

CREATE TABLE public.credits (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.usage_allowances (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'none',
  weekly_limit_cents integer NOT NULL DEFAULT 0,
  anchor_at timestamptz NOT NULL DEFAULT now(),
  period_start timestamptz NOT NULL DEFAULT now(),
  used_cents integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.usage_charges (
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ref text NOT NULL,
  period_start timestamptz NOT NULL,
  weekly_cents integer NOT NULL DEFAULT 0,
  extra_cents integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publisher_id, ref, period_start)
);

CREATE TABLE public.billing_subscriptions (
  publisher_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_state text NOT NULL DEFAULT 'none'
);

CREATE TABLE public.email_domain_allowlist (
  domain text PRIMARY KEY
);

CREATE TABLE public.extra_usage_lots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  remaining_cents integer NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE public.extra_usage_lot_draws (
  publisher_id uuid NOT NULL,
  ref text,
  lot_id uuid NOT NULL,
  cents integer NOT NULL
);

CREATE TABLE public.credit_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL,
  type text NOT NULL,
  amount integer NOT NULL,
  description text,
  related_run_id uuid,
  dedupe_id uuid,
  media_request_id uuid,
  balance_after integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON public.credit_transactions (publisher_id, type, dedupe_id);

-- Times one statement from start to finish, including any wait for a lock. Its locks are held
-- until the caller's transaction ends, straight after this returns.
CREATE FUNCTION public.eng1781_timed(p_sql text)
RETURNS double precision
LANGUAGE plpgsql
AS $$
DECLARE
  v_start timestamptz := clock_timestamp();
BEGIN
  EXECUTE p_sql;
  RETURN extract(epoch FROM clock_timestamp() - v_start) * 1000;
END;
$$;
