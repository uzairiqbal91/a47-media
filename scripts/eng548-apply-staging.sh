#!/usr/bin/env bash
# ENG-548 — apply the constraint-receipt migration to STAGING only.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written.
#
#   verify   read-only identity check: is this staging?
#   apply    run the migration
#   confirm  read back the column
set -euo pipefail

MIGRATION="supabase/migrations/20260904_01_constraint_receipt.sql"
DSN="$(grep -E '^SUPABASE_STAGING_DB_URL=' .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'')"

if [ -z "$DSN" ]; then echo "SUPABASE_STAGING_DB_URL not found in .env.local" >&2; exit 1; fi

# The two clusters differ: staging is aws-0, production is aws-1. Refuse outright rather than
# trust that the right variable was read.
case "$DSN" in
  *aws-0-*) : ;;
  *) echo "REFUSING: DSN does not look like the staging cluster (expected aws-0)" >&2; exit 1 ;;
esac

case "${1:-verify}" in
  verify)
    echo "target host: $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -At -c "select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
      || '  daman_compliance_rows=' || (select count(*) from compliance_workspace_config
           where client_workspace_id = 'c662e7ca-c1d5-466a-b71a-d4bf0dcb1aab')
      || '  constraint_receipt_exists=' || (select count(*) from information_schema.columns
           where table_name='content_outputs' and column_name='constraint_receipt');"
    ;;
  apply)
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm)
    psql "$DSN" -At -c "select column_name || ' ' || data_type from information_schema.columns
      where table_name='content_outputs' and column_name='constraint_receipt';"
    psql "$DSN" -At -c "select indexname from pg_indexes
      where tablename='content_outputs' and indexname like '%constraint_receipt%';"
    ;;
  *) echo "usage: $0 <verify|apply|confirm>" >&2; exit 1 ;;
esac
