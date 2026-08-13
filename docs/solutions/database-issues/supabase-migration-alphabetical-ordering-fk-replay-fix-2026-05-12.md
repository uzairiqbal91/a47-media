---
title: Supabase migration alphabetical ordering breaks fresh-DB replay; fix via deferred FK constraint
date: 2026-05-12
category: database-issues
module: editorial_guidelines
problem_type: database_issue
component: database
symptoms:
  - "`supabase db push` on a fresh database fails with: ERROR: relation \"editorial_guidelines\" does not exist (SQLSTATE 42P01)"
  - "Two migrations sharing the same YYYYMMDD_ date prefix sort by basename character after the prefix; underscore (0x5F) lex-sorts before letters (0x73 for `s`), reversing intended parent-child order"
  - Production unaffected because migrations were applied manually in dependency order via Supabase MCP, masking the replay bug at merge time
  - CI test-DB bootstrap, staging clones, disaster recovery, and new-developer `supabase db reset` all break with no diagnostic pointing at filename sort order
  - Renaming the migration files to enforce ordering would desync `supabase_migrations.schema_migrations` on prod (already-applied filenames recorded), making rename-based fixes destructive
root_cause: incomplete_setup
resolution_type: migration
severity: high
related_components:
  - development_workflow
tags:
  - supabase
  - migrations
  - foreign-key
  - alphabetical-ordering
  - fresh-db-replay
  - deferred-fk
  - idempotent-migration
---

# Supabase migration alphabetical ordering breaks fresh-DB replay; fix via deferred FK constraint

## Problem

A fresh-DB `supabase db push` (or `db reset`) on a clean Postgres fails with `relation "editorial_guidelines" does not exist` even though the parent migration file is sitting right there in `supabase/migrations/`. The Supabase CLI applies migrations in **alphabetical basename order**, and when two same-day files share a date prefix, the next character decides ordering — `_` (0x5F) sorts before `s` (0x73), so `20260511_create_editorial_guideline_versions.sql` runs *before* its parent `20260511_create_editorial_guidelines.sql`. If you're debugging a "REFERENCES missing parent" error and prod is happy, the first thing to check is whether two sibling migrations with the same date prefix have a sub-string lex-collision.

## Symptoms

- **Fresh-DB bootstrap error:** `ERROR: relation "editorial_guidelines" does not exist` (SQLSTATE 42P01) emitted by `supabase db push` or `supabase db reset` against a clean Postgres, on the CREATE TABLE statement that has the inline `REFERENCES editorial_guidelines(id)` clause.
- **"Works in prod, breaks in fresh-DB":** the migrations have already been applied to prod (via Supabase MCP, the SQL editor, or any manual apply in dependency order) and prod's schema is healthy. The failure only surfaces on environments that replay migration files from scratch.
- **`ls -1 supabase/migrations/2026MMDD_*` shows children sorted before parents:** for example `20260511_create_editorial_guideline_versions.sql` listed above `20260511_create_editorial_guidelines.sql` — the underscore (0x5F = 95) at the position where the basenames diverge sorts before the `s` (0x73 = 115) in `editorial_guidelines.sql`.
- **CI bootstrap, staging provisioning, and disaster-recovery rebuilds fail in the same way:** any automation path that runs `supabase db push` / `db reset` against an empty database hits the same `relation does not exist` error. Local dev rarely hits it because devs reuse their local DBs and pull schema changes via MCP rather than from-scratch replay.
- **Migration tracking table is left in a partial state:** `supabase_migrations.schema_migrations` records zero applied rows after the failure (or only the rows that ran before the failing one), so retrying without a manual cleanup repeats the same error.

## What Didn't Work

