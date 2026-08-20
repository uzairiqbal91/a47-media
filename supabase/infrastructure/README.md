# Supabase infrastructure SQL

SQL in this directory configures Supabase-managed schemas such as
`storage.buckets`. It is kept outside `supabase/migrations/` because the
repository's real-Postgres replay harness intentionally contains only the
public schema.

Files must be idempotent and are applied through the Supabase infrastructure
deployment lane or SQL editor. Application deployments that depend on a file
must verify it has been applied before shipping.

Files named `*_finalize_*` are ordered contract steps, not additive setup. Apply
their associated expand/migrate/contract runbook and gates first; they may revoke
legacy access that an older application still needs.

The voice-clone storage rollout uses `20260820_freeze_voice_clone_writes.sql`
before manifest preparation. Run `20260820_restore_voice_clone_writes.sql` only
for a rollback before the final security contract is applied.
