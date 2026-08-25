---
title: Supabase row-lease migration shipped in code but never applied to prod — every Clients generate route 409s
date: 2026-05-12
category: integration-issues
module: src/lib/api/advisory-lock.ts
problem_type: integration_issue
component:
  - src/lib/api/advisory-lock.ts
  - supabase/migrations-archive/20260513_replace_advisory_lock_with_lease.sql
  - Clients section (sample-lens, master-lens, editorial-guideline generate routes)
related_features:
  - clients-section
  - advisory-locks
related_solutions:
  - integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md
symptoms:
  - "`POST /api/clients/[workspaceId]/sample-lens/generate` returns 409 `{ error: \"generate_in_progress\" }` on the very first click after a fresh page load"
  - "Production logs show `[advisory-lock] try_acquire_api_lease RPC failed; treating as not-acquired` immediately preceding every 409"
  - "Every Clients-section generate route (sample-lens, master-lens, editorial-guideline) is broken simultaneously — symptom is too widespread to be a real in-flight conflict"
  - "Probing the RPC directly via curl + service-role key returns PGRST202 `Could not find the function public.try_acquire_api_lease(p_scope, p_ttl_seconds)`"
  - "The old session-scoped `try_advisory_lock(bigint)` RPC is still present and returns `true` — the new code never calls it"
root_cause: incomplete_setup
resolution_type: migration
severity: high
tags:
  - supabase
  - migrations
  - deployment-drift
  - advisory-lock
  - row-lease
  - postgrest
  - production-bug
---

# Supabase row-lease migration shipped in code but never applied to prod

## Problem

`POST /api/clients/[workspaceId]/sample-lens/generate` returns HTTP 409 `{ error: "generate_in_progress" }` on the very first click, before any concurrent operation could possibly exist. Every other Clients-section generate route is identically broken. The cause is not a concurrency bug — the new row-lease primitive's RPC and table simply never got created on production, so the helper's defensive RPC-failure path treats every acquire attempt as "lock held by someone else."

## Symptoms