- **Rename both files with numeric ordinal prefixes** (`20260511_010_create_editorial_guidelines.sql`, `20260511_011_create_editorial_guideline_versions.sql`). This *does* fix the lex-order trap cleanly on fresh-DB, but Supabase tracks applied migrations in `supabase_migrations.schema_migrations` by **filename**. After rename, prod has `20260511_create_editorial_guidelines` recorded as applied (file no longer on disk) and `20260511_010_create_editorial_guidelines` *not* recorded (file exists). The next `supabase db push` to prod tries to apply the renamed file — which then either fails on `CREATE TABLE` collision or silently no-ops, while the tracking table accumulates orphan rows. The clean recovery is `supabase migration repair --status applied <new_filename>` per file, but that's a manual operational step that's easy to forget, hard to automate, and adds deploy-time burden.
- **"Just use `CREATE TABLE IF NOT EXISTS` in both files"** doesn't help. The originals already use `IF NOT EXISTS`. The failure isn't on the CREATE — it's on the inline `REFERENCES editorial_guidelines(id)` clause, which requires the parent table to exist *at parse time* before Postgres can validate the FK. `IF NOT EXISTS` only guards the table-creation side.
- **"Apply migrations manually to fresh DB"** (i.e., document the dependency order and have humans copy-paste files in the right order). Doesn't scale: defeats the whole point of having a migrations folder, blocks CI bootstrap, blocks staging provisioning from migration files, and breaks the disaster-recovery story exactly when you most need it.
- **"Ignore it, prod works"** defers the problem to the worst possible moment. The first time anyone needs to rebuild from migration files alone — a new developer's machine, a CI environment, restoring after a Supabase project incident — the bootstrap fails and you're debugging lex order under pressure.

## Solution

Defer the FK to a new, later-dated migration. Three parts:

