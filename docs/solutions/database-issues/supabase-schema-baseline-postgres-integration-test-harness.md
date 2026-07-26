---
title: No baseline in supabase/migrations — a test harness must reproduce prod's insecure defaults, not just its schema
date: 2026-07-14
category: docs/solutions/database-issues/
module: Database / Integration Testing
problem_type: database_issue
component: database
symptoms:
  - "Replaying supabase/migrations/*.sql against a fresh Postgres dies on `ALTER TABLE ... does not exist` — there is no CREATE TABLE for content_outputs, runs, or publishers anywhere in 133 migration files"
  - "`supabase db dump` aborts with LegacyDockerRunError — the CLI shells out to pg_dump inside a Docker container"
  - "Pooler connection returns `FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found`"
  - "Direct host db.<ref>.supabase.co returns `No route to host` — it resolves to an AAAA record with no A record"
  - "Restoring a `pg_dump --schema=public` into a bare Postgres cascades: role \"anon\" does not exist, schema \"auth\" does not exist, type public.vector does not exist, schema \"public\" already exists"
root_cause: missing_workflow_step
resolution_type: tooling_addition
severity: high
related_components:
  - "supabase/baseline/0000_supabase_prelude.sql"
  - "supabase/baseline/0001_public_schema.sql"
  - "supabase/baseline/README.md"
  - "supabase/migrations/"
  - "__tests__/README.md"
tags:
  - supabase
  - postgres
  - pg-dump
  - schema-baseline
  - integration-testing
  - test-harness
  - security-definer
  - default-privileges
  - rls
  - pgvector
---

# No schema baseline: you cannot build a test database from `supabase/migrations/`, and a naive `pg_dump` won't restore

## Problem

`supabase/migrations/` holds 133 `.sql` files and **no baseline**. There is no `CREATE TABLE` for `content_outputs`, `runs`, or `publishers` anywhere in it — yet 8 migrations `ALTER TABLE content_outputs`, 7 `ALTER TABLE runs`, and 3 `ALTER TABLE publishers`. Those tables were created out-of-band (Supabase Studio / SQL Editor) and only their *deltas* were ever committed. So a fresh `postgres:17` + "just replay the migrations" dies on the first `ALTER TABLE ... does not exist`.

That gap is why the repo has **zero tests that talk to a real Postgres** — its own `__tests__/README.md` logs it as known gap `test-009`: *"We have ZERO end-to-end tests that talk to an actual Postgres instance. Every 'Supabase client' in this suite is a `vi.fn()` chain."* 88 test files use `vi.fn()`; 55 mention Supabase at all; **22 mock the Supabase client outright**. The README's own characterisation is qualitative — *"most tests construct a small `vi.fn()` chain that mirrors PostgREST builder semantics"* — and that is the right framing: the exact count of PostgREST-mirroring chains isn't the point. The point is that **none** of them touch a database.

A mock will happily prove a broken CAS claim correct. It cannot prove an RLS policy denies, that a CAS claim is won exactly once, or that a `SECURITY DEFINER` grant is actually revoked. The repo already knows this: `__tests__/README.md` admits the CAS predicates in `editorial-guideline-saver`/`-approve` are *"verified at the SQL builder level … but not against a real concurrent writer"*, and the `client_workspaces` version-bump trigger is *"tested by reading the migration file, NOT by exercising it."*

**The blocker to closing `test-009` was never the test-writing. It was that there was no way to stand up the schema.**

### CI already hit this wall — and its stated remedy will detonate

