---
title: "Hand-applied prepared DROP diverged prod from the graduated migration; RLS-table drops also shift the schema-fingerprint guard"
date: 2026-07-20
category: database-issues
problem_type: database_issue
component: database
severity: medium
module: supabase-migrations
tags:
  - supabase
  - migrations
  - prepared-migration
  - schema-drift
  - drop-table
  - fresh-replay
  - schema-fingerprint
  - hand-run-ddl
related_pr: "#411, #412"
symptoms:
  - "A prepared DROP was hand-applied to prod as a typed subset (the 5 DROP TABLEs), skipping the migration's trailing DROP FUNCTION line — so an orphaned trigger function survives in prod while the graduated migration + CI fresh-replay drop it."
  - "Prod schema silently diverges from a fresh replay (function present in prod, absent on replay); no test catches it because the orphaned function is not SECURITY DEFINER and does not move the table/policy fingerprint."
  - "Dropping 5 RLS-protected tables cut ~13 policies, so the vitest (real Postgres) baseline schema-fingerprint guard's floors no longer matched and had to be rebased in the same graduation PR."
root_cause: missing_workflow_step
resolution_type: workflow_improvement
---

## Problem

A retired-subsystem DROP was shipped through this repo's hand-run-DDL lifecycle: a **prepared** SQL file (kept under `supabase/prepared/`, excluded from CI replay) is hand-applied to prod **after deploy**, then **graduated** into the migrations tree (here, `supabase/migrations/20260720_drop_figma_template_tables.sql`) with an `APPLIED TO PROD <date>` header so CI `fresh-replay` drops the same objects on test schemas. The gap is between *apply* and *graduate*: if the SQL actually run against prod is not the **exact** prepared file, prod diverges from the graduated migration, and nothing catches it.

Here the operator ran only the five `DROP TABLE` statements via `mcp__supabase__execute_sql`, skipping the file's trailing `DROP FUNCTION IF EXISTS public.update_figma_templates_updated_at();`. The tables dropped (their trigger went with them via `CASCADE`), but the **trigger function itself survived in prod** — while the graduated migration and a fresh replay both drop it.

## Symptoms

- Post-apply verification found `update_figma_templates_updated_at()` still in `pg_proc` on prod, even though all 5 target tables were gone and the graduated migration file (`supabase/migrations/20260720_drop_figma_template_tables.sql:101`) contains `DROP FUNCTION IF EXISTS public.update_figma_templates_updated_at();`.
- Prod schema ≠ fresh-replay schema by exactly one orphaned function. **No CI signal**: the function is not `SECURITY DEFINER` and is a function (not a table or policy), so it does not move the `vitest (real Postgres)` baseline fingerprint (tables / policies / secdef counts). The divergence is invisible until something queries `pg_proc` directly.
- Separately, dropping 5 **RLS-protected** tables removed ~13 policies. The integration harness's baseline schema-fingerprint guard (`__tests__/integration/global-setup.ts`) asserts floors on table/policy/secdef counts; those floors were now wrong (tables ~80→78, policies ~180→167) and had to be rebased or `vitest (real Postgres)` would misfire.

## What Didn't Work

- **Trusting the prod-apply memo.** The change note said "dropped [5 tables]" and everyone (including the initial review) took "the script has been applied" at face value. Verifying only the *headline* objects (are the tables gone? yes) confirms the visible intent but misses a trailing statement. The divergence only surfaced by verifying prod against **every** object the migration touches — including `pg_proc`, not just `information_schema.tables`.
- **Relying on CI to catch prod drift.** `fresh-replay` proves the *migration file* is correct (it drops the function on a clean replay), and it passed. But fresh-replay builds from the baseline; it says nothing about what SQL a human actually pasted into prod. A green fresh-replay + a partial hand-apply = silent divergence.

## Solution

Two independent obligations in the *apply → graduate* lifecycle:

**1. Apply the EXACT prepared file, then verify prod against every object it touches.** When hand-running a prepared migration (SQL Editor or `mcp__supabase__execute_sql`), run the **whole file** — it is transaction-wrapped and `IF EXISTS`-idempotent for exactly this reason — not a mentally-reduced "just the DROP TABLEs" subset. Trailing statements (function drops, grants, seed reconciliation) are part of the migration. After applying, verify with a query that covers **each object class** in the file:

