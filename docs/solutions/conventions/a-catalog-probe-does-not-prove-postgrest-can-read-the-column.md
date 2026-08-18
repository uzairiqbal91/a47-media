---
title: "A catalog probe does not prove PostgREST can read the column"
date: 2026-08-13
category: conventions
module: supabase/migrations
problem_type: convention
component: development_workflow
severity: high
applies_when:
  - "A PR's diff adds a column name to any supabase-js `.select()` string, including inside an embedded resource block"
  - "You are about to declare a hand-applied production migration verified on the strength of an information_schema query"
  - "You are deciding whether a migration is safe to apply ahead of the code that reads it"
  - "You are about to cite a CI check's colour as evidence for or against a merge"
tags:
  - postgrest
  - supabase
  - migrations
  - schema-cache
  - deploy-ordering
  - verification
related_components:
  - src/lib/lens/approved-lens.ts
  - src/lib/automation/pipeline.ts
  - src/lib/automation/orchestrator.ts
  - database
  - development_workflow
---

# A catalog probe does not prove PostgREST can read the column

## Context

The rule "apply the migration before the code that reads it deploys" is **already written down
in this repo, four times over** — see [Related](#related). This document does not restate it.

It exists because of what PR #564 showed on 2026-08-13: the rule being known was not enough, and
the verification every one of those four docs prescribes is **not sufficient**.

PR #564 was queued for merge. The branch had begun selecting six columns that did not exist in
production: five `writer_*` columns on `lens_versions` and `research_posture` on `news`. The merge
commit touched no `.sql` files — the migrations were already sitting in the tree, committed and
unapplied. Push to `main` auto-deploys, so merging would have taken three product surfaces down
within minutes: content generation (all three `pipeline.ts` stages, plus `prepareRun`), client
onboarding (which resolves the approved lens through `VERSION_COLUMNS`), and the Mission Control
roster (which reads `DEFINITIVE_BATCH_COLUMNS`).

Two details make this worth its own entry rather than a fifth copy of the ordering rule:

**The rule was known, stated, and still under-scoped.** PR #564's own body carried a Rollout note:
*"Apply the run-generation-context server-managed migration before enabling the feature, then audit
workspaces for a canonical non-archived Master Lens."* The author knew a migration had to precede
the feature and wrote it down. It named one of the three migrations. The five `lens_versions`
writer columns — the ones on every live read path — were the set that got missed. So the corrective
is not "write the rule down again". It is **enumerate the columns mechanically from the diff**,
because prose scoped by hand under-counts.

**This keeps happening.** The ordering rule has been independently rediscovered on #511, #515,
#517 and #535/#536, and on #517 it was written into the migration file *backwards* — documented as
"run AFTER the deploy" when the code read the new columns — and caught only by a human review
round. Production escaped that one by accident: the migration had already been applied early so
the confirmation UI could be smoke-tested. (session history)

## Guidance

### 1. Enumerate the columns from the diff, not from memory

Do not ask "does this PR need a migration?" Ask "which column names does this diff add to a select
string?" and answer it mechanically.

```bash
git diff main...HEAD -- 'src/**/*.ts' 'src/**/*.tsx' | grep -E '^\+' | grep -E '\.select\(|_[a-z]+,|^\+\s+[a-z_]+,'
```

Include embedded resource blocks — `lens_versions!runs_lens_version_id_fkey ( ... )` nested inside
a `runs` select is parsed and validated by PostgREST exactly like a top-level list. A nested
column list is not a softer target.

Then confirm every name against production before merging. Fewer rows back than names in means
**do not merge**.

### 2. Verify through PostgREST, not through the catalog

This is the part no existing doc in this repo covers, and it is the part that corrects them.

PostgREST maintains **its own schema cache**. A column can be fully present in
`information_schema.columns` — the `ALTER TABLE` committed, `psql` sees it, `\d` lists it — while
the REST layer still rejects a select naming it, because the cache has not reloaded.

So a green catalog probe is **not** proof that production works *for a read the app performs*. It
answers a question about Postgres; the application talks to PostgREST.

Be precise about when this bites, because the catalog is the right instrument for other questions
and swapping it out would be a downgrade. A catalog probe is **sufficient** when the question is
"did this DDL actually run" — verifying a `DROP` landed, or that an object exists so the next apply
will not hit `duplicate_object`. A REST probe cannot answer those at all: a dropped object leaves
nothing to select. It is **insufficient** for exactly one question — "can the app read this
column" — because PostgREST answers that from a cache the catalog does not control.

The check that settles it is an HTTP round-trip to the REST endpoint:

```bash
curl -s -o /dev/null -w "HTTP %{http_code}\n" \
  "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/lens_versions?select=id,writer_max_paragraph_words,writer_research_posture&limit=1" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $NEXT_PUBLIC_SUPABASE_ANON_KEY"
```

- **`HTTP 200`** — the schema cache has the columns. Safe to merge.
- **`HTTP 400`** — it does not, whatever `information_schema` says.

**The `-o /dev/null` is deliberate.** The body is empty (`[]`) in *both* cases, because RLS blocks
anonymous reads on these tables. An empty body is not a failure signal here, and reading it as one
inverts the check. Only the status code carries information.

If you get a 400 after the DDL has demonstrably committed, the cache has not reloaded yet — wait
and re-run, or issue `NOTIFY pgrst, 'reload schema';`. Do not proceed on the catalog's word.

### 3. Know why the blast radius is total, not partial

A `.select('a, b, c')` compiles to a PostgREST query naming `a`, `b`, `c`. If `c` does not exist,
PostgREST rejects the **entire request** with HTTP 400. It does not return rows with `c: null`. It
does not return `a` and `b` and skip `c`. There is no partial result and no graceful degradation.

This is why "we'll migrate shortly after" is not a degraded mode **for an unconditional select** — it
is an outage. And because `src/lib/lens/approved-lens.ts:116` (`VERSION_COLUMNS`) and `:205`
(`DEFINITIVE_BATCH_COLUMNS`) are each a single comma-joined string — 21 and 18 columns as of
2026-08-18, up from 18 and 15 when this was written — one missing name kills every column in that
select, not just its own. The literals only ever grow, so the blast radius grows with them.

The scope of that sentence matters, because it has been read as "therefore a seam cannot be built to
survive a missing column", which is false. PostgREST offers no *automatic* degradation; a caller can
still provide its own. Where a migration is applied by hand and the window is real, the pattern is to
compose the select from a flag and retry once on the column-missing error codes (`42703` on a read,
`PGRST204` on a write) — see
[`an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md`](an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md),
which does exactly that on three seams. That is a deliberate belt for an accidental merge-first
window, not a licence to skip the ordering this document argues for: in the degraded window the
feature is silently absent, which is its own cost.

The prior write-up closest to this one describes the same situation as the code *"500s in
production"*. The actual behaviour is a 400 and a wholesale read failure.

### 4. Establish the forward-compatibility precondition before inverting the order

Applying ahead of the merge is safe **only** when the DDL is invisible to the code already running
in production. Check it explicitly rather than assuming it:

- **Additive nullable columns** — `ADD COLUMN IF NOT EXISTS`, no `NOT NULL`, no default. Deployed
  selects do not name them, so they cannot see them.
- **A CHECK constraint is the riskier half.** `20260812_news_research_posture.sql` adds
  `CHECK (research_posture IS NULL OR research_posture IN ('evergreen', 'current_news'))`. That is
  forward-compatible *because it admits NULL* — every existing row is NULL and no deployed writer
  sets the column. A CHECK that rejected NULL would have broken every live insert into `news` the
  moment it committed, before any code shipped.
- **`CREATE OR REPLACE` on a trigger function is the dangerous case**, because the new body binds
  already-deployed writers instantly. It is safe only if the guarded set strictly *widens*.

Prove the widening against production rather than reading it off the file — a migration that
described itself as a safe widening has narrowed a live set here before, because its allowed-set
was guessed from the branch:

```sql
select string_agg(distinct m[1], ', ' order by m[1]) as guarded_columns
from pg_proc p, regexp_matches(p.prosrc, 'NEW\.([a-z_]+)', 'g') m
where p.proname = 'runs_block_workspace_reanchor';
```

For PR #564: `client_workspace_id, metadata` before →
`brand_context_cache, client_workspace_id, lens_version_id, metadata, news_id` after. Read it as a
**set comparison, not a count** — a set that changed rather than grew is a narrowing wearing a
bigger number.

Where the precondition does not hold — a `NOT NULL` column with no default, a narrowing CHECK, a
dropped or renamed column, a trigger replacement that tightens — apply-first is not safe either,
and the change needs an expand/contract split across two deploys.

## Why This Matters

**Nothing in CI knows the state of the production database.** `migrations-fresh-replay` replays
migration *files* onto a fresh baseline; it asserts that the files are internally valid, never that
they were applied to prod. Even fully healthy and green, it would not have caught PR #564. That
distinction matters because a reviewer on an earlier PR asserted *"CI replays every migration from
scratch, so the guard is exercised pre-merge"* and used it to justify a GO. (session history)

On top of that structural gap, the job has had two separate ways of producing no signal at all. The
first is closed: until PR #388 a filename gate self-skipped every step and reported SUCCESS, and the
workflow's own header at `.github/workflows/migrations-fresh-replay.yml:13-22` now records that
post-mortem — the gate is gone and no dash-dated file remains in `supabase/migrations/`. The second
is live: on 2026-08-13 the job was red because it never started, the GitHub Actions billing block,
where every job reports `steps: 0`. A never-started job and a genuinely-failing job are the same
colour in the UI. Read the **step count**, not the colour (auto memory [claude]:
`github-actions-billing-block-diagnostic`; the block flip-flops, so re-check it every time rather
than assuming).

**Preview deployments cannot catch this.** Vercel Development, Preview and Production all share one
Supabase database, so a preview build of a PR whose columns are not yet on prod runs against the
same schema production does. "Test it on the preview first" cannot surface a missing column — and
conversely, every preview smoke test writes real production data. (session history)

## When to Apply

1. A PR's diff adds a column name to a `.select()` string — including inside an embedded resource block.
2. A PR touches `VERSION_COLUMNS` or `DEFINITIVE_BATCH_COLUMNS` in `src/lib/lens/approved-lens.ts`,
   or any of the three selects in `src/lib/automation/pipeline.ts`. A binding test keeps those five
   sites in sync, so a change to one is a change to all five, and all five are live read paths.
3. You are about to call a hand-applied production migration "verified".
4. You are about to cite a CI check's colour as evidence for or against a merge.

Not applicable to code-only PRs that touch no select strings, or to non-additive schema changes,
which need expand/contract rather than reordering.

## Examples

The sequence that made PR #564 a non-event:

```bash
# 1. Apply. All three are re-run-safe, but not all by the same mechanism: the two column
#    migrations are BEGIN/COMMIT wrapped and IF NOT EXISTS guarded; the trigger one has no
#    transaction wrapper and adds no columns — it is idempotent via CREATE OR REPLACE
#    FUNCTION, DROP TRIGGER IF EXISTS, and repeatable REVOKE/GRANT.
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20260811_lens_article_requirements_and_run_context.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20260812123204_runs_generation_context_server_managed.sql
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20260812_news_research_posture.sql
```

```sql
-- 2. Catalog check — necessary, NOT sufficient
select table_name, column_name
from information_schema.columns
where (table_name, column_name) in (
  ('lens_versions', 'writer_max_paragraph_words'),
  ('lens_versions', 'writer_opening_summary_enabled'),
  ('lens_versions', 'writer_opening_summary_bullet_count'),
  ('lens_versions', 'writer_opening_summary_max_words_per_bullet'),
  ('lens_versions', 'writer_research_posture'),
  ('news',          'research_posture')
);
```

```bash
# 3. The check that actually gates the merge — 200, not 400
curl -s -o /dev/null -w "HTTP %{http_code}\n" \
  "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/news?select=news_id,research_posture&limit=1" \
  -H "apikey: $NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $NEXT_PUBLIC_SUPABASE_ANON_KEY"
```

```bash
# 4. Only then merge. Confirm the red checks never started before discounting them.
gh api repos/A47-AI/a47-newsroom-platform-andre/actions/jobs/<job-id> \
  --jq '{name, conclusion, steps: (.steps | length)}'
```

The counterfactual is the whole point: the same three migrations, run twenty minutes later, would
have been a multi-surface production outage rather than a non-event.

> **A second, larger hazard on these same five columns — and neither probe above measures it.**
> Applying the migration is the risk this document closes. **Populating** the columns is the one it
> does not mention: those five are read as an all-or-nothing group whose non-NULL presence flips a
> confirmation from `legacy` to `complete`, which armed a validate-repair-**throw** arm in the
> generation pipeline. A catalog probe and a PostgREST probe both answer "can we read it"; neither
> asks what writing a value *switches on*. On 2026-08-17 one operator confirmation destroyed three
> articles. That arm was fixed the same evening (PR #596) and now saves the piece and flags it, so
> the blast radius today is a flagged article rather than a lost one — the probe gap the inset names
> is unchanged. See
> [`a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md`](a-prefill-can-arm-a-code-path-that-has-never-run-in-production.md).

## Related

- [`a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md`](a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md)
  — the same move in a different domain: §2 there derives a comparator's test cases from what the
  *downstream consumer* reads rather than from what the instrument extracts, which is §2 here
  applied to a measurement rather than to a schema.

The ordering rule itself is already stated in these four — this document deliberately does not
restate it:

- [`../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md`](../workflow-issues/fork-pr-read-only-no-ff-merge-landing.md)
  — Step 3.5, *"never ship code whose first prod request hits a missing column."* Its verification
  is a catalog probe and it describes the failure as a 500; both need the correction above.
- [`../code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md`](../code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md)
  — the general form: *"Code can depend on schema; schema cannot depend on code that hasn't shipped yet."*
- [`../database-issues/supabase-check-constraint-missing-cas-status.md`](../database-issues/supabase-check-constraint-missing-cas-status.md)
  — the write-side form of the same ordering rule.
- [`../../runbooks/phase0-migrations.md`](../../runbooks/phase0-migrations.md) — the operational home.

And this one is the case where the hazard actually shipped, rather than a statement of the rule —
note that its prevention prescribes verifying *after* merging, which the above inverts:

- [`../integration-issues/supabase-lease-migration-not-deployed-clients-generate-409-2026-05-12.md`](../integration-issues/supabase-lease-migration-not-deployed-clients-generate-409-2026-05-12.md)
  — its reusable diagnostic decodes PGRST202/PGRST205 but has no entry for the missing-column case.

Supporting context:

- [`../database-issues/prepared-migration-partial-apply-prod-divergence.md`](../database-issues/prepared-migration-partial-apply-prod-divergence.md)
  — reaches the same conclusion about `fresh-replay` from schema drift rather than a dead job.
- [`../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md`](../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md)
  — the same job's earlier self-skip-green mode, closed by PR #388.
- [`../database-issues/agent-tasks-status-check-migration-narrowed-live-constraint.md`](../database-issues/agent-tasks-status-check-migration-narrowed-live-constraint.md)
  — the limit case on "it only widens": verify against prod, do not assert from the file.
- [`../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md`](../database-issues/supabase-migration-manual-application-not-tracked-in-schema-migrations.md)
  — repo state and prod state are independent facts.
- [`../workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md`](../workflow-issues/a-red-main-turns-inherited-into-a-rubber-stamp.md)
  — reasoning about red CI; its taxonomy assumes the job ran.
- [`../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md`](../test-failures/focused-runs-miss-a-count-assertion-a-stacked-unit-grew.md)
  — the `steps=0` triage, recorded the same day.
- [`../security-issues/story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md`](../security-issues/story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md)
  — probe prod, do not trust a doc's claim that a migration was applied.
- [`../runtime-errors/postgrest-ambiguous-join-content-feed.md`](../runtime-errors/postgrest-ambiguous-join-content-feed.md)
  — prior art that an unresolvable name in a select fails the whole request.