`.github/workflows/migrations-fresh-replay.yml` exists and independently diagnosed the same problem on its very first run (PR #262). Its own header:

> *"the repo's HISTORICAL migrations use a dash-dated name … that the Supabase CLI SKIPS … **So foundational tables (content_outputs, …) are never created on a fresh DB and the first timestamp-named ALTER fails ("relation does not exist")**. Fresh-replay therefore CANNOT pass until those legacy files are renamed to the `YYYYMMDD*_name.sql` pattern (a tracked, separate repo-hygiene task)."*

The diagnosis is right. **The remedy is wrong, and it is armed.**

Renaming the seven dash-dated files fixes nothing: grep them (and every other migration) for `CREATE TABLE … content_outputs|runs|publishers` and you get **zero hits**. Those tables were created out-of-band in the SQL Editor; the CLI was never skipping their creation, because their creation was never committed. The naming is a red herring.

And the job **`AUTO-ACTIVATES` into a hard gate "the moment no dash-dated migrations remain."** It triggers on `src/**` — i.e. essentially every PR. So the day somebody does that "repo-hygiene task," fresh-replay switches on, fails immediately and permanently on `relation "content_outputs" does not exist`, and blocks the repo.

**This baseline is the real unblock.** Point the workflow at `supabase/baseline/` (prelude + dump) *before* any timestamp-only migrations, and fresh-replay can genuinely pass. Rename the legacy files without doing that and you arm the trap.

## Symptoms

- `supabase db dump` aborts: `LegacyDockerRunError: failed to connect to the docker API at unix:///…/docker.sock` — the Supabase CLI shells out to `pg_dump` **inside a Docker container**, and Docker wasn't running.
- `pg_dump: command not found` — no native Postgres client on PATH.
- Connecting via `aws-0-us-east-1.pooler.supabase.com` → `FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found`.
- Connecting to the direct host `db.<ref>.supabase.co` → `No route to host`.
- A plain `pg_dump --schema=public` restores into a clean Postgres with a cascade of failures: `role "anon" does not exist`, `schema "auth" does not exist`, `type public.vector does not exist`, `ERROR: schema "public" already exists`, `role "supabase_admin" does not exist`.

## What Didn't Work

**1. `supabase db dump` (the CLI).** It does not dump locally — it shells out to `pg_dump` inside a Docker container. With Docker down it fails at the daemon socket, and the error (`LegacyDockerRunError`) names Docker, not the dump. Sidestepped entirely by using a native client.

**2. Native `pg_dump` — not installed.** Fixed with `brew install libpq` (which ships `pg_dump` without a server). This yielded `pg_dump` **18.4** against a **17.6** server. A *newer* client dumping an *older* server is supported and fine — it's the reverse that breaks.

**3. Connecting through the `aws-0-` pooler** → `FATAL: (ENOTFOUND) tenant/user postgres.<ref> not found`. That is the **legacy Supavisor cluster**. This project (created Jan 2026) lives on **`aws-1-`**.

> **Diagnostic worth keeping:** the two failure modes are distinguishable. *Wrong cluster* says **`tenant/user … not found`**. *Correct cluster + wrong password* says **`password authentication failed`**. If you see "tenant not found," stop rotating the password — you are dialling the wrong host.

**4. Connecting to the direct host `db.<ref>.supabase.co`** → `No route to host`. `dig` returns an **AAAA record and no A record**: the direct host is **IPv6-only**. The **session-mode pooler (port 5432 — not the 6543 transaction-mode port)** is the only IPv4 route. This matters far beyond the dump: anything on IPv4-only egress (a Trigger.dev worker, most CI runners) can *only* reach this database through the pooler. It is not a preference, it is the only door.

**5. A plain `pg_dump --schema=public` does not restore standalone.** Five separate reasons, each of which failed the restore in turn:

- **(a) `pg_dump` OMITS EXTENSIONS when you filter by `--schema`.** They are invisible in the dump and simply absent on restore. pgvector is **required** — 3 columns are `vector(N)` — and it is a separate install (`brew install pgvector`), not bundled with Homebrew's Postgres.
- **(b) `public` is not standalone.** The dump has **31** foreign keys pointing at `auth.users`, **200** `auth.uid()` call sites and **7** `auth.role()` calls across its **184** RLS policies and function bodies, **1** function reading `storage.objects`, and **335** `GRANT` statements targeting `anon`/`authenticated`/`service_role` — roles that do not exist in a bare Postgres.
- **(c) `pg_dump` emits a bare `CREATE SCHEMA public;`** — which fails on *every* Postgres, because every Postgres already has one.
- **(d) ORDER IS LOAD-BEARING.** `vector` installs **into `public`**, so `public` must exist *before* the extension is created. Get this backwards and every `vector` column then fails with `type public.vector does not exist`.
- **(e) `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin`** requires that role to exist, or the restore aborts on it.

**6. The tempting "fix" for (e): strip those `ALTER DEFAULT PRIVILEGES` lines** so you don't have to invent a `supabase_admin` role. This restores cleanly. **It also silently destroys the entire point of the harness** — see Prevention.

## Solution

Three files in `supabase/baseline/` (**PR #308 — open, unmerged as of this writing**):

| File | What it is |
|---|---|
| `supabase/baseline/0000_supabase_prelude.sql` | Everything a bare `postgres:17` lacks. |
| `supabase/baseline/0001_public_schema.sql` (9,914 lines) | `pg_dump --schema-only --no-owner --schema=public` of production. |
| `supabase/baseline/README.md` | Why it exists, how to regenerate, and the footgun warning. |

Applied in order:

```bash
psql "$TEST_DB" -v ON_ERROR_STOP=1 -f supabase/baseline/0000_supabase_prelude.sql
psql "$TEST_DB" -v ON_ERROR_STOP=1 -f supabase/baseline/0001_public_schema.sql
```

**The prelude** supplies, in this order:

1. **The four roles** — `anon`, `authenticated`, `service_role`, `supabase_admin`. `service_role` is created **`BYPASSRLS`**, mirroring production: that is *why* the service-role key ignores RLS. Get this wrong and every "the service client can see everything" test lies.
2. **`CREATE SCHEMA IF NOT EXISTS public` FIRST, then the extensions** — `pgcrypto` and `uuid-ossp` into `extensions`, and **`vector` into `public`**. The ordering is the fix for (d).
3. **`auth` stubs** — `auth.users`, plus `auth.uid()` / `auth.role()` / `auth.jwt()`.
4. **`storage.objects` stub** and schema `USAGE` grants.

The `auth.uid()` stub reads **the same GUC production reads**:

```sql
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid;
$$;
```

so the harness impersonates a user by `SET`ting that claim. **A stub that ignored the GUC would make every RLS policy pass — the tests would be theatre.**

**The dump** is generated with `--no-owner` (skip `OWNER TO`) but deliberately **NOT** `--no-privileges`. The `GRANT`s must survive: the entire point is to test that `anon` *cannot* read things. One `sed` handles (c):

```bash
brew install libpq                      # pg_dump; the Supabase CLI needs Docker, this doesn't
pg_dump --schema-only --no-owner --schema=public "$SUPABASE_DB_URL" \
  | sed 's/^CREATE SCHEMA public;$/CREATE SCHEMA IF NOT EXISTS public;/' \
  > supabase/baseline/0001_public_schema.sql
```

`SUPABASE_DB_URL` must be the **session-mode pooler**: host `aws-1-….pooler.supabase.com`, port **5432**.

**This is deliberately NOT a migration.** It lives in `supabase/baseline/`, not `supabase/migrations/`, because the baseline already *contains* everything the 133 historical deltas did — replaying them on top of it would fail. Migrations dated after 2026-07-14 stack on top of it; the historical ones are archival.

**Verified**: restored into a clean Postgres 17 with **zero errors**, and matched production exactly on all seven dimensions:

| | Harness | Production |
|---|---|---|
| Tables | 83 | 83 |
| RLS-enabled tables | 83 | 83 |
| RLS policies | 184 | 184 |
| Functions | 158 | 158 |
| **`SECURITY DEFINER` functions** | **19** | **19** |
| Indexes | 251 | 251 |
| Triggers (`public`) | 37 | 37 |

Six of those seven reconcile exactly from the dump alone (indexes = 128 explicit `CREATE [UNIQUE] INDEX` + 83 primary-key + 40 unique constraints). **Functions is the one dimension nothing in the repo pins down** — it is a live-DB count, and the ~118 attributed to pgvector below is a subtraction, not a grep. Treat it as corroborating, not proving.

## Why This Works

The prelude supplies exactly the four things `pg_dump --schema=public` structurally cannot carry — roles, extensions, cross-schema dependencies (`auth`/`storage`), and a re-runnable `public` — in the one order that satisfies their interdependencies. Everything else comes from production verbatim.

**The function count proves the extension line is load-bearing rather than decorative.** The dump itself contains only **40** explicit `CREATE FUNCTION` statements, and the prelude defines just 3 (all in `auth`, not `public`). Yet the restored `public` schema reports **158** functions — matching prod. The other ~118 are installed by `CREATE EXTENSION vector WITH SCHEMA public`. **They are nowhere in the dump.** Drop that one prelude line and you lose the `vector` type, 3 columns, and 118 functions — and parity silently breaks.

**But the reason this harness is honest is the part most people would delete.**

The dump carries **24 `ALTER DEFAULT PRIVILEGES`** statements: **12 `FOR ROLE supabase_admin`** and **12 `FOR ROLE postgres`**. Migrations run **as `postgres`**. Four of them, verbatim from the dump:

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;
```

**Every function a migration creates is EXPLICITLY granted `EXECUTE` to `anon` and `authenticated` at creation time.** The grants are attached *directly*, not inherited from `PUBLIC`. Which is precisely why `REVOKE EXECUTE … FROM PUBLIC` does **not** lock down a `SECURITY DEFINER` function on this project.

> 🔬 **Correction (2026-07-25, PR #442).** This line used to end "— and why `CREATE OR REPLACE` silently re-opens one you previously revoked." It does not. Default privileges fire on object *creation*; `CREATE OR REPLACE` of an existing function reuses the same OID and preserves its ACL. The re-open cases are a fresh `CREATE` and a `DROP`+`CREATE` (which is what a signature change is). See [`../security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../security-issues/supabase-default-privileges-revoke-public-insufficient.md) for the measured table and the hazard that actually bites — an explicit `GRANT … TO authenticated` carried forward in a copied migration body.

Proven live in the harness, 2026-07-14:

```
CREATE FUNCTION ... SECURITY DEFINER;
REVOKE EXECUTE ... FROM PUBLIC;            -- the fix most engineers would write
  -> anon          can execute: TRUE       ❌
  -> authenticated can execute: TRUE       ❌   still wide open

REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ... TO service_role;        -- the mandatory footer
  -> anon          can execute: false      ✅
  -> authenticated can execute: false      ✅
  -> service_role  can execute: TRUE       ✅
```

That transcript is only reproducible because the `ALTER DEFAULT PRIVILEGES` lines survived into the baseline. **They are the mechanism.** Preserve them and the harness reproduces production's insecure default; strip them and it reproduces a safer database than the one you actually ship to.

**Free audit result:** with the harness standing, all **19** production `SECURITY DEFINER` functions were checked against real ACLs and are **clean** — every one granted to `service_role`, **zero** executable by `anon` or `authenticated`. That closed a loop that had been open in the docs for three weeks: four docs still described `deduct_credit`, `refund_credit`, `promote_master_to_definitive` and `replace_current_editorial_guideline_version` as unfixed prod offenders, when issue #270 had closed them on 2026-06-23. All four were corrected off the back of this audit — see [`../security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../security-issues/supabase-default-privileges-revoke-public-insufficient.md). The harness exists to keep it that way.

## Prevention

- **A test harness must faithfully reproduce the platform's *insecure* defaults, not just its schema.** Do **NOT** "clean up" the dump by stripping the `ALTER DEFAULT PRIVILEGES` lines to avoid creating a `supabase_admin` role. If you do, the harness stops reproducing the footgun — and a test asserting *"this `SECURITY DEFINER` function is not executable as `authenticated`"* would **pass locally and fail in production.** **A harness that certifies safety it does not have is worse than no harness.** The `supabase_admin` role in the prelude exists for no reason other than to let those statements apply; the warning is written into the file so a future editor doesn't "tidy" it away.
- **Dump with `--no-owner` but never `--no-privileges`.** The 335 `GRANT`s are the subject under test, not noise. A dump without them proves nothing about who can read what.
- **Never let an `auth.*` stub be a constant.** `auth.uid()` must read `current_setting('request.jwt.claims', true)` — the same GUC production reads. A stub returning a fixed UUID (or `NULL`) makes every RLS policy pass and turns the whole suite into theatre.
- **Keep the baseline out of `supabase/migrations/`.** It contains what the 133 deltas did; replaying them on top of it fails. New migrations stack on top of the baseline by date.
- **Regenerate, don't hand-edit.** The command is in `supabase/baseline/README.md`. Hand-editing the dump is how the `ALTER DEFAULT PRIVILEGES` lines get lost.
- **Once the integration suite lands, every new `SECURITY DEFINER` RPC should be asserted un-executable as `authenticated` against a real connection**, not reviewed by eye. (The baseline unblocks this; it does not by itself enforce it — PR #308 ships the baseline, not the suite.) The standard migration footer remains `REVOKE EXECUTE ON FUNCTION name(args) FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role;` — all three grantees, never `FROM PUBLIC` alone. `scripts/compliance/revoke-probe.sql` is the existing CI gate; the harness is what will let a *test* enforce it.
- **Connection troubleshooting, in order:** `tenant/user … not found` = wrong Supavisor cluster (this project is `aws-1-`, not the legacy `aws-0-`). `password authentication failed` = right cluster, wrong password. `No route to host` on `db.<ref>.supabase.co` = the direct host is **IPv6-only**; use the **session-mode pooler on port 5432**. Any IPv4-only egress (CI, Trigger.dev workers) has no other route.
- **Refresh the baseline when the schema drifts**, and re-run the 7-dimension parity check (tables / RLS-enabled / policies / functions / SECURITY DEFINER / indexes / triggers). A baseline that silently lags production is a harness that certifies the wrong schema.
- **⚠️ Do NOT rename the legacy dash-dated migrations until `migrations-fresh-replay.yml` applies this baseline first.** That job self-skips green today *only* because the legacy files exist; it auto-activates into a hard gate the moment they are gone, and it triggers on `src/**` — every PR. Renaming without wiring the baseline in arms a trap that fails the repo on `relation "content_outputs" does not exist` and cannot be fixed by renaming, because the `CREATE TABLE`s are not in those files (or any file).

## Related Issues

- [`supabase-migration-alphabetical-ordering-fk-replay-fix-2026-05-12.md`](./supabase-migration-alphabetical-ordering-fk-replay-fix-2026-05-12.md) — **the motivating prior art.** That doc is the earlier instance of "fresh-DB replay of `supabase/migrations/*.sql` fails," and its Prevention section explicitly asks for what this baseline finally delivers: *a fresh-DB bootstrap step in CI*. This work is the fulfilment of that 2026-05-12 ask.
- [`../security-issues/supabase-default-privileges-revoke-public-insufficient.md`](../security-issues/supabase-default-privileges-revoke-public-insufficient.md) — the default-privileges mechanism this baseline now *reproduces and tests*. Its pre-existing-offender list was closed by the 2026-07-14 audit above (issue #270, closed 2026-06-23).
- `.github/workflows/migrations-fresh-replay.yml` — **already diagnosed this exact problem** on its first run (PR #262) and self-skips green because of it. **Its stated remedy — rename the legacy dash-dated migrations — will not work and will arm a hard gate.** See the Problem section. This baseline is what the workflow actually needs.
- [`../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — the originating `sec-new-01` incident. Its 2026-06-19 note that `promote_master_to_definitive` is authenticated-executable *"again"* is also superseded by the audit.
- [`./supabase-migration-manual-application-not-tracked-in-schema-migrations.md`](./supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — why repo migration files and live DB state diverge in the first place. This is the root of the missing baseline.
- `__tests__/README.md` — known gap `test-009` ("ZERO end-to-end tests that talk to an actual Postgres instance"). This baseline is the unblock; the gap itself stays open until the integration suite lands.
- PR #308 — `chore(db): verified schema baseline`.
