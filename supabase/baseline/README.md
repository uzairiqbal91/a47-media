# Schema baseline — for the integration-test harness (U7)

**Status: generated and VERIFIED against a clean Postgres 17 on 2026-07-14.** Restores with zero errors and reproduces production's `public` schema exactly.

---

## Why this exists

`supabase/migrations/` holds ~130 incremental deltas and **no baseline**. There is no `CREATE TABLE` for `content_outputs`, `runs` or `publishers` anywhere in it. So you cannot build a test database by replaying the migrations — the first `ALTER TABLE` fails on a table that was never created.

That is why the repo has **zero real-Postgres tests** (its own `__tests__/README.md` logs this as known gap `test-009`) and why every Supabase test is a hand-rolled `vi.fn()` chain.

A mock will happily prove a broken CAS claim correct. It cannot prove an RLS policy denies, a `SECURITY DEFINER` grant is revoked, or a paid tool call is claimed exactly once. **The agent-runtime plan depends on all three.**

## The two files, in order

| | |
|---|---|
| `0000_supabase_prelude.sql` | What a bare `postgres:17` lacks: the `anon` / `authenticated` / `service_role` / `supabase_admin` roles, the `auth` and `storage` stubs (**31** FKs point at `auth.users`; **200** `auth.uid()` call sites across **184** policies), and the extensions — **`pgvector` is required**, and `pg_dump` omits extensions when filtering by schema, so they are invisible in the dump below. |
| `0001_public_schema.sql` | `pg_dump --schema-only --no-owner --schema=public` of production. 83 tables, 184 RLS policies, 158 functions, 251 indexes, 37 triggers. |

```bash
psql "$TEST_DB" -v ON_ERROR_STOP=1 -f supabase/baseline/0000_supabase_prelude.sql
psql "$TEST_DB" -v ON_ERROR_STOP=1 -f supabase/baseline/0001_public_schema.sql
```

`__tests__/integration/global-setup.ts` does exactly this on every `npm run test:integration`.

## You must connect **as `postgres`**, not merely create the role

Two separate things, and only the first is obvious:

1. **The role must exist.** The dump's `ALTER DEFAULT PRIVILEGES FOR ROLE postgres` fails with `role "postgres" does not exist` on a Homebrew Postgres, whose superuser is named after the OS user. Docker's `postgres` image happens to ship the role, which is why this was invisible when the baseline was first verified.

2. **The harness must *own and create objects as* that role.** This is the subtle one. `ALTER DEFAULT PRIVILEGES **FOR ROLE postgres**` attaches grants to functions created *by `postgres`* — and to nothing else. Restore the schema as `andreteow` (or any other superuser) and a `CREATE FUNCTION` in a test picks up **no** default grants at all. `REVOKE … FROM PUBLIC` would then *appear* to lock the function down, every security test would pass, and **all of them would be lying** — because in production, where migrations do run as `postgres`, those same functions stay wide open to `anon`.

   A harness that certifies safety it does not have is worse than no harness. So the setup creates `postgres LOGIN SUPERUSER` if absent, makes it the database owner, and connects as it.

## Verified fidelity

Every number below was compared against production, not assumed:

| | Harness | Production |
|---|---|---|
| Tables | 83 | 83 |
| RLS-enabled tables | 83 | 83 |
| RLS policies | 184 | 184 |
| Functions | 158 | 158 |
| **`SECURITY DEFINER` functions** | **19** | **19** |
| Indexes | 251 | 251 |
| Triggers (`public`) | 37 | 37 |

**The function row is itself the proof that the extension line is load-bearing.** The dump contains only **40** `CREATE FUNCTION` statements, and the prelude defines 3 more (in `auth`). Yet the restored `public` schema reports **158** — exactly matching prod. The other ~118 come from `CREATE EXTENSION vector WITH SCHEMA public`, and **they appear nowhere in the dump**. Drop that one line from the prelude and the count silently falls short, every `vector(...)` column fails, and the restore dies with `type public.vector does not exist`.

## The thing that makes this harness honest

**It reproduces the project's default-privilege footgun, and it must keep doing so.**

The dump carries **24 `ALTER DEFAULT PRIVILEGES`** statements. Twelve are `FOR ROLE postgres` — and migrations run *as* `postgres`:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
```

So **every function a migration creates is explicitly granted `EXECUTE` to `anon` and `authenticated` at creation time.** The grants are not inherited from `PUBLIC` — they are attached directly. Which is why `REVOKE EXECUTE ... FROM PUBLIC` does *not* lock a function down on this project, and why `CREATE OR REPLACE` silently re-opens one you previously revoked.

Demonstrated in the harness, 2026-07-14:

```
CREATE FUNCTION ... SECURITY DEFINER;
REVOKE EXECUTE ... FROM PUBLIC;          -- the fix most engineers write
  -> anon          can execute: TRUE     ❌
  -> authenticated can execute: TRUE     ❌

REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ... TO service_role;      -- the mandatory footer
  -> anon          can execute: false    ✅
  -> authenticated can execute: false    ✅
  -> service_role  can execute: TRUE     ✅
```

> **Do NOT "clean up" the dump by stripping those `ALTER DEFAULT PRIVILEGES` lines to avoid creating the `supabase_admin` role.** If you do, the harness stops reproducing the footgun — and a test asserting *"this `SECURITY DEFINER` function is not executable as `authenticated`"* would **pass locally and fail in production.** A harness that certifies safety it does not have is worse than no harness.

Background: `docs/solutions/security-issues/supabase-default-privileges-revoke-public-insufficient.md`, and risk **R-S2** in the agent-runtime plan.

## Current production posture (audited 2026-07-14)

**Clean.** All 19 `SECURITY DEFINER` functions are granted to `service_role` and **zero** are executable by `anon` or `authenticated`. The offenders previously flagged for triage (`deduct_credit`, `refund_credit`, `promote_master_to_definitive`, `replace_current_editorial_guideline_version`) have all been fixed.

The harness exists to keep it that way — every new RPC the agent-runtime plan adds must be asserted un-executable as `authenticated`, against a real connection.

## Regenerating

Needs `SUPABASE_DB_URL` (session-mode pooler, port **5432**, host **`aws-1-…pooler.supabase.com`** — the direct `db.*.supabase.co` host is **IPv6-only** and unreachable from IPv4 egress, which is why the pooler is not a preference but the only route):

```bash
brew install libpq                      # pg_dump; the Supabase CLI needs Docker, this doesn't
pg_dump --schema-only --no-owner --schema=public "$SUPABASE_DB_URL" \
  | sed 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' \
  > supabase/baseline/0001_public_schema.sql
```

The `sed` is load-bearing: `pg_dump` emits a bare `CREATE SCHEMA public;`, which fails against any Postgres — every one already has a `public`.

## This is NOT a migration

It lives in `supabase/baseline/`, **not** `supabase/migrations/`, deliberately. It is a snapshot of production as of 2026-07-14 and it already *contains* everything the ~130 historical deltas did. Replaying those deltas on top of it would fail. Migrations dated after 2026-07-14 stack on top of it; the historical ones are archival.
