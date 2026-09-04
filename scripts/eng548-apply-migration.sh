#!/usr/bin/env bash
# ENG-548 — apply the constraint-receipt migration, to a NAMED environment.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written.
#
#   verify   read-only identity check: is this staging?
#   apply    run the migration
#   confirm  read back the column
set -euo pipefail

MIGRATION="supabase/migrations/20260904_01_constraint_receipt.sql"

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
    psql "$DSN" -At -c "select 'rows=' || (select count(*) from content_outputs)
      || '  feed_idea_cards=' || (select count(*) from feed_idea_cards)
      || '  constraint_receipt_exists=' || (select count(*) from information_schema.columns
           where table_name='content_outputs' and column_name='constraint_receipt');"
    ;;
  apply-production)
    # Deliberately noisy. This writes to a live client database.
    echo "About to apply $MIGRATION to $LABEL @ $(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm-production)
    psql "$DSN" -At -c "select column_name || ' ' || data_type from information_schema.columns
      where table_name='content_outputs' and column_name='constraint_receipt';"
    psql "$DSN" -At -c "select indexname from pg_indexes
      where tablename='content_outputs' and indexname like '%constraint_receipt%';"
    ;;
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
