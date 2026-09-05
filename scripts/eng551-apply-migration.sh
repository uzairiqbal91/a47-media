#!/usr/bin/env bash
# ENG-551 — apply the workspace_feed_sources migration, to a NAMED environment.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written.
#
#   verify   read-only identity check: is this staging?
#   apply    run the migration
#   confirm  read back the table, its indexes and its grants
set -euo pipefail

MIGRATION="supabase/migrations/20260905_02_workspace_feed_sources.sql"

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

case "${1:-verify}" in
  verify-production)
    echo "target: $LABEL @ $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -At -c "select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
      || '  feed_articles=' || (select count(*) from feed_articles)
      || '  workspace_feed_sources_exists=' || (select count(*) from information_schema.tables
           where table_schema='public' and table_name='workspace_feed_sources');"
    ;;
  apply-production)
    # Deliberately noisy. This writes to a live client database.
    echo "About to apply $MIGRATION to $LABEL @ $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm-production)
    psql "$DSN" -At -c "select column_name || ' ' || data_type from information_schema.columns
      where table_schema='public' and table_name='workspace_feed_sources' order by ordinal_position;"
    psql "$DSN" -At -c "select indexname from pg_indexes
      where schemaname='public' and tablename='workspace_feed_sources' order by indexname;"
    psql "$DSN" -At -c "select 'rls=' || relrowsecurity from pg_class where relname='workspace_feed_sources';"
    psql "$DSN" -At -c "select 'anon_select=' || has_table_privilege('anon','public.workspace_feed_sources','SELECT')
      || '  authenticated_select=' || has_table_privilege('authenticated','public.workspace_feed_sources','SELECT');"
    psql "$DSN" -At -c "select 'seeded_rows=' || count(*) from public.workspace_feed_sources;"
    ;;
  verify)
    # `feed_idea_cards` is the data discriminator: 0 on staging, hundreds on production.
    echo "target host: $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -At -c "select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
      || '  feed_articles=' || (select count(*) from feed_articles)
      || '  workspace_feed_sources_exists=' || (select count(*) from information_schema.tables
           where table_schema='public' and table_name='workspace_feed_sources');"
    ;;
  apply)
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm)
    psql "$DSN" -At -c "select column_name || ' ' || data_type from information_schema.columns
      where table_schema='public' and table_name='workspace_feed_sources' order by ordinal_position;"
    psql "$DSN" -At -c "select indexname from pg_indexes
      where schemaname='public' and tablename='workspace_feed_sources' order by indexname;"
    psql "$DSN" -At -c "select 'rls=' || relrowsecurity from pg_class where relname='workspace_feed_sources';"
    psql "$DSN" -At -c "select 'anon_select=' || has_table_privilege('anon','public.workspace_feed_sources','SELECT')
      || '  authenticated_select=' || has_table_privilege('authenticated','public.workspace_feed_sources','SELECT');"
    psql "$DSN" -At -c "select 'seeded_rows=' || count(*) from public.workspace_feed_sources;"
    ;;
  *) echo "usage: $0 <verify|apply|confirm|verify-production|apply-production|confirm-production>" >&2; exit 1 ;;
esac
