---
title: A "superset" CHECK-constraint migration silently narrowed the live prod set
date: 2026-07-24
last_updated: 2026-08-17
category: database-issues
module: agent-runtime
problem_type: database_issue
component: database
symptoms:
  - "Migration self-described as a safe superset (drops no guard) actually omits values the live prod constraint allows"
  - "Postgres 23514 would fire on future writes of a dropped status (running/waiting/needs_reconciliation) by the out-of-band durable runtime"
  - "ADD CONSTRAINT passes review-time validation because zero current rows violate the narrower set, so the breakage is deferred to the next write"
  - "The migration was also unnecessary because the status it claimed prod rejected (processing) is already in the live set"
root_cause: config_error
resolution_type: migration
severity: high
pr: "#433"
tags: [check-constraint, agent-tasks, migration, prod-ddl-drift, status-vocabulary, postgres-23514, superset-check, pg-get-constraintdef]
---

# A "superset" CHECK-constraint migration silently narrowed the live prod set

## Problem

A `DROP CONSTRAINT` / `ADD CONSTRAINT` migration on `public.agent_tasks_status_check` — self-described in its own comment as a safe widening ("only widens the allowed set … changes no row and drops no guard the app relies on") — actually **dropped three status values that the live prod constraint already allowed**. Its allowed-set was guessed from the branch's own status vocabulary plus an assumed durable-runtime list, rather than probed from prod, where the constraint had already drifted to a wider set via out-of-band DDL. Merging it would have caused Postgres `23514` (check-constraint violation) on every future write of a dropped status by the still-active durable runtime.

## Symptoms

- The migration comment asserted a clean "superset," but the `CHECK` listed **13** values while the LIVE prod constraint (`pg_get_constraintdef`) allowed **16**.
- The three omitted values — `running`, `waiting`, `needs_reconciliation` — are actively written by an out-of-band durable runtime (live `agent_tasks` rows in `queued`/`dispatching` proved a writer for those values existed). Note the limit of that inference: a status proves a write happened, never that the run behind it is progressing — see Related Issues.
- `ALTER TABLE … ADD CONSTRAINT` **validated fine at review time** (zero current rows violated the narrower set) — the breakage was deferred to the next write of a dropped status, invisible at apply time.
- The migration was also **unnecessary for its stated goal**: `processing` (the status its commit message said prod was rejecting) is already in the live set — prod had been hand-widened out of band after the original 500.

## What Didn't Work

- **Trusting the migration's own comment / commit message.** It described intent ("superset"), not the verified live state. Intent was wrong.
- **Deriving the "full" allowed-set from the committed baseline or the branch's write-sites.** The baseline dump (`supabase/baseline/0001_public_schema.sql`) defines only 7 values, and this branch only writes 7 — both under-count the live prod set (16), because prod DDL is hand-applied and drifts from the committed migration history.
- **Relying on ADD CONSTRAINT validation to catch it.** Validation only checks *existing* rows. A constraint that is valid for today's rows can still reject tomorrow's legitimate writes from another system.

## Solution

