---
title: "Supabase migration applied via SQL Editor but not tracked in schema_migrations — next db push would fail"
date: 2026-04-21
category: database-issues
problem_type: database_issue
component: supabase_migrations, database_schema, ddl_idempotency
severity: high
tags:
  - supabase
  - migrations
  - schema-drift
  - idempotency
  - create-trigger
  - ddl
  - schema_migrations
  - sql-editor
  - pre-deploy-verification
  - presenter-voice-registry
symptoms:
  - "video_voices table, 4 triggers, presenters_slug_format constraint, and Liam seed row already exist in production"
  - "Real user data present for a migration that schema_migrations says is pending (huifutest1 presenter 2026-04-20, lilybritishtest1 voice)"
  - "supabase_migrations.schema_migrations shows a LATER migration as latest — 20260420_presenter_voice_registry is NOT tracked"
  - "Next supabase db push from any dev machine would hard-fail on first CREATE TRIGGER (no IF NOT EXISTS / DO block)"
  - "All future deploys blocked until migration is either made idempotent or manually marked as applied"
  - "No CI/CD failure surfaces yet — drift is silent until the next push attempt"
related_pr: "#203"
status: resolved
resolution: "Wrapped CREATE TRIGGER / ADD CONSTRAINT in DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$ blocks; added IF NOT EXISTS to CREATE UNIQUE INDEX; kept CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE OR REPLACE FUNCTION / ON CONFLICT DO NOTHING. Verified pre-deploy via mcp__supabase__execute_sql against pg_trigger / pg_constraint / to_regclass."
---

## Symptoms

- `supabase db push` would hard-fail on next deployment with errors like `trigger "presenters_updated_at" already exists`, `constraint "presenters_slug_format" for relation "presenters" already exists`, and `relation "video_voices" already exists`.
- `mcp__supabase__list_migrations` showed `20260420_presenter_voice_registry` as NOT applied, while the production database already had the trigger, constraint, table, and seed data physically present.
- Production DB schema drift: objects existed in `pg_catalog` / `information_schema`, but no corresponding row in `supabase_migrations.schema_migrations`.
- Subsequent code PRs would be blocked from deploying because the migration step of CI would crash before touching application code.

## Investigation

Detection came from running pre-deploy verification queries via `mcp__supabase__execute_sql` before the code PR was merged. Two classes of checks were run:

1. **Data-level pre-check** (catch constraint-violating rows BEFORE adding `CHECK`):

```sql
-- VALIDATE CONSTRAINT aborts the migration if any row fails the regex
SELECT id, slug FROM presenters
WHERE slug !~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$';
-- Expect: 0 rows.
```

2. **Object existence pre-check** (catch the "already applied out-of-band" case):

```sql
-- Are the triggers already present?
SELECT tgname, tgrelid::regclass AS table
FROM pg_trigger
WHERE tgname IN (
  'presenters_updated_at',
  'presenters_prevent_slug_change',
  'video_voices_updated_at',
  'video_voices_prevent_slug_change'
);

-- Is the CHECK constraint already present?
SELECT conname, conrelid::regclass AS table
FROM pg_constraint
WHERE conname = 'presenters_slug_format';

-- Does the new table already exist?
SELECT to_regclass('public.video_voices') AS video_voices_exists;

-- Does migration history claim it was applied?
SELECT version, name FROM supabase_migrations.schema_migrations
WHERE version = '20260420' OR name LIKE '%presenter_voice_registry%';
```

The combination surfaced the drift: `pg_trigger` / `pg_constraint` / `to_regclass` all returned the objects as present, but `schema_migrations` returned zero rows AND `mcp__supabase__list_migrations` showed the migration as pending. **`list_migrations` is a thin wrapper over `schema_migrations`** — it only reflects what the Supabase CLI/dashboard has recorded. Anything applied via the SQL Editor (or psql, or a one-off admin action) bypasses that ledger entirely, so the tool cannot see it. **Actual DB state (`pg_*` catalogs) is the only source of truth.**

## Root Cause

The migration had been pasted into the Supabase SQL Editor and run manually to unblock a feature during development. The SQL Editor executes arbitrary SQL against the live database but does NOT write a row into `supabase_migrations.schema_migrations` — that ledger is only maintained by `supabase db push` / `supabase migration up` / the Supabase CLI dashboard push flow.

