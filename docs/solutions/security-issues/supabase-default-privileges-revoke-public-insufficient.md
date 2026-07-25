---
title: "REVOKE ... FROM PUBLIC is insufficient on Supabase: ALTER DEFAULT PRIVILEGES auto-grants EXECUTE to anon + authenticated"
date: 2026-06-19
last_updated: 2026-07-14
category: security-issues
module: database-migrations
problem_type: security_issue
component: database
symptoms:
  - "A SECURITY DEFINER function stays EXECUTE-able by `anon` and `authenticated` even after its migration runs `REVOKE EXECUTE ... FROM PUBLIC`"
  - "The blanket REVOKE probe reports the function with reason `explicit EXECUTE grant to authenticated/PUBLIC`; its `proacl` shows `anon=X/owner, authenticated=X/owner`"
  - "Pre-existing functions (`deduct_credit`, `refund_credit`, `promote_master_to_definitive`, `replace_current_editorial_guideline_version`) were callable by `authenticated` despite their migrations revoking only from PUBLIC — all fixed 2026-06-23 (issue #270), re-verified clean 2026-07-14"
root_cause: config_error
resolution_type: config_change
severity: critical
related_components:
  - authentication
  - database
tags:
  - security-definer
  - postgres-grants
  - supabase
  - default-privileges
  - revoke
---

# REVOKE ... FROM PUBLIC is insufficient on Supabase

## Problem

On a Supabase project, `REVOKE EXECUTE ON FUNCTION fn() FROM PUBLIC` does **not** lock down a `SECURITY DEFINER` function. The function remains directly callable over PostgREST (`/rest/v1/rpc/fn`) by the `anon` and `authenticated` roles, because Supabase auto-grants those roles `EXECUTE` on every newly-created function via `ALTER DEFAULT PRIVILEGES` — and a `FROM PUBLIC` revoke does not touch those explicit role grants. For a `SECURITY DEFINER` routine that takes a caller-supplied identity (`p_user_id`, `p_publisher_id`) or performs a privilege-escalated write, that is a privilege-escalation primitive (the `sec-new-01` class).

## Symptoms

- A migration ran `REVOKE EXECUTE ... FROM PUBLIC; GRANT ... TO service_role;`, yet the function is still `authenticated`-executable.
- `scripts/compliance/revoke-probe.sql` flags it with reason `explicit EXECUTE grant to authenticated/PUBLIC`, and a direct ACL read shows:
  ```
  proname                | execute_grantees
  -----------------------+--------------------------------------------
  enforce_regulated_..   | postgres,anon,authenticated,service_role   ← anon + authenticated still present
  ```
- `get_advisors(security)` raises `anon_security_definer_function_executable` / `authenticated_security_definer_function_executable` for the function.

## What Didn't Work

