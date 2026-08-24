# Prepared (NOT auto-applicable) SQL

Files here are **staged cutover scripts, not migrations**. They must never be
picked up by any replay tooling — CI's fresh replay and the integration
harness both apply `supabase/migrations/*.sql` wholesale, and a timestamped
copy of a file like `PREPARED_set_workspace_id_not_null.sql` would be
*applied* on every fresh build, enforcing NOT NULL constraints production has
not enforced yet.

| File | Gate |
|---|---|
| `PREPARED_set_workspace_id_not_null.sql` | `GET /api/workspaces/cutover-status` shows zero NULL `client_workspace_id` rows on every table — see `the workspace schema and authorization code` ("Cutover Gate") |

_Applied and graduated into `supabase/migrations/`:_
- _`PREPARED_20260720_drop_figma_template_tables.sql` (the Figma-table drop) → `migrations/20260720_drop_figma_template_tables.sql`, hand-run on prod 2026-07-20 after the plan-2026-07-20-003 retirement deployed._
- _`PREPARED_20260721_workspace_automations.sql` (relax `automations.format_spec_id` NOT NULL for the agent-driven engine) → `migrations/20260721_workspace_automations.sql`, applied to prod 2026-07-21 during the PR #416 review._

The operator hand-runs a prepared file in the Supabase SQL Editor when its
gate is met, then renames it INTO `supabase/migrations/` under a timestamped
name with an `APPLIED TO PROD <date>` header — once applied it is a
post-baseline delta, and the replay tooling must apply it too or the test
schemas silently diverge from prod (nullable where prod enforces NOT NULL).
It moves to `supabase/migrations-archive/` only when a later baseline
recapture absorbs it.
