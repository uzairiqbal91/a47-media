#!/usr/bin/env bash
# ENG-531 — apply the daily-editorial-routine migration, to a NAMED environment.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written.
#
#   verify   read-only identity check: is this staging?
#   apply    run the migration
#   confirm  read back the six tables, their policies and the widened notification CHECK
set -euo pipefail

MIGRATION="supabase/migrations/20260905_01_editorial_routines.sql"

TABLES="'editorial_routines','daily_plans','daily_plan_items','daily_plan_events','editorial_routine_runs','editorial_weekly_reviews'"

# Production is opt-in by a SEPARATE verb, never a flag on the staging path. `apply` can only ever
# reach staging, so a slip repeats a no-op on a branch rather than writing to live client data.
case "${1:-verify}" in
  *-production)
    VAR=SUPABASE_DB_URL; EXPECT_CLUSTER='aws-1-'; LABEL=PRODUCTION ;;
  *)
    VAR=SUPABASE_STAGING_DB_URL; EXPECT_CLUSTER='aws-0-'; LABEL=staging ;;
esac

DSN="$(grep -E "^${VAR}=" .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'')"
if [ -z "$DSN" ]; then echo "$VAR not found in .env.local" >&2; exit 1; fi

# The clusters genuinely differ — staging answers on aws-0, production on aws-1. Refuse outright
# rather than trust that the right variable was read.
case "$DSN" in
  *${EXPECT_CLUSTER}*) : ;;
  *) echo "REFUSING: $VAR does not look like the $LABEL cluster (expected ${EXPECT_CLUSTER})" >&2; exit 1 ;;
esac

# The data discriminator: `feed_idea_cards` is empty on staging and holds hundreds of rows on
# production. Read it BEFORE writing, on both paths.
IDENTITY_SQL="select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
  || '  client_workspaces=' || (select count(*) from client_workspaces)
  || '  editorial_routines_exists=' || (select count(*) from information_schema.tables
       where table_schema='public' and table_name='editorial_routines');"

CONFIRM_SQL="select table_name from information_schema.tables
  where table_schema='public' and table_name in (${TABLES}) order by 1;"

CONFIRM_RLS_SQL="select c.relname || ' rls=' || c.relrowsecurity || ' policies=' ||
    (select count(*) from pg_policy p where p.polrelid = c.oid)
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname='public' and c.relname in (${TABLES}) order by 1;"

CONFIRM_GRANTS_SQL="select coalesce(string_agg(distinct table_name || ':' || grantee, ', '), 'none (correct)')
  from information_schema.role_table_grants
  where table_schema='public' and grantee in ('anon','authenticated')
    and table_name in (${TABLES});"

CONFIRM_NOTIFY_SQL="select pg_get_constraintdef(oid) from pg_constraint where conname='notifications_type_check';"

case "${1:-verify}" in
  verify-production)
    echo "target: $LABEL @ $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -At -c "$IDENTITY_SQL"
    ;;
  apply-production)
    # Deliberately noisy. This writes to a live client database.
    echo "About to apply $MIGRATION to $LABEL @ $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm-production)
    psql "$DSN" -At -c "$CONFIRM_SQL"
    psql "$DSN" -At -c "$CONFIRM_RLS_SQL"
    psql "$DSN" -At -c "$CONFIRM_GRANTS_SQL"
    psql "$DSN" -At -c "$CONFIRM_NOTIFY_SQL"
    ;;
  verify)
    echo "target host: $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -At -c "$IDENTITY_SQL"
    ;;
  apply)
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm)
    psql "$DSN" -At -c "$CONFIRM_SQL"
    psql "$DSN" -At -c "$CONFIRM_RLS_SQL"
    psql "$DSN" -At -c "$CONFIRM_GRANTS_SQL"
    psql "$DSN" -At -c "$CONFIRM_NOTIFY_SQL"
    ;;
  *) echo "usage: $0 <verify|apply|confirm|verify-production|apply-production|confirm-production>" >&2; exit 1 ;;
esac
