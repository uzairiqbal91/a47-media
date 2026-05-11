-- ============================================
-- Advisory-lock RPC wrappers for in-flight generate-route locks (B4 / rel-003).
-- Date: 2026-05-12
-- Plan: code-review residuals B4 / rel-003 (P1)
--
-- Five generate-* routes in src/app/api/clients/[workspaceId]/... call into
-- long-running (60-280s) LLM orchestrators and then write a new versions
-- row. A double-click (or a network retry) can launch two concurrent runs
-- that both succeed past the LLM step and then race to insert — one wins,
-- one loses to a 23505 UNIQUE collision on `is_current` partial index. The
-- losing run burned 280s of tokens for nothing AND the AM sees a transient
-- "duplicate version" UI state.
--
-- Fix: an advisory lock keyed on (workspace_id, route_name) wraps each
-- generate route. The route layer hashes the (workspaceId, op) string into
-- a bigint and acquires the lock via `try_advisory_lock` BEFORE the LLM
-- call. If the lock is held by another in-flight invocation, the second
-- call returns 409 `{error: 'generate_in_progress'}` without spending
-- tokens. The lock is released in a `finally` block — leak on LLM error
-- would block the next generate until session disconnect or DB restart.
--
-- These RPCs are thin wrappers because Supabase JS rpc(...) cannot call
-- the built-in functions directly (only schema-public functions are
-- exposed via PostgREST). Both wrappers are SECURITY INVOKER — the caller
-- (service_role from createServiceClient) already has sufficient
-- privileges; SECURITY DEFINER would broaden the attack surface without
-- benefit.
--
-- The lock key is a positive bigint (hash output). Collision risk: two
-- workspaces could hash to the same key, briefly serialising their
-- generate calls. With ~10k workspaces and a 64-bit hash that's
-- negligible — much better than the alternative (no lock at all). v1
-- accepts the trade-off; v2 could namespace by route prefix if needed.
-- ============================================

-- ─── try_advisory_lock(key bigint) ───
-- Returns true if the lock was acquired, false otherwise. Session-scoped:
-- the lock persists until pg_advisory_unlock or session close.
CREATE OR REPLACE FUNCTION public.try_advisory_lock(key bigint)
RETURNS boolean
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  SELECT pg_try_advisory_lock(key)
$$;

-- ─── advisory_unlock(key bigint) ───
-- Returns true if the lock was released, false if the session did not
-- hold the lock (caller bug, but non-fatal — we just want the unlock to
-- be best-effort in `finally` blocks).
CREATE OR REPLACE FUNCTION public.advisory_unlock(key bigint)
RETURNS boolean
LANGUAGE sql
VOLATILE
SET search_path = public
AS $$
  SELECT pg_advisory_unlock(key)
$$;

COMMENT ON FUNCTION public.try_advisory_lock(bigint) IS
  'Thin RPC wrapper around pg_try_advisory_lock. Used by generate-* routes '
  'to serialise concurrent runs per (workspace, op). Released by '
  'advisory_unlock or session close. See src/lib/api/advisory-lock.ts.';

COMMENT ON FUNCTION public.advisory_unlock(bigint) IS
  'Thin RPC wrapper around pg_advisory_unlock. Paired with try_advisory_lock. '
  'Returns false (non-fatal) if the session did not hold the lock — keeps '
  'the call safe inside finally blocks.';