- **`REVOKE EXECUTE ... FROM PUBLIC` alone** (the form most Postgres docs and several of this repo's older migrations use). It only removes the `PUBLIC` pseudo-role grant. Supabase's `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role` had already attached *explicit* `anon`/`authenticated` grants at `CREATE FUNCTION` time, and those survive a PUBLIC-only revoke.
- The earlier `sec-new-01` rule (2026-05-12) already said "REVOKE … FROM authenticated, PUBLIC" — but it **named** `authenticated` while real migrations only *wrote* `FROM PUBLIC`, and it omitted `anon` entirely. So even code that "followed the rule" by name was still exposed. (session history)
- A first cut of the probe only checked `pg_roles` for a `public` rolname and missed two cases: `proacl IS NULL` (Postgres default = `PUBLIC` has EXECUTE) and an explicit `GRANT ... TO PUBLIC` (which `aclexplode` emits as grantee oid `0`, with no `pg_roles` row).

## Solution

Revoke from **all three** — `PUBLIC`, `anon`, and `authenticated` — and grant only to `service_role`:

```sql
REVOKE EXECUTE ON FUNCTION my_fn(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION my_fn(uuid, jsonb) TO service_role;
```

- Use the **full identity signature** `(arg_types)` so you lock the exact overload.
- For `SECURITY DEFINER` **trigger** functions (return type `trigger`), the revoke is safe: Postgres does **not** check `EXECUTE` when a trigger fires, so the trigger still runs — the revoke only blocks direct `.rpc()` calls.
- Read-only **RLS predicate helpers** (e.g. `is_staff`, `is_workspace_approver`) are the one exception that legitimately keeps `authenticated` EXECUTE — they take no caller identity and perform no writes, and are called *inside* RLS policy expressions.

The corrective migration that established this on the live DB: `supabase/migrations/20260619_005_revoke_compliance_definer_grants.sql`.

### Detection: the corrected blanket probe

`scripts/compliance/revoke-probe.sql` is the CI/audit gate. It must treat `proacl IS NULL` as a failure and detect the PUBLIC pseudo-role (grantee `0`):

```sql
WITH secdef AS (
  SELECT p.oid, p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef = true
)
SELECT proname AS function_name, args,
  CASE WHEN proacl IS NULL THEN 'DEFAULT acl => PUBLIC has EXECUTE (missing REVOKE)'
       ELSE 'explicit EXECUTE grant to authenticated/PUBLIC' END AS reason
FROM secdef
WHERE proname NOT IN ('is_staff', 'is_workspace_approver')   -- read-only RLS predicate helpers
  AND (
    proacl IS NULL                                            -- Postgres default => PUBLIC executable
    OR EXISTS (
      SELECT 1 FROM aclexplode(proacl) acl
      LEFT JOIN pg_roles r ON r.oid = acl.grantee             -- LEFT JOIN: grantee 0 (PUBLIC) has no pg_roles row
      WHERE acl.privilege_type = 'EXECUTE'
        AND (acl.grantee = 0 OR r.rolname IN ('anon', 'authenticated', 'public'))  -- include anon: unauthenticated EXECUTE of a SECURITY DEFINER fn is also wrong
    )
  )
ORDER BY function_name;
```

An empty result is a pass. Run it after migrations in CI (the fresh-replay workflow) and ad-hoc against prod.

## Why This Works

`REVOKE ... FROM PUBLIC` removes exactly one grantee: the `PUBLIC` pseudo-role. Supabase's default privileges add **separate, explicit** grants to the named roles `anon` and `authenticated` whenever a function is created, so those grants are a different channel that a PUBLIC revoke never reaches. Revoking from all three closes both channels; granting only to `service_role` leaves the function callable solely by the app's privileged service client (which is how legitimate paths already call it). The probe's `proacl IS NULL` check covers the orthogonal case where a function was never revoked at all — Postgres's built-in default there is `EXECUTE` to `PUBLIC`, and `aclexplode(NULL)` returns no rows, so a naïve probe would silently pass it.

## Prevention

- **Standard migration footer** for every `SECURITY DEFINER` function: `REVOKE EXECUTE ON FUNCTION name(args) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ... TO service_role;` — never `FROM PUBLIC` alone.
- **Code review check:** the REVOKE must list `PUBLIC, anon, authenticated` (all three), the GRANT only `service_role`. A function taking `p_user_id`/`p_publisher_id` is a red flag — caller identity must be re-asserted in the function body (or the function kept service-role-only and the app passing the server-resolved `auth.getUser()` uid), never trusted from the parameter alone.
- **Keep the probe in CI** (`scripts/compliance/revoke-probe.sql`) so a forgotten/incomplete revoke is caught on every migration PR; it handles all three vectors (`proacl IS NULL`, PUBLIC pseudo-role, explicit anon/authenticated).
- **Trigger functions:** add a comment that the REVOKE is safe (triggers don't check EXECUTE) so a future editor doesn't "fix" it back.
- **`get_advisors(security)`** independently flags `*_security_definer_function_executable` — cross-check after DDL.

### Pre-existing offenders surfaced — ✅ ALL FIXED (issue #270, closed 2026-06-23)

> **Status as of 2026-07-14: prod is clean.** Re-audited against live ACLs: **all 19 `SECURITY DEFINER` functions** in `public` are `service_role`-executable and **zero** are executable by `anon` or `authenticated`. Every function listed below was verified individually.

These four followed the incomplete `FROM PUBLIC`-only pattern and *were* `authenticated`-executable on prod when this doc was written (2026-06-19). Issue #270 — *"[security][P1][pre-existing] Revoke authenticated EXECUTE on legacy SECURITY DEFINER RPCs"* — tracked the sweep and closed on 2026-06-23:

| Function | Was the risk | Now |
|---|---|---|
| `deduct_credit`, `refund_credit` | takes `p_publisher_id` → credit forgery if called directly | ✅ service_role only |
| `promote_master_to_definitive` | takes `p_user_id` → audit-attribution forgery | ✅ service_role only |
| `replace_current_editorial_guideline_version` | privilege-escalated write | ✅ service_role only |

**The rule above is unchanged and still load-bearing** — this section records that the *specific* backlog it named is closed, not that the mechanism went away. `ALTER DEFAULT PRIVILEGES` still auto-grants `anon`/`authenticated` on every new function, so any of these can regress the moment someone re-creates one without re-issuing the revoke. Keep `scripts/compliance/revoke-probe.sql` in CI.

> 🔬 **Correction (2026-07-25, PR #442).** This paragraph used to add that "`CREATE OR REPLACE` still silently re-applies those grants." **It does not.** Measured on PG17 and confirmed against prod `proacl`:
>
> | redefinition | `anon` afterwards |
> |---|---|
> | `CREATE FUNCTION` (new object) | **true** — default privileges attach |
> | `CREATE OR REPLACE` of an EXISTING function | **false** — the existing ACL is preserved |
> | `DROP` + `CREATE` (i.e. a signature change) | **true** — a new object, so they attach again |
>
> `ALTER DEFAULT PRIVILEGES` fires on object *creation*; a replace reuses the same OID and keeps its ACL. So the auto-grant hazard is real for a fresh `CREATE` and for the `DROP`+`CREATE` a signature change implies — but a plain replace does not re-open anything on its own.
>
> So whatever re-opened `promote_master_to_definitive` on 2026-06-19, it was **not** a bare replace. What those migrations do carry is an ordinary explicit grant: both `20260511_create_promote_master_to_definitive_fn.sql:156` and `20260512_promote_master_to_definitive_require_am.sql:164` end with `GRANT EXECUTE ... TO authenticated`, because `20260512` copied `20260511`'s body forward with the grant included. Re-running either after `20260513`'s revoke re-grants it outright.
>
> That is a live hazard, but stop short of calling it the cause: ordered once-only migration application would not re-run those files, and the actual 2026-06-19 trigger was never recovered. The durable lesson is where to look — grep a migration body for a literal `GRANT ... TO authenticated` carried along in a copy, rather than treating the `CREATE OR REPLACE` above it as the hazard. Keep writing the revoke footer regardless: it is idempotent, it covers the signature-change row, and it makes a file safe against a database where the function does not yet exist.

*(Verified 2026-07-14 while building the schema baseline — see [`../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md`](../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md), which reproduces this footgun in a real-Postgres harness so a test can enforce the rule instead of a probe script alone.)*

## Related Issues

- [`security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](./security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — the specific `sec-new-01` exploit that motivated the general rule. Its Rule 1 revokes `FROM PUBLIC, authenticated` but **omits `anon`** and, more importantly, real migrations only wrote `FROM PUBLIC` — this doc is the corrected, general mechanism.
- [`../architecture-issues/credit-based-billing-ai-video-generation.md`](../architecture-issues/credit-based-billing-ai-video-generation.md) — documents `REVOKE EXECUTE FROM PUBLIC` + `GRANT TO service_role` as the *correct* pattern; that is **insufficient** on its own (`anon`/`authenticated` retain their default-privilege grant). Its `deduct_credit` / `refund_credit` functions **were** prod offenders and are **now fixed** (verified 2026-07-14).
- [`../architecture-decisions/atomic-credit-system-with-postgres-functions.md`](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — the foundational credit-function convention; the same correction applies to any function it inspires.
- [`../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md) — its `try_acquire_api_lease` / `release_api_lease` shipped with a revoke that omitted `anon`. **Both are now `service_role`-only** (verified 2026-07-14).
- [`../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md`](../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md) — the verified schema baseline **deliberately reproduces this footgun**, so a real-Postgres test can assert a function is un-executable as `authenticated` instead of relying on a probe script. Strip the `ALTER DEFAULT PRIVILEGES` lines from that baseline and such a test would pass locally and fail in prod.
- First clean use of the corrected pattern: `supabase/migrations/20260619_001_create_compliance_workspace_foundation.sql`; corrective sweep: `supabase/migrations/20260619_005_revoke_compliance_definer_grants.sql`.