Probe the live constraint definition first, then write a constraint that is a TRUE superset (union of the live set and the branch's writes), inside one atomic block. (Verified live via prod probe during PR #433 review; the fix shipped in PR #433, merged to main, as `supabase/migrations/20260723_fix_agent_tasks_status_check.sql` — whose header records the 13-vs-16 narrowing inline, so the next editor hits the reasoning before the list.)

```sql
-- PROBE FIRST (against prod) — do not guess the allowed-set:
--   SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--     WHERE conrelid = 'public.agent_tasks'::regclass AND contype = 'c';
--   SELECT DISTINCT status FROM agent_tasks;
-- Probe by TABLE, never by a single conname — see "Two guards, not one" below.

DO $$
BEGIN
  ALTER TABLE public.agent_tasks
    DROP CONSTRAINT IF EXISTS agent_tasks_status_check;

  ALTER TABLE public.agent_tasks
    ADD CONSTRAINT agent_tasks_status_check
    CHECK (status IN (
      -- this branch's lifecycle
      'pending', 'processing', 'executing', 'paused', 'completed', 'failed', 'cancelled',
      -- durable-runtime lifecycle present in LIVE prod rows
      'queued', 'dispatching', 'cancelling', 'in_flight', 'done', 'incomplete',
      -- were being DROPPED by the 13-value "superset" — restored
      'running', 'waiting', 'needs_reconciliation'
    ));
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
```

### Two guards, not one

`agent_tasks` carries **two** status CHECKs, and this doc originally documented only the outer one.
`agent_tasks_workflow_status_check` (`supabase/migrations/20260722090000_agent_workflow_production.sql:58-64`)
pins any row whose `runtime = 'workflow-agent-v1'` to nine states — `queued`, `dispatching`,
`running`, `waiting`, `cancelling`, `completed`, `failed`, `cancelled`, `needs_reconciliation` —
and every task created today sets exactly that runtime.

So the 16-value constraint above is the **legacy envelope**, not the live vocabulary; the writer
side agrees, defining those same nine and nothing else (`src/lib/agent/durable/contracts.ts:8-17`).
Widening one guard without the other still raises 23514.

Confirmed against production on 2026-08-17: both constraints are present, `agent_tasks_status_check`
holds all 16 values and `agent_tasks_workflow_status_check` holds the nine. Probing by a single
`conname` — as the original recipe here did — would have shown the first and missed the second,
which is this doc's own lesson applied one level up.

Wrapping the `DROP` + `ADD` in a single `DO $$ … $$` block makes them execute as one statement, so the pair is atomic even under a manual per-statement `psql` apply — there is never a window where `agent_tasks` has no status guard, and if the `ADD` ever fails validation the `DROP` rolls back with it.

## Why This Works

- A `CHECK` that is a genuine superset of the **live** set can only *widen*: no current or in-flight row can violate it, and neither code path (this app's in-request agent loop **or** the out-of-band durable runtime) gets a write rejected. On prod it is a verified no-op; on a narrower baseline/CI it widens to accept the branch's inserts.
- The defect was epistemic, not syntactic. The allowed-set was drawn from the wrong source. `pg_get_constraintdef` is the only authority for what the live constraint actually permits, precisely because this project's DDL is applied by hand and diverges from the repo's migration/baseline history.

## Prevention

- **Before any DROP/ADD or realign of a CHECK constraint, probe the LIVE definition** with `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = '<name>'` and `SELECT DISTINCT <col> …`. Never derive the allowed-set from the migration comment, the baseline dump, or the current branch's write-sites alone.
- **A migration that claims to "widen" / be a "superset" must be a superset of the *live* set, not the assumed one.** Diff proposed-vs-live; if any live value is missing, it is a narrowing — treat that as a merge blocker.
- **Wrap DROP + ADD of a constraint in a single `DO $$ … $$` block** (or explicit `BEGIN;`/`COMMIT;`) so a per-statement manual apply cannot strand the table guard-less, and a failed re-add rolls the drop back.
- **Treat "the ADD validated" as necessary but not sufficient.** Validation checks existing rows, not future legitimate writes from other systems that share the table.
- **Scrutinize unrelated DDL riding in a feature PR.** This constraint change rode inside a hero-image/watermark PR; a reviewer focused on the feature can skim past a data-integrity DDL change. Split it out, or call it out explicitly so the schema change gets its own scrutiny.

## Related Issues

- [`../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md`](../integration-issues/workflow-devkit-step-arg-serialization-rejects-function-options.md) — the reciprocal of the status-as-evidence inference above. There, rows sat at `running` with zero completed steps and no error row at all, because the failure preceded the first write. A status is written *before* the work it names, so a row at `running` is evidence a writer ran, never that the run is alive.

- **PR #433** — the multi-agent review caught the narrowing before it shipped; fix merged to main.
- **It recurred the next day, on the same constraint.** `supabase/migrations/20260724021800_fix_agent_tasks_workflow_status_constraint.sql` had to re-assert the same 16-value union because *"the live constraint drifted after the WorkflowAgent migration and rejected the `acquire_agent_compute_slot` transition from `dispatching` -> `running`"*. Probing once does not immunise a constraint another system's DDL also touches — re-probe on every change, not once per lesson.
- [`../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md`](../conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md) — generalises this beyond CHECKs to any "it only widens" claim (including a `CREATE OR REPLACE` trigger's guarded column set): read the probe as a **set comparison, not a count**, because a set that changed rather than grew is a narrowing wearing a bigger number.
- [supabase-check-constraint-missing-cas-status.md](./supabase-check-constraint-missing-cas-status.md) — sibling class: a CHECK constraint *missing* a needed status → 23514 (there the status was never added; here live-allowed values were actively dropped).
- [supabase-migration-manual-application-not-tracked-in-schema-migrations.md](./supabase-migration-manual-application-not-tracked-in-schema-migrations.md) — why the live constraint drifts from the repo: DDL is applied manually and not tracked in migration history.
- [prepared-migration-partial-apply-prod-divergence.md](./prepared-migration-partial-apply-prod-divergence.md) — the broader prod-divergence hazard this is one instance of.
