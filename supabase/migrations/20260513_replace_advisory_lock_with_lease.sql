-- ============================================
-- Replace session-scoped advisory locks with a row-level lease backed by
-- the api_lease_locks table.
-- Date: 2026-05-13
-- Plan: code-review residuals (P1 rel-v-001 / adv-01 / N-002 / sec-new-03 / dm-3)
--
-- ─── Why this migration exists ───
--
-- The original 20260512_create_advisory_lock_rpcs.sql shipped
-- try_advisory_lock(bigint) / advisory_unlock(bigint) wrappers around
-- pg_try_advisory_lock / pg_advisory_unlock. Those primitives are
-- SESSION-scoped: the lock is held by whatever Postgres backend handled
-- the acquire RPC, and pg_advisory_unlock only succeeds on the same
-- backend.
--
-- Supabase JS client.rpc(...) calls reach Postgres through PostgREST and
-- (in production) PgBouncer. PostgREST has no session affinity between
-- separate rpc() calls — each call may land on a different pooled backend.
-- Result: acquire lands on backend A (lock held there), unlock lands on
-- backend B (pg_advisory_unlock returns false silently), and the lock on
-- backend A stays held until PgBouncer recycles that backend (minutes to
-- hours under steady traffic, indefinite on idle).
--
-- Over a week of normal staff use, leaked locks accumulate and start to
-- DoS every generate-* route (try_advisory_lock returns false on every
-- attempt for that workspace+op tuple).
--
-- ─── New design ───
--
-- A small public.api_lease_locks table acts as the lock state. A lease is
-- a (scope text PRIMARY KEY, acquired_at timestamptz) row. Acquire = INSERT
-- ON CONFLICT DO NOTHING. Release = DELETE. PostgREST routing is now
-- irrelevant — every call operates on the same shared table regardless of
-- which backend handles it.
--
-- TTL recovery: if the worker crashes or Vercel kills the function before
-- release, the lease sits there until the next acquire attempt notices
-- acquired_at < now() - ttl and takes it over. Default ttl is 360s
-- (6 minutes), comfortably wider than the 280s max LLM call.
--
-- ─── Security ───
--
-- The functions are SECURITY DEFINER so they can write to api_lease_locks
-- regardless of caller role; the table itself is RLS-enabled with NO
-- policies so direct PostgREST access by `authenticated` is blocked. EXECUTE
-- on the functions is revoked from PUBLIC and authenticated, granted only
-- to service_role — the only legitimate caller is server-side route code
-- that already authenticated the user.
--
-- The old session-scoped advisory_lock wrappers are dropped at the end so
-- no foot-gun remains for future contributors.
-- ============================================

-- ─── Table ───

CREATE TABLE IF NOT EXISTS public.api_lease_locks (
  scope text PRIMARY KEY,
  acquired_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.api_lease_locks IS
  'Row-level lease table backing withAdvisoryLock in src/lib/api/advisory-lock.ts. '
  'One row per held lease. acquire = INSERT ON CONFLICT DO NOTHING via '
  'try_acquire_api_lease(scope, ttl_seconds). release = DELETE via '
  'release_api_lease(scope). Survives PostgREST connection-pool routing '
  '(the bug that motivated migrating off pg_try_advisory_lock). Stale leases '
  'auto-recover via the ttl_seconds takeover path inside try_acquire_api_lease.';

COMMENT ON COLUMN public.api_lease_locks.scope IS
  'Opaque lease key — typically stringified output of hashLockKey() from '
  'src/lib/api/advisory-lock.ts. PRIMARY KEY enforces "at most one holder '
  'per scope".';

COMMENT ON COLUMN public.api_lease_locks.acquired_at IS
  'Wall-clock acquire time. Used by try_acquire_api_lease for stale-lease '
  'takeover when the prior holder did not call release_api_lease (worker '
  'crash, Vercel function kill mid-flight).';

-- RLS with no policies → no direct authenticated access. service_role
-- bypasses RLS automatically; SECURITY DEFINER functions below run as
-- their owner so they can write here regardless of caller.
ALTER TABLE public.api_lease_locks ENABLE ROW LEVEL SECURITY;

-- ─── try_acquire_api_lease(p_scope, p_ttl_seconds) ───

CREATE OR REPLACE FUNCTION public.try_acquire_api_lease(
  p_scope text,
  p_ttl_seconds int DEFAULT 360
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted_count int;
BEGIN
  -- Stale-lease takeover: delete any existing row whose acquired_at is
  -- older than the ttl. This auto-recovers from worker crashes / Vercel
  -- function kills that skipped release_api_lease.
  DELETE FROM public.api_lease_locks
   WHERE scope = p_scope
     AND acquired_at < now() - make_interval(secs => p_ttl_seconds);

  -- Try clean acquire.
  INSERT INTO public.api_lease_locks (scope, acquired_at)
  VALUES (p_scope, now())
  ON CONFLICT (scope) DO NOTHING;

  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  RETURN v_inserted_count > 0;
END;
$$;

COMMENT ON FUNCTION public.try_acquire_api_lease(text, int) IS
  'Try to acquire a row-level lease on the given scope. Returns true if '
  'acquired (this caller now holds it), false if already held by another '
  'caller within the ttl window. Stale leases (acquired_at < now() - ttl) '
  'are taken over automatically. Default ttl is 360s. Released via '
  'release_api_lease. Replaces the session-scoped advisory_lock RPCs that '
  'broke under PostgREST connection pooling.';

-- ─── release_api_lease(p_scope) ───

CREATE OR REPLACE FUNCTION public.release_api_lease(p_scope text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_count int;
BEGIN
  DELETE FROM public.api_lease_locks WHERE scope = p_scope;
  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count > 0;
END;
$$;

COMMENT ON FUNCTION public.release_api_lease(text) IS
  'Release the lease for the given scope. Returns true if a row was '
  'deleted, false if the scope had no active lease (stale-recovered, or '
  'caller buggy — non-fatal so the call stays safe inside finally blocks).';

-- ─── Permissions ───

REVOKE ALL ON FUNCTION public.try_acquire_api_lease(text, int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.release_api_lease(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.try_acquire_api_lease(text, int) FROM authenticated;
REVOKE ALL ON FUNCTION public.release_api_lease(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.try_acquire_api_lease(text, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_api_lease(text) TO service_role;

-- ─── Drop the old session-scoped wrappers ───
--
-- Removing the broken primitive so a future contributor can't accidentally
-- re-use it. The TS helper in src/lib/api/advisory-lock.ts is rewritten in
-- this same PR to call the new lease RPCs.

DROP FUNCTION IF EXISTS public.try_advisory_lock(bigint);
DROP FUNCTION IF EXISTS public.advisory_unlock(bigint);