On the next `supabase db push`, the CLI diffs local migration files against `schema_migrations`, sees `20260420_presenter_voice_registry` as "not yet applied", and re-runs the whole file. Because the original file used non-idempotent DDL — bare `CREATE TRIGGER`, bare `ADD CONSTRAINT`, bare `CREATE UNIQUE INDEX`, bare `CREATE TABLE` — the second application hits `duplicate_object` / `relation already exists` and aborts the deploy, blocking every unrelated code change behind it.

Two compounding factors:

1. Relying on `list_migrations` gave false confidence that the migration was "pending" (implying safe to re-run), when the physical objects already existed.
2. The original author wrote DDL that was only safe to run once, which is normal for fresh migrations but catastrophic when combined with any out-of-band application.

## Working Solution

Every statement that creates a durable object was made idempotent — either with `IF NOT EXISTS`, or by wrapping in a `DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$` block, or by splitting `ADD CONSTRAINT ... NOT VALID` from `VALIDATE CONSTRAINT` so the second run is a no-op.

**BEFORE** (non-idempotent — fails on second run):

```sql
ALTER TABLE presenters
  ADD CONSTRAINT presenters_slug_format
  CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$');

CREATE TRIGGER presenters_updated_at
  BEFORE UPDATE ON presenters
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE video_voices (...);
CREATE UNIQUE INDEX video_voices_single_default
  ON video_voices (is_default) WHERE is_default = true;
```

**AFTER** (idempotent — safe to re-run against drifted production):

```sql
-- Additive columns always idempotent
ALTER TABLE presenters
  ADD COLUMN IF NOT EXISTS heygen_image_key TEXT,
  ADD COLUMN IF NOT EXISTS heygen_talking_photo_id TEXT;

-- Split NOT VALID from VALIDATE so re-runs are no-ops.
-- Before applying, verify no existing row violates the regex:
--   SELECT id, slug FROM presenters WHERE slug !~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$';
DO $$ BEGIN
  ALTER TABLE presenters
    ADD CONSTRAINT presenters_slug_format
    CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
    NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE presenters VALIDATE CONSTRAINT presenters_slug_format;

-- Triggers wrapped in DO block, swallow duplicate_object
DO $$ BEGIN
  CREATE TRIGGER presenters_updated_at
    BEFORE UPDATE ON presenters
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Functions are always CREATE OR REPLACE
CREATE OR REPLACE FUNCTION prevent_slug_change() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.slug IS DISTINCT FROM NEW.slug THEN
    RAISE EXCEPTION 'Slug cannot be changed after creation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Tables + indexes use IF NOT EXISTS
CREATE TABLE IF NOT EXISTS video_voices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  -- ...
  CONSTRAINT video_voices_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,28}[a-z0-9]$')
);

CREATE UNIQUE INDEX IF NOT EXISTS video_voices_single_default
  ON video_voices (is_default) WHERE is_default = true;

DO $$ BEGIN
  CREATE TRIGGER video_voices_updated_at
    BEFORE UPDATE ON video_voices
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Seed inserts use ON CONFLICT
INSERT INTO video_voices (name, slug, elevenlabs_voice_id, ...)
VALUES ('Liam', 'liam', 'TX3LPaxmHKxFdv7VOQHJ', ...)
ON CONFLICT (slug) DO NOTHING;
```