```sql
-- Tables that should be GONE (expect zero rows)
SELECT table_name FROM information_schema.tables
WHERE table_schema='public'
  AND table_name IN ('figma_templates','figma_template_layers',
                     'system_templates','system_template_layers','templates');

-- Functions the migration drops (expect zero rows)
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname='update_figma_templates_updated_at';

-- Kept tables that must SURVIVE (expect all present)
SELECT table_name FROM information_schema.tables
WHERE table_schema='public'
  AND table_name IN ('user_templates','video_templates','video_overlay_templates','lenses','lens_versions');
```

Reconcile any gap by running the missed statement (here: `DROP FUNCTION IF EXISTS public.update_figma_templates_updated_at();` — safe, idempotent, and callerless once its only trigger's table is dropped).

**2. Rebase the schema-fingerprint guard in the SAME graduation PR when RLS tables drop.** Dropping RLS-protected tables removes their policies (and possibly `SECURITY DEFINER` functions), which shifts the baseline fingerprint the real-Postgres integration harness asserts. Recompute the floors from a fresh replay and update the guard:

```ts
// __tests__/integration/global-setup.ts — after the Figma-table drop
// Expected fingerprint dropped from ~83/~184 to ~81/~171 on 2026-07-20 when the
// retirement dropped 5 RLS-protected tables and their ~13 policies.
if (tables < 78 || policies < 167 || secdef < 19) {
  throw new Error(`Baseline restored but looks wrong: ${tables} tables, ${policies} policies, ...`);
}
```

## Why This Works

The lifecycle's parity guarantee (prod matches a fresh replay of `supabase/migrations/`) holds only if the *applied* SQL equals the *graduated* SQL. A human typing a subset breaks that at the one point no tool observes — `supabase_migrations.schema_migrations`, `list_migrations`, and `fresh-replay` all reflect the *files*, never what was pasted into a live console. So the check that closes the gap is a **per-object-class diff of prod against the migration file**, run right after applying. Dropping the missed function realigns prod with the file.

The fingerprint-guard rebase is the mirror image: the guard exists to detect an *unexpected* schema shape on the integration DB, so a *legitimate* schema change (a table drop) must move its floors, or the guard cries wolf. It belongs in the graduation PR because that PR is where the schema shape officially changes.

## Prevention

- **Run the whole prepared file, never a subset.** Prepared files are authored idempotent + transaction-guarded so the full file is always safe to paste. "I'll just run the DROP TABLEs" is where divergence enters.
- **Post-apply, diff prod against the migration by object class**, not just the headline objects: `information_schema.tables` for tables, `pg_proc` for functions, `pg_policies` for policies, `pg_trigger` for triggers. The prod DB (`pg_*` catalogs) is the only source of truth — `list_migrations` cannot see hand-applied SQL (see the related manual-application doc).
- **When a DROP removes RLS-protected tables, rebase `__tests__/integration/global-setup.ts` floors in the graduation PR.** Confirm `vitest (real Postgres)` and `fresh-replay` are green on the rebased floors before merge.
- **Graduate every hand-applied prepared file into `supabase/migrations/`** with an `APPLIED TO PROD <date>` header (via `git mv`, so it's moved not duplicated) — otherwise the baseline keeps CREATE-ing the dropped objects and every fresh replay diverges from prod. This is the graduation half of the lifecycle; the divergence above is what happens when only *part* of the apply half lands.

## Related

- [Supabase migration applied via SQL Editor but not tracked in schema_migrations](./supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — sibling on the CREATE side: hand-applied migrations bypass `schema_migrations`, and non-idempotent DDL then fails the next `db push`. Same root class (hand-run migration drift), opposite operation (create vs drop).
- [Supabase schema baseline & Postgres integration test harness](./supabase-schema-baseline-postgres-integration-test-harness.md) — the harness whose table/policy/secdef fingerprint guard had to be rebased here.
- [Supabase migration alphabetical ordering FK replay fix](./supabase-migration-alphabetical-ordering-fk-replay-fix-2026-05-12.md) — another fresh-replay-vs-prod parity gotcha.
- PR #411 — the retirement that authored the prepared DROP (with the `DROP FUNCTION` + matview guard fixes in the same PR's review-fix commit).
- PR #412 — graduated the prepared file into `supabase/migrations/` and rebased the fingerprint guard.
