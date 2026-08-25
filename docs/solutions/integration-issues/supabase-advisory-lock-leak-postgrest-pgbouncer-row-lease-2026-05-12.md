---
title: Supabase advisory locks leak through PostgREST/PgBouncer — replace with row-level lease
date: 2026-05-12
last_updated: 2026-07-14
category: integration-issues
module: src/lib/api/advisory-lock.ts
problem_type: integration_issue
component: database
symptoms:
  - Generate-* routes (editorial-guideline, interview, master-lens, sample-lens) return 409 in-progress even when the workspace has zero active runs
  - Frequency starts at ~1 false 409 per workspace per week, compounds to multiple per day after 2-3 weeks of steady staff use
  - pg_advisory_unlock RPC return value is false but no error surfaces to the caller
  - Unit tests pass cleanly because mocked .rpc() calls return whatever the test sets up — the regression is invisible in any mock-based or single-connection-dev environment
  - Restarting the affected route or Vercel function does not clear the 409s; only PgBouncer/backend recycle does
root_cause: wrong_api
resolution_type: migration
severity: high
related_components:
  - service_object
  - background_job
tags:
  - supabase
  - postgrest
  - pgbouncer
  - advisory-lock
  - connection-pool
  - concurrency
  - rpc
  - lease
---

# Supabase advisory locks leak through PostgREST/PgBouncer — replace with row-level lease

## Problem

Generate routes return HTTP 409 `{ error: "in progress" }` for workspaces with nothing actually running, growing more frequent over weeks until staff can't trigger Generate at all. If you used `pg_advisory_lock` / `pg_advisory_unlock` (or `pg_try_advisory_lock`) over Supabase JS `.rpc()` to serialize work, **suspect leaked session-scoped locks under PostgREST/PgBouncer pool routing** — the acquire and release calls land on different pooled backends, so the release silently no-ops and the lock persists on the original backend until that backend recycles.

## Symptoms

- `POST /api/.../generate-*` returns 409 with `{ error: "in progress" }` even when the workspace has zero active runs (verifiable via `SELECT * FROM agent_tasks WHERE status = 'running'` — empty).
- Frequency starts at ~1 false 409/week per workspace, compounds to multiple per day after 2-3 weeks of steady use. Pattern resets after a Supabase restart or PgBouncer pool churn.
- `pg_advisory_unlock(...)` calls return `false` (visible if you log the return value — most code discards it). `pg_locks` shows `locktype = 'advisory'` rows with no corresponding running query.
- Unit tests pass cleanly — the regression is invisible in any environment that mocks `.rpc()` or runs against a single non-pooled Postgres connection (local dev with a direct connection string).
- Restarting the affected route, the Vercel function, or the user's browser does **not** clear the 409s — the lock lives in the pooled Postgres backend, not in app state.

## What Didn't Work