Full file: [`supabase/migrations-archive/20260420_presenter_voice_registry.sql`](../../../supabase/migrations-archive/20260420_presenter_voice_registry.sql) (moved out of `supabase/migrations/` by #315 — it predates the 2026-07-14 baseline, so it is preserved as history and never replayed).

## Prevention

### 1. Default to idempotent DDL in every new migration

Every new file in `supabase/migrations/` must re-run cleanly on a database where the object already exists. Canonical patterns:

**`CREATE TRIGGER`** — Postgres has no `CREATE TRIGGER IF NOT EXISTS`. Wrap in `DO`:
```sql
DO $$ BEGIN
  CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.my_table
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

**`ADD CONSTRAINT`** — same pattern (Postgres < 18 has no `ADD CONSTRAINT IF NOT EXISTS`):
```sql
DO $$ BEGIN
  ALTER TABLE public.my_table
    ADD CONSTRAINT my_table_status_check CHECK (status IN ('a','b','c'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
```

**`CREATE UNIQUE INDEX`** — built-in:
```sql
CREATE UNIQUE INDEX IF NOT EXISTS my_table_slug_key ON public.my_table (slug);
```

**`CREATE TABLE`** → `CREATE TABLE IF NOT EXISTS`.
**`ADD COLUMN`** → `ADD COLUMN IF NOT EXISTS`.
**`CREATE FUNCTION`** → `CREATE OR REPLACE FUNCTION`.
**`CREATE POLICY`** → preceded by `DROP POLICY IF EXISTS <name> ON <table>;`.
**Seed `INSERT`s** → always `ON CONFLICT (...) DO NOTHING` (or `DO UPDATE`).

### 2. Don't hand-apply migrations via Supabase SQL Editor

The SQL Editor does NOT write to `supabase_migrations.schema_migrations`. Options in order of preference:

1. **Preferred**: Run `supabase db push` against the dev project. Never paste migration SQL into the SQL Editor.
2. **If you already hand-applied**: Immediately reconcile with
   ```bash
   supabase migration repair --status applied <version>
   ```
   where `<version>` is the numeric prefix of the file (e.g. `20260420`).
3. **Alternative**: Revert the manual DDL (`DROP TRIGGER ...`, `ALTER TABLE ... DROP CONSTRAINT ...`) and let `supabase db push` reapply cleanly.

Track this in the PR description: "Applied via `supabase db push`" or "Hand-applied + `migration repair` run".

### 3. Pre-deploy check template

Run before merging any migration:

```sql
-- Tables created by this migration
SELECT to_regclass('public.<new_table>') IS NOT NULL AS table_exists;

-- Triggers created by this migration
SELECT EXISTS (
  SELECT 1 FROM pg_trigger WHERE tgname = '<trigger_name>' AND NOT tgisinternal
) AS trigger_exists;

-- Named constraints created by this migration
SELECT EXISTS (
  SELECT 1 FROM pg_constraint WHERE conname = '<constraint_name>'
) AS constraint_exists;

-- CHECK validation: confirm no existing rows would violate
SELECT count(*) FROM public.<table> WHERE NOT (<check_expression>);
-- Expect 0. If non-zero, backfill rows first.

-- Actual migration history
SELECT version, name FROM supabase_migrations.schema_migrations
WHERE name LIKE '%<keyword>%' ORDER BY version DESC;
```

**Do not trust `list_migrations` alone** — query `pg_trigger` / `pg_constraint` / `to_regclass` against the actual DB to see what's really there.

### 4. PR review gate — grep pattern

Reviewer checklist — any hit on a file under `supabase/migrations/` that isn't inside a `DO $$ ... EXCEPTION ...` block is a blocker:

```bash
grep -nE '^\s*(CREATE TRIGGER|CREATE POLICY|ALTER TABLE .* ADD CONSTRAINT|CREATE UNIQUE INDEX(?! IF NOT EXISTS)|CREATE INDEX(?! IF NOT EXISTS))' \
  supabase/migrations/*.sql
```

Every match must either (a) be wrapped in `DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;`, or (b) use the `IF NOT EXISTS` form where supported.

## Test Cases

**Dry-run pattern** — run every new migration twice against a scratch db to prove idempotency:

```bash
# Reset to a clean baseline, then apply twice.
supabase db reset
supabase db push                     # first apply — should succeed
psql "$DEV_DB_URL" -f supabase/migrations/<new_file>.sql  # second apply — must also succeed
```

If the second run errors with `duplicate_object`, `relation already exists`, or `constraint already exists`, the migration is non-idempotent and must be rewritten before merge.

## Related

- [Supabase CHECK constraint missing CAS status](./supabase-check-constraint-missing-cas-status.md) — closest prior art: a `CHECK` constraint migration that had to be applied manually to production because `supabase db push` rejected it. Same class of schema-drift risk.
- [Seedance 2.0 model constraint and multimodal integration](../integration-issues/seedance-2-0-model-constraint-and-multimodal-integration.md) — documents the `ai_video_generations_model_check` pattern where constraint migrations MUST be run on Supabase or inserts 500. Precedent for the "migration file + manual SQL" workflow this PR repeated.
- [news table schema audit](./news-table-schema-audit.md) — prior schema-drift audit surfacing columns that existed in prod but not in migration history.
- [ElevenLabs voice preview CSP media-src blocked](../security-issues/elevenlabs-voice-preview-csp-media-src-blocked.md) — landed in PR #203; cross-ref for the voice registry work that ships alongside this migration.
- [Weekly replay template config wrong command format](../logic-errors/weekly-replay-template-config-wrong-command-format.md) — landed in PR #203; sibling fix in the same presenter/template surface area.
- PR #203 (merge commit `be0f3d1a`) — origin of the manually-applied migration (presenter & voice registry).
- PR #204 (merge commit `ada5981e`) — hygiene follow-ups after the same review cycle.
