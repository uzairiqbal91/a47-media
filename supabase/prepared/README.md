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

The operator hand-runs a prepared file in the Supabase SQL Editor when its
gate is met, then moves it to `supabase/migrations-archive/` with an
`APPLIED TO PROD <date>` header.
