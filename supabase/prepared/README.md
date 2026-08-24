# Prepared (NOT auto-applicable) SQL

Files here are **staged cutover scripts, not migrations**. They must never be
picked up by any replay tooling — CI's fresh replay and the integration
harness both apply `supabase/migrations/*.sql` wholesale, and a timestamped
copy of a file like `PREPARED_set_workspace_id_not_null.sql` would be
*applied* on every fresh build, enforcing NOT NULL constraints production has
not enforced yet.

| File | Gate |
|---|---|
| `PREPARED_set_workspace_id_not_null.sql` | `GET /api/workspaces/cutover-status` shows zero NULL `client_workspace_id` rows on every table — see `docs/WORKSPACE-MODEL.md` ("Cutover Gate") |

_Applied and graduated into `supabase/migrations/`:_
- _ENG-404, all applied to prod and graduated 2026-08-24:_
  - _`PREPARED_20260824_client_workspaces_languages_website.sql` → `migrations/20260824_01_…` (language menu + website, both added to the write guard; backfill: 9 `en`→`{en}`, 1 `ms`→`{ms,en}`, 30 null-language rows left null, 3 websites filled, 0 conflicting)._
  - _`PREPARED_20260824_compliance_ruleset_release_state.sql` → `migrations/20260824_02_…` (rulebook release state; every existing row lands unapproved, so the jurisdiction dropdown starts empty)._
  - _`PREPARED_20260824_writer_input_records.sql` → `migrations/20260824_03_…` (writer-inputs records table; service-role writes, creator/staff read)._
  - _`PREPARED_20260824_rulebook_AE-CMA.sql` → `migrations/20260824_05_…` (UAE MAINLAND rulebook, 15 rules — the regime the one broken regulated client answers to). **Applied is not approved**; partial, carries three NEEDS-LEGAL notes._
  - _`PREPARED_20260824_rulebook_AE-CMA.sql` → `migrations/20260824_05_…` (UAE MAINLAND rulebook, 15 rules — the regime the one broken regulated client answers to). **Applied is not approved**; partial, carries three NEEDS-LEGAL notes._
  - _`PREPARED_20260824_rulebook_AE-DFSA.sql` → `migrations/20260824_04_…` (DFSA rulebook v2, superseding the 2026-06-19 placeholder). **Applied is not approved** — `is_approved` is still false, so DFSA is not offered in the dropdown._
- _`PREPARED_20260720_drop_figma_template_tables.sql` (the Figma-table drop) → `migrations/20260720_drop_figma_template_tables.sql`, hand-run on prod 2026-07-20 after the plan-2026-07-20-003 retirement deployed._
- _`PREPARED_20260721_workspace_automations.sql` (relax `automations.format_spec_id` NOT NULL for the agent-driven engine) → `migrations/20260721_workspace_automations.sql`, applied to prod 2026-07-21 during the PR #416 review._

The operator hand-runs a prepared file in the Supabase SQL Editor when its
gate is met, then renames it INTO `supabase/migrations/` under a timestamped
name with an `APPLIED TO PROD <date>` header — once applied it is a
post-baseline delta, and the replay tooling must apply it too or the test
schemas silently diverge from prod (nullable where prod enforces NOT NULL).
It moves to `supabase/migrations-archive/` only when a later baseline
recapture absorbs it.