- 409 on first click, no concurrent activity. Frequency = 100% of attempts, on every workspace.
- Production runtime log line: `[advisory-lock] try_acquire_api_lease RPC failed; treating as not-acquired` followed immediately by the route's 409 response.
- Vercel deployment is green; the TS code references `try_acquire_api_lease` with no compilation issue (it's a `.rpc()` string).
- The migration file `supabase/migrations/20260513_replace_advisory_lock_with_lease.sql` exists in the repo and was committed weeks ago, but `mcp__supabase__list_migrations` shows the most recent applied migration is the prior one (`20260511174921_create_advisory_lock_rpcs`). (It now lives at `supabase/migrations-archive/20260513_replace_advisory_lock_with_lease.sql` — the 2026-07-14 baseline recapture absorbed it.)
- Service-role probe via curl confirms: `api_lease_locks` table missing (PGRST205), `try_acquire_api_lease` RPC missing (PGRST202), legacy `try_advisory_lock(bigint)` still present.

## What Didn't Work

- **Hard-refreshing the browser**: the bug is server-side, so a fresh page load reproduces it identically.
- **Waiting 360s+ for the "stale lease takeover" path**: presupposes the table exists. It doesn't. Takeover never engages.
- **Checking the in-repo migration file**: it's correct and well-formed. Reading the file proves the *intent* but says nothing about *prod state*. The diagnostic gap is between code and runtime.
- **Restarting Vercel functions / redeploying**: only redeploys the JS bundle; never reaches the Supabase migration runner.

## Solution

Apply the missing migration directly to production via the Supabase MCP:

```javascript
mcp__supabase__apply_migration({
  name: 'replace_advisory_lock_with_lease',
  query: '<contents of 20260513_replace_advisory_lock_with_lease.sql>'
})
```

Then verify end-to-end with a live acquire/release round-trip in the same Supabase session:

```sql
SELECT
  to_regclass('public.api_lease_locks') IS NOT NULL                    AS table_exists,
  to_regprocedure('public.try_acquire_api_lease(text,int)') IS NOT NULL AS try_acquire_exists,
  to_regprocedure('public.release_api_lease(text)') IS NOT NULL         AS release_exists,
  to_regprocedure('public.try_advisory_lock(bigint)') IS NULL           AS old_dropped,
  public.try_acquire_api_lease('verify-probe-zzz', 360)                 AS acquire_ok,
  public.release_api_lease('verify-probe-zzz')                          AS release_ok;
```

All six columns must return `true`. The acquire/release round-trip in the same statement proves the *lease logic* works end to end (the original motivation for the row-lease design — see the sibling doc on the PgBouncer leak). It does **not** prove PostgREST can route to the function: this statement runs inside a SQL session and never touches PostgREST's schema cache, which is maintained separately and can lag the catalog. Only a REST round-trip settles that — see the curl probe under Diagnostic Technique.

## Why This Works

`withAdvisoryLock()` in `src/lib/api/advisory-lock.ts` makes a safety-first decision when the acquire RPC fails:

```ts
const { data: acquired, error: tryErr } = await client.rpc(
  'try_acquire_api_lease',
  { p_scope: scope, p_ttl_seconds: LEASE_TTL_SECONDS },
)
if (tryErr) {
  console.error(
    '[advisory-lock] try_acquire_api_lease RPC failed; treating as not-acquired',
    tryErr,
  )
  return { acquired: false }    // → route maps to 409
}
```

Better to return 409 than to run unprotected. That defensive policy is correct *under the assumption that the RPC exists and can fail transiently*. When the RPC has **never existed**, every attempt is a 100% failure, and the policy makes the route permanently unreachable. Applying the migration restores the assumed-true precondition.

## Prevention

- **Verify migration deployment BEFORE merging schema changes.** Push to `main` auto-deploys to Vercel, so verifying after the merge means verifying after the outage has started — which is how this very incident happened. Before merging any PR that adds `src/lib/.../*.ts` references to a new Supabase RPC, table or column, run a one-liner curl probe against `${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${rpc_name}` (or `/rest/v1/<table>?select=<new_column>&limit=1`) and read the status code. PGRST202 / a 400 means the migration isn't live yet, regardless of what `git log` or the merged PR says.
- **Treat `migration-file-in-repo` and `migration-applied-to-prod` as separate facts.** This codebase has no CI hook that auto-applies Supabase migrations on merge to `main`. Vercel deploys the app; nothing deploys the schema. Reading the migration file confirms intent, not state.
- **Add a verification step to the row-lease helper's PR description checklist.** The sibling doc `supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md` covers the design; it should reference this doc under Prevention so future contributors don't ship the helper rewrite without confirming the migration ran. (Added 2026-05-12.)
- **Make the diagnostic technique automatic.** A 10-line health endpoint that probes each critical RPC at boot would convert this class of bug from "user files a ticket" to "Vercel health check fails." Worth doing if more RPC-dependent helpers land.

## Diagnostic Technique (reusable)

For any "TS code references a Supabase RPC, prod errors with vague 'failed'" symptom:

1. **Probe the RPC directly** with the service-role key:
   ```bash
   curl -X POST "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/rpc/<rpc_name>" \
     -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
     -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
     -H "Content-Type: application/json" \
     -d '{"<param>":"<value>"}'
   ```
   PGRST202 = function missing. PGRST205 = table missing. **HTTP 400 on a `?select=` naming a new column = that column is not in PostgREST's schema cache** — the whole read fails, wholesale; you do not get the other columns back with the missing one as `null`. 200 with `false` = function exists but logic returned false (real conflict, not deploy gap).

2. **Cross-check `mcp__supabase__list_migrations`** against the repo's `supabase/migrations/` directory. Any file in the repo whose version isn't in the list never ran.

3. **Look at the failing helper's error path.** Defensive "treat infra failure as conflict" patterns convert deploy gaps into believable concurrency complaints — read the source before chasing concurrency theories.

## Related Issues

- [supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md](./supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md) — the design-level writeup for the row-lease primitive. This doc explains how to deploy it correctly; that doc explains why it exists in the first place.
- `docs/solutions/database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md` — adjacent: applied-but-not-tracked. Same class of "deployed state ≠ repo state" drift, mirror failure mode.
- `docs/solutions/integration-issues/env-var-naming-mismatch-vercel-drift.md` — sibling pattern: TS references a runtime resource the deploy didn't provision.
