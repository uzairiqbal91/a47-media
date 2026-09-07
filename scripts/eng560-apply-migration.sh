#!/usr/bin/env bash
# ENG-560 — apply the editorial_routine_events migration, to a NAMED environment.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written. Modelled on
# `eng551-apply-migration.sh`; the only differences are the migration path and what `confirm` reads.
#
#   verify   read-only identity check: is this staging?
#   apply    run the migration
#   confirm  read back the table, its indexes, its RLS and its grants
set -euo pipefail

MIGRATION="supabase/migrations/20260907_01_editorial_routine_events.sql"
TABLE="editorial_routine_events"

# Production is opt-in by a SEPARATE verb, never a flag on the staging path. `apply` can only ever
# reach staging, so a slip repeats a no-op on a branch rather than writing to live client data.
case "${1:-verify}" in
  *-production)
    VAR=SUPABASE_DB_URL; EXPECT_CLUSTER='aws-1-'; LABEL=PRODUCTION ;;
  *)
    VAR=SUPABASE_STAGING_DB_URL; EXPECT_CLUSTER='aws-0-'; LABEL=staging ;;
esac

# `|| true` is load-bearing under `set -euo pipefail`: a missing variable makes `grep` exit 1,
# `pipefail` propagates it, and the script died HERE — before the friendly message below could
# print. The operator of a script whose whole purpose is explicit targeting got a silent exit 1.
DSN="$(grep -E "^${VAR}=" .env.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"'"'"'' || true)"
if [ -z "$DSN" ]; then echo "$VAR not found in .env.local" >&2; exit 1; fi

# The clusters genuinely differ — staging answers on aws-0, production on aws-1. Refuse outright
# rather than trust that the right variable was read.
case "$DSN" in
  *${EXPECT_CLUSTER}*) : ;;
  *) echo "REFUSING: $VAR does not look like the $LABEL cluster (expected ${EXPECT_CLUSTER})" >&2; exit 1 ;;
esac

host() { echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//'; }

# `editorial_routines` must ALREADY exist — this migration's FK points at it. Reported rather than
# assumed, because the failure otherwise arrives as a bare 42P01 mid-transaction.
identity() {
  echo "target: $LABEL @ $(host)"
  psql "$DSN" -At -c "select 'editorial_routines_exists=' || (select count(*) from information_schema.tables
       where table_schema='public' and table_name='editorial_routines')
    || '  routines=' || (select count(*) from public.editorial_routines)
    || '  ${TABLE}_exists=' || (select count(*) from information_schema.tables
       where table_schema='public' and table_name='${TABLE}');"
}

confirm() {
  psql "$DSN" -At -c "select column_name || ' ' || data_type from information_schema.columns
    where table_schema='public' and table_name='${TABLE}' order by ordinal_position;"
  psql "$DSN" -At -c "select indexname from pg_indexes
    where schemaname='public' and tablename='${TABLE}' order by indexname;"
  psql "$DSN" -At -c "select 'rls=' || relrowsecurity from pg_class where relname='${TABLE}';"
  psql "$DSN" -At -c "select 'policies=' || count(*) || ' cmd=' || coalesce(string_agg(polcmd::text, ','), '-')
    from pg_policy where polrelid = 'public.${TABLE}'::regclass;"
  # The one that matters: no browser-scoped role may reach this table.
  psql "$DSN" -At -c "select 'anon_select=' || has_table_privilege('anon','public.${TABLE}','SELECT')
    || '  authenticated_select=' || has_table_privilege('authenticated','public.${TABLE}','SELECT');"
  psql "$DSN" -At -c "select 'rows=' || count(*) from public.${TABLE};"
}

case "${1:-verify}" in
  verify|verify-production) identity ;;
  apply-production)
    # Deliberately noisy. This writes to a live client database.
    echo "About to apply $MIGRATION to $LABEL @ $(host)"
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  apply) psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION" ;;
  confirm|confirm-production) confirm ;;
  *) echo "usage: $0 <verify|apply|confirm|verify-production|apply-production|confirm-production>" >&2; exit 1 ;;
esac
