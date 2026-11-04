-- 0000_supabase_prelude.sql
--
-- Everything a bare `postgres:17` container lacks and `0001_public_schema.sql`
-- requires. Run this FIRST. Without it the dump fails immediately.
--
-- Derived by inspecting the dump, not guessed (grep-verified 2026-07-14):
--   200x  auth.uid()  CALL SITES, spread across 184 CREATE POLICY statements
--         and some function bodies. (Call sites != policies — a policy may call
--         it more than once. Do not collapse the two numbers.)
--    31x  FK -> auth.users
--     7x  auth.role()
--     1x  storage.objects (a public function reads it)
--   335x  GRANT ... TO anon | authenticated | service_role
--     3x  vector(...) columns  -> pgvector is REQUIRED
--    73x  DEFAULT gen_random_uuid()  -> core in PG13+, no extension needed
--
-- This is a TEST-HARNESS stub, not a Supabase reimplementation. It exists so the
-- integration suite (U7) can prove things a mock cannot: that RLS actually denies,
-- that a CAS claim is won exactly once, that a SECURITY DEFINER grant is really
-- revoked. Every one of those is currently untested — the repo's own
-- __tests__/README.md logs it as known gap `test-009`.

-- ---------------------------------------------------------------------------
-- 1. Roles. 335 GRANTs target these; the dump aborts on the first one if absent.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    -- BYPASSRLS mirrors production: this is WHY the service-role key ignores RLS.
    -- Get this wrong and every "the service client can see everything" test lies.
    CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_admin') THEN
    -- Needed only so the dump's ALTER DEFAULT PRIVILEGES statements apply.
    -- DO NOT strip those statements to avoid creating this role — see below.
    CREATE ROLE supabase_admin NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    CREATE ROLE supabase_auth_admin NOLOGIN NOINHERIT;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1b. WHY THE DUMP'S `ALTER DEFAULT PRIVILEGES` MUST BE PRESERVED
--
-- The dump carries 24 of them. Twelve are FOR ROLE postgres, and migrations run
-- AS postgres:
--
--     ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
--       GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
--
-- So every function a migration creates is EXPLICITLY granted EXECUTE to `anon`
-- and `authenticated` at CREATE time. That is why `REVOKE EXECUTE ... FROM PUBLIC`
-- does NOT lock down a SECURITY DEFINER function on this project — the grants are
-- not inherited from PUBLIC, they are attached directly. It is also why
-- `CREATE OR REPLACE` silently re-opens a function you previously revoked.
--
-- (Project's own writeup: docs/solutions/security-issues/
--  supabase-default-privileges-revoke-public-insufficient.md — and R-S2 in the
--  agent-runtime plan.)
--
-- THE POINT FOR THIS HARNESS: if you "clean up" the dump by dropping those
-- statements, the harness stops reproducing the footgun — and a test asserting
-- "this SECURITY DEFINER function is not executable as authenticated" would PASS
-- locally and FAIL in production. A harness that certifies safety it does not
-- have is worse than no harness. Keep them.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 2. Extensions. pg_dump OMITS these when filtering by --schema, so they are
--    invisible in the dump and absent unless created here. pgvector is not
--    optional: 3 columns are vector(...).
--
--    ORDER IS LOAD-BEARING: `vector` is installed INTO public, so public must
--    exist before the extension is created. A harness that drops public to get a
--    clean room must recreate it here, or the extension fails and every vector
--    column in the dump then fails with "type public.vector does not exist".
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS public;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto    WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS vector      WITH SCHEMA public;

-- ENG-1864 — Supabase searches `extensions` by default: production's `postgres` role carries
-- `search_path = "$user", public, extensions` (read 3 Nov 2026). Migrations rely on it — e.g.
-- `20260918_01_studio_generations.sql` calls `gen_random_bytes(16)` (pgcrypto) unqualified — so a
-- replay without it fails where production did not. Set on the database, so every later session of
-- either harness (fresh-replay, integration global-setup) sees it whichever role connects.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET search_path = "$user", public, extensions', current_database());
END
$$;

-- ---------------------------------------------------------------------------
-- 3. auth. The single largest dependency: 31 foreign keys and 200 auth.uid() call sites.
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  -- ENG-1362: `is_free_plan_eligible` reads the sign-in provider ('google') from this GoTrue column.
  raw_app_meta_data  jsonb DEFAULT '{}'::jsonb,
  created_at         timestamptz NOT NULL DEFAULT now(),
  -- ENG-1142: the weekly free allowance goes only to a confirmed email
  -- (`ensure_usage_allowance` reads this GoTrue column).
  email_confirmed_at timestamptz,
  -- GoTrue stores the password hash here. The harness only needs the column
  -- so `current_user_has_password` can compile; it never returns the hash.
  encrypted_password text,
  -- ENG-1584: `ops_alert_recipient_ids` skips soft-deleted accounts. The harness
  -- only needs the column so that function can compile.
  deleted_at         timestamptz,
  -- ENG-1412: `abuse_watch_accounts` shows whether an account is banned (GoTrue column).
  banned_until       timestamptz
);

-- These MUST read the same GUC production reads (`request.jwt.claims`), or every
-- RLS test in the suite is theatre: the harness impersonates a user by SETting
-- that claim, and a stub that ignores it would make every policy pass.
--
-- THE EMPTY-STRING TRAP. `nullif(current_setting(...), '')` — note it NULLIFs the raw
-- STRING, before the ::jsonb cast, and not the extracted claim afterwards. A custom GUC that
-- has ever been assigned in a session does not revert to *unset* when a transaction rolls
-- back; it reverts to the EMPTY STRING. So on a pooled connection that previously
-- impersonated somebody, `current_setting('request.jwt.claims', true)` returns '' — and
-- `''::jsonb` raises `invalid input syntax for type json`, blowing up every policy and
-- trigger that calls auth.uid(), on a connection that merely got recycled.
--
-- Found by this harness: `prevent_self_grant_approver` calls auth.uid(), and the compliance
-- tests died on a connection the RLS tests had used first. A real deployment hits the same
-- shape whenever PgBouncer hands a connection on.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '')::text;
$$;

CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------------
-- 4. storage. One public function reads storage.objects (bucket_id, name).
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS storage;

CREATE TABLE IF NOT EXISTS storage.objects (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text,
  name      text
);

-- ---------------------------------------------------------------------------
-- 5. Schema usage.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public, auth, storage, extensions TO anon, authenticated, service_role;
GRANT SELECT ON auth.users TO authenticated, service_role;