**Original implementation — `pg_try_advisory_lock` + `pg_advisory_unlock` wrappers (PR #222 B4 batch).** Looked correct in isolation: advisory lock keyed on `hashLockKey(workspace, op)`, acquire RPC, run work, release RPC in a `finally` block. Failed in production because `pg_advisory_lock` is **session-scoped** and Supabase JS `.rpc()` calls go through PostgREST (and PgBouncer in prod) which has no session affinity between separate `.rpc()` invocations — acquire on backend A, release on backend B, release returns `false` silently, lock persists.

**Unit tests with mocked RPCs.** Tests asserted "lock RPC fires → work fn runs → unlock RPC fires" in order. All green. Mocks can't model PostgREST routing — they always cleanly return what the test sets up. The test pattern itself was a gap: mocking the RPC name validates call ordering, not transport semantics.

**`pg_try_advisory_xact_lock` (the red herring).** The original commit message cited the transaction-scoped variant. Switching to it doesn't fix the bug — it makes it worse. Transaction-scoped locks auto-release at the END of the acquire RPC's transaction, which is BEFORE the JS-side LLM call even starts. The lock would be released before `work()` runs, providing zero serialization.

**Combine acquire + work + release in one SQL function.** Doesn't work — `work()` is a 280s LLM call in JavaScript via OpenRouter. You can't move it into Postgres without rewriting the entire generate pipeline.

**LISTEN/NOTIFY-based coordination.** Significant complexity for no gain over a row lease, and the listener-vs-PostgREST routing problem reappears.

**External lock service (Redis, etc.).** Out of scope — introduces new infra, new failure modes, new ops burden. Not justified for a low-volume serialization primitive.

**First-pass autofix ce-code-review.** Did not flag the failure mode. The reviewer correctly identified that the lock would protect against double-click and approved the pattern — it wasn't looking at transport-layer semantics. The bug only surfaced under multi-persona review (reliability + adversarial + correctness reviewers converging from different framings).

## Solution

Replace the session-scoped advisory primitive with a **row-level lease** backed by a shared table that any backend can observe and mutate. Acquire is `INSERT ON CONFLICT DO NOTHING` after stale-takeover. Release is `DELETE`. PostgREST routing becomes irrelevant because every call hits the same shared row regardless of which backend handles it.

```sql
-- Migration: supabase/migrations/20260513_replace_advisory_lock_with_lease.sql

CREATE TABLE IF NOT EXISTS public.api_lease_locks (
  scope text PRIMARY KEY,
  acquired_at timestamptz NOT NULL DEFAULT now()
);

-- RLS-enabled with NO policies → direct authenticated-role access blocked.
-- The SECURITY DEFINER functions below are the only gateway.
ALTER TABLE public.api_lease_locks ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.try_acquire_api_lease(
  p_scope text,
  p_ttl_seconds int DEFAULT 360
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inserted_count int;
BEGIN
  -- Stale-takeover: clear any lease past its TTL.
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

CREATE OR REPLACE FUNCTION public.release_api_lease(p_scope text)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_deleted_count int;
BEGIN
  DELETE FROM public.api_lease_locks WHERE scope = p_scope;
  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count > 0;
END;
$$;

-- Tight permissions: service_role only.
REVOKE ALL ON FUNCTION public.try_acquire_api_lease(text, int) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.release_api_lease(text)          FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.try_acquire_api_lease(text, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_api_lease(text)          TO service_role;

-- Drop the broken primitive so future contributors can't reuse it.
DROP FUNCTION IF EXISTS public.try_advisory_lock(bigint);
DROP FUNCTION IF EXISTS public.advisory_unlock(bigint);
```

The TypeScript helper keeps its signature so route call sites don't change:

```ts
// src/lib/api/advisory-lock.ts

const LEASE_TTL_SECONDS = 360 // > 280s max LLM call

export async function withAdvisoryLock<T>(
  client: SupabaseClient,
  key: number,            // from hashLockKey(scope) — still useful for keying
  work: () => Promise<T>,
): Promise<{ acquired: true; result: T } | { acquired: false }> {
  const scope = String(key)

  const { data: acquired, error: tryErr } = await client.rpc(
    'try_acquire_api_lease',
    { p_scope: scope, p_ttl_seconds: LEASE_TTL_SECONDS },
  )
  if (tryErr || acquired !== true) return { acquired: false }

  try {
    const result = await work()
    return { acquired: true, result }
  } finally {
    // Best-effort. If this RPC drops, the TTL takeover recovers in <360s.
    await client.rpc('release_api_lease', { p_scope: scope })
  }
}
```

All 6 generate route call sites (`editorial-guideline/generate`, `editorial-guideline/[id]/extract-from-transcript`, `editorial-guideline/[id]/generate-questions`, `interview/generate-questions`, `master-lens/generate`, `sample-lens/generate`) needed zero changes — the public API of `withAdvisoryLock` is preserved.

## Why This Works

**Session-scoped locks fail under PostgREST routing** because acquire and release are independent HTTP requests, each routed through PgBouncer to whatever backend is free. `pg_advisory_unlock` only succeeds when called on the same backend that holds the lock — when it lands elsewhere, it returns `false` and the original backend's lock leaks until that backend recycles (minutes to hours under steady traffic; **idle backends never recycle**, so leaks compound monotonically).

**Row-lease is correct** because the table is shared state visible to every backend. Acquire is `DELETE-if-stale` + `INSERT ON CONFLICT DO NOTHING` — both atomic operations against the PRIMARY KEY. There's exactly one row per scope at any moment; whichever backend wins the INSERT holds the lease. Release is a `DELETE` that any backend can perform because it targets a row, not a backend.

**TTL is the safety net**, not the primary mechanism. Set to 360s — wider than the 280s max LLM call so a healthy in-flight run is never falsely taken over. If the release RPC drops on the floor (Vercel function killed, network blip, worker crash, deploy mid-flight), the next acquire after 360s reclaims the scope via the stale-DELETE. There is no permanent leak path.

**Dropping the old RPCs matters** because they look fine in isolation — a future contributor reading the schema would reasonably reach for `try_advisory_lock` for a similar use case. Removing them turns the foot-gun into a compile-time-ish error: the function literally doesn't exist.

**SECURITY DEFINER + RLS-with-no-policies** means only the service role can mutate leases; user-token Supabase calls can't poke the lock table directly.

## Prevention

1. **CLAUDE.md gotcha (added).** Explicit forbid: *"Long-running generate routes use `withAdvisoryLock(client, hashLockKey(scope), work)` from `src/lib/api/advisory-lock.ts`. The underlying primitive is a row-level lease on `api_lease_locks` (PostgREST-pool-safe), NOT `pg_advisory_lock` (session-scoped, leaks under PgBouncer). 360s TTL auto-recovers from worker crashes. Do NOT re-add session-scoped advisory locks even 'for low-cost serialization' — the original implementation in `20260512_create_advisory_lock_rpcs.sql` leaked locks until backend recycle."*

2. **Drop, don't deprecate.** Removing `try_advisory_lock(bigint)` / `advisory_unlock(bigint)` from the schema prevents resurrection by autocomplete, by AI agents reading older code, or by a future contributor following the "obvious" pattern. Comments in deprecated functions get ignored; missing functions throw immediately.

3. **Verify-over-transport rule for any new coordination primitive.** Before shipping anything coordination-related through Supabase JS, write an integration test (not a mock) that exercises acquire-on-one-connection + release-on-another. If both must be the same backend, the primitive is wrong for this transport. Generalizes to: any Postgres feature whose contract includes "same session" / "same backend" / "same transaction" cannot be used across separate `.rpc()` calls.

4. **Best-effort release in JSDoc.** The helper documents that `finally` release is best-effort and TTL recovers leaks. Callsites can't accidentally rely on guaranteed-release semantics that don't exist.

5. **TTL design rule.** TTL must exceed the worst-case work duration by a comfortable margin (here: 360s vs 280s LLM cap). If work duration can grow, raise TTL or split the work — never let `TTL < max(work)` ship, or healthy runs get yanked mid-flight.

6. **Prefer in-row CAS when possible.** For races where the critical section is a single status transition (e.g. `processing → downloading`), use a CAS UPDATE on the work row instead of a separate lock primitive. See cross-references below. An external lock is correct here because the critical section spans the whole 280s generate flow, not a single transition.

7. **Multi-persona review for concurrency code.** This bug survived single-agent autofix review and only surfaced when reliability, adversarial, and correctness reviewers ran independently and converged. Concurrency primitives, transport-layer assumptions, and silent failure modes should default to multi-agent review.

## Related Issues

- [`docs/solutions/code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md`](../code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md) — Originating context. The B4 batch in PR #222 introduced `withAdvisoryLock`/`hashLockKey` as the reliability fix for double-click on 280s LLM calls. This doc is the direct follow-up that proves B4's primitive was broken at the transport layer and supersedes it.
- [`docs/solutions/logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md`](../logic-errors/webhook-poll-race-cas-idempotency-downloading-status.md) — Sibling pattern. For completion races where the critical section is one status transition, prefer in-row CAS over an external lock. We use an external lease here because the critical section spans the whole 280s generate flow.
- [`docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`](./byteplus-webhook-polling-race-condition-cas-idempotency.md) — Same CAS-on-row pattern applied to the BytePlus webhook/polling race. Cross-link for the broader CAS-as-alternative-to-locks lesson.
- [`docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — Atomic RPCs (e.g. `deduct_credits`) are the right pattern when the whole critical section fits in ONE call. They fail when the critical section straddles two `.rpc()` calls (acquire+release) — which is why this lock had to become a TTL-leased row.
- [`docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md`](../security-issues/ai-video-api-concurrency-rate-limiting.md) — A prior decision deferred a TOCTOU race with the note "advisory lock would fix it but is YAGNI." This doc validates that decision — even shipping the advisory lock wouldn't have fixed it over PostgREST. The "advisory lock as escape hatch" framing in that doc should be updated to clarify that naive `try_advisory_lock` + `advisory_unlock` via two `.rpc()` calls is broken; only a single-RPC stored-procedure pattern would work.
- [`docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`](../database-issues/supabase-check-constraint-missing-cas-status.md) — Precedent for adding migration-tracked CHECK constraint values when introducing intermediate claim states. Relevant if the lease table ever grows status/held-by columns.
- [`docs/solutions/security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — Sister finding from the same PR #222 multi-agent review session. The `try_acquire_api_lease` / `release_api_lease` functions in this doc shipped with `REVOKE FROM PUBLIC, authenticated; GRANT TO service_role` — which **omits `anon`**, and on Supabase `ALTER DEFAULT PRIVILEGES` grants `anon` EXECUTE by default. A 2026-06-19 probe found both lease functions `anon`-executable on prod as a result.
  **✅ Resolved (2026-06-23, issue #270). Re-verified 2026-07-14: both lease functions are `service_role`-only.** The rule stands for any new lease/RPC function — always `REVOKE ... FROM PUBLIC, anon, authenticated`, all three, and re-issue it after any `CREATE OR REPLACE`. See [`../security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../security-issues/supabase-default-privileges-revoke-public-insufficient.md).
- [`docs/solutions/database-issues/supabase-migration-alphabetical-ordering-fk-replay-fix-2026-05-12.md`](../database-issues/supabase-migration-alphabetical-ordering-fk-replay-fix-2026-05-12.md) — Sister finding from the same review pass. Different failure surface (migration filename lex-ordering vs PostgREST pool routing), same theme: a production-only verification path (MCP-applied migrations, mocks, dev reusing existing state) hid the failure; the bug only surfaced under a replay path nobody had exercised. Both findings argue for routine fresh-replay testing in CI.
- PR #222 (merged commit `27dc5d8a`): original B4 introduction of advisory locks; B9 fix replacing with row-lease.