**Part 1 — strip the inline FK from the child-table migration.** Edit `20260511_create_editorial_guideline_versions.sql` (since #315 it lives in `supabase/migrations-archive/`, which is never replayed — the fix and its header comment are preserved there):

```sql
-- Before:
editorial_guideline_id uuid NOT NULL REFERENCES editorial_guidelines(id) ON DELETE CASCADE,
-- After:
editorial_guideline_id uuid NOT NULL,
```

Add a header comment pointing at `20260513_add_editorial_guideline_versions_fk.sql` so the missing FK isn't confusing on a future read.

**Part 2 — add a new migration that installs the FK idempotently.** Create `20260513_add_editorial_guideline_versions_fk.sql` (now also in `supabase/migrations-archive/`):

```sql
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.editorial_guideline_versions'::regclass
      AND c.contype = 'f'
      AND a.attname = 'editorial_guideline_id'
  ) THEN
    ALTER TABLE public.editorial_guideline_versions
      ADD CONSTRAINT editorial_guideline_versions_editorial_guideline_id_fkey
      FOREIGN KEY (editorial_guideline_id)
      REFERENCES public.editorial_guidelines(id)
      ON DELETE CASCADE;
  END IF;
END $$;
```

**Part 3 — don't rename anything.** Filenames stay exactly as authored. `supabase_migrations.schema_migrations` is undisturbed on prod. The edit to Part 1's file only matters when fresh-DB bootstrap replays the file; on prod, Supabase tracks the original file as applied and won't re-run it.

## Why This Works

The two end states converge:

- **On prod:** the inline FK already exists with Postgres's auto-generated name `editorial_guideline_versions_editorial_guideline_id_fkey`. The Part 2 DO block looks up `pg_constraint` *by column membership* (not by constraint name), finds the existing FK on `editorial_guideline_id`, and short-circuits. No-op. Schema unchanged.
- **On fresh DB:** `20260511_create_editorial_guidelines.sql` runs (eventually, after `_versions.sql` runs and creates a parent-less table — which works now because the inline FK is gone). Then `20260513_add_editorial_guideline_versions_fk.sql` runs and installs the FK under the explicit name. End state: same table shape, same FK, same `ON DELETE CASCADE` behavior as prod.

Editing the already-applied `_versions.sql` file is safe **specifically because** Supabase tracks by filename, not file content hash. Prod has already recorded the migration as applied and will never re-run it; the file on disk is now purely a fresh-DB bootstrap artifact. Prod and fresh-DB are guaranteed to converge because Part 2 explicitly installs whatever Part 1 used to install inline.

The `pg_constraint`-by-column lookup is the load-bearing primitive. Looking up by constraint *name* would fail: prod has the auto-generated name (which happens to match what we'd pick, but only by coincidence), and a future hand-rebuild might pick a different name. Matching by `(table, contype = 'f', column)` is canonical — there's exactly one FK on `editorial_guideline_id` regardless of who named it.

Because no filenames moved, no `supabase migration repair` is needed, no orphan rows appear in `schema_migrations`, and the change is one new file plus a four-character edit. Idempotent on every replay.

## Prevention

Six rules, in roughly increasing cost:

**Rule 1 — manually lex-check same-day sibling migrations.** Before committing, run:

```bash
ls -1 supabase/migrations/2026MMDD_*
```

Verify parent-table migrations sort *above* their children. 10 seconds. Catches the bug at authoring time.

**Rule 2 — use numeric ordinal prefixes for related same-day migrations from day one.** When you know you're authoring a dependent pair:

```
20260511_010_create_editorial_guidelines.sql
20260511_020_create_editorial_guideline_versions.sql
```

This pre-empts the lex trap entirely. Use generously (010, 020, 030…) to leave gaps for inserts. Note: this rule applies to *new* migrations only — once a migration is applied to prod, renaming it costs a `supabase migration repair` ceremony (see "What Didn't Work").

**Rule 3 — default to deferring cross-table FKs to a later migration.** When in doubt, write the table-creation migration without the inline `REFERENCES`, then install the FK in a sibling migration that's clearly later in lex order. Slightly more verbose, but explicit ordering beats emergent ordering.

**Rule 4 — add a fresh-DB bootstrap step to CI. ✅ DELIVERED (#315).** This was the test that would have caught dm-1 immediately, and the reviewer flagged its absence as the root testing gap. It now exists as `.github/workflows/migrations-fresh-replay.yml`, path-filtered to `supabase/**` — it seeds `supabase/baseline/` and replays every file in `supabase/migrations/` in `LC_ALL=C` filename order. `__tests__/integration/global-setup.ts` does the same for `npm run test:integration`. **So filename order is now load-bearing in two live harnesses**, which makes Rules 1–3 below more binding than when this was written, not less. Note the limit: fresh-replay certifies the *files*, never production's actual state.

**Rule 5 — make idempotent patterns the default.** `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, and DO-block `IF NOT EXISTS` constraint installs via `pg_constraint` lookup. When every migration is replay-safe, deferred-fix migrations like Part 2 above are routine rather than one-off operations, and disaster recovery is a single `supabase db push` away.

**Rule 6 — when editing an already-applied migration file, only edit in ways that don't change the prod end state.** Removing an inline FK is safe (prod already has it; the file edit only affects fresh-DB replay). Changing a column type, renaming a column, or modifying a constraint definition is **not** safe — prod won't re-apply the edit, and prod will silently diverge from fresh-DB. If you need to change schema, write a new migration. The mental model: an applied migration file is a fresh-DB bootstrap recipe, not a record of what's in prod.

## Related Issues

- [`docs/solutions/database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md`](./supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — Sibling. Same theme of "prod migration history diverges from fresh-DB push reality." That doc covers "migration applied via SQL Editor but not tracked in `schema_migrations`"; this doc covers "migration tracked but applied in wrong filename order under fresh-DB replay." Together they form the complete "Supabase migration drift" picture. The idempotent `pg_constraint` lookup pattern this doc uses is the same pattern that doc established for `DO $$ EXCEPTION WHEN duplicate_object` idempotency.
- [`docs/solutions/integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md) — Companion finding from the same PR #222 multi-agent review session. Different topic (PostgREST advisory-lock leak vs migration lex order), same theme: a production-only verification path (mocks, MCP-applied migrations, dev reusing existing DBs) hid the failure; the bug only surfaced under a replay path nobody had exercised. Both findings argue for routine fresh-replay testing.
- [`docs/solutions/security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`](../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — Third post-merge finding from the same PR #222 review pass. Completes the trilogy of "shipped green, broken in a specific replay path" — there, the gap was that the autofix review read function bodies but not GRANT blocks; here, the gap is that prod-MCP migrations don't exercise the lex-order replay.
- [`docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`](./supabase-check-constraint-missing-cas-status.md) — Adjacent. Same family of "migration introduces a value/constraint that fails silently because a sibling artifact wasn't updated in lockstep." There the lockstep was a CHECK constraint value vs a TS union; here it's filename ordering vs FK declaration. Both reward idempotent migration patterns and lockstep review.
- [`CLAUDE.md`](../../../CLAUDE.md) — The "Database" gotchas section already lists migration warnings (e.g. legacy `ai_video_generations_size_check` values). Rule 4 above ("add a fresh-DB bootstrap step to CI") was subsequently delivered by #315.
- PR #222 (merged commit `27dc5d8a`): original migration pair landed with the inline FK. B9 commit `b114556d` shipped the deferred-FK fix (`20260513_add_editorial_guideline_versions_fk.sql` + edit to `20260511_create_editorial_guideline_versions.sql`).
