#!/usr/bin/env bash
# Apply ONE migration file to a NAMED environment.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written. It replaces the
# per-ticket copies (eng548-apply-migration.sh, eng531-apply-migration.sh, …) that were diverging
# guard-by-guard — the guards are the point, and a guard that lives in six files is six chances to
# ship a weakened one.
#
#   ./scripts/db/apply-migration.sh <migration-file> [verb] [confirm-sql-file]
#
#   verify | apply | confirm                      -> STAGING   (SUPABASE_STAGING_DB_URL, aws-0-)
#   verify-production | apply-production |
#   confirm-production                            -> PRODUCTION (SUPABASE_DB_URL,        aws-1-)
#
# `confirm` runs the optional third argument, a .sql file of read-back probes. Omit it and `confirm`
# says there are none rather than pretending it checked something.
set -euo pipefail

usage() {
  echo "usage: $0 <migration-file> [verify|apply|confirm|verify-production|apply-production|confirm-production] [confirm-sql-file]" >&2
}

MIGRATION="${1:-}"
VERB="${2:-verify}"
CONFIRM_SQL="${3:-}"

if [ -z "$MIGRATION" ]; then usage; exit 1; fi

# Every path below is relative to the repo root, so the script works from anywhere. `cd` before any
# file test, or a run from scripts/ silently reports the migration as missing.
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

if [ ! -f "$MIGRATION" ]; then
  echo "migration file not found: $MIGRATION (looked from $REPO_ROOT)" >&2
  exit 1
fi
if [ -n "$CONFIRM_SQL" ] && [ ! -f "$CONFIRM_SQL" ]; then
  echo "confirm sql file not found: $CONFIRM_SQL (looked from $REPO_ROOT)" >&2
  exit 1
fi

# Production is opt-in by a SEPARATE verb, never a flag on the staging path. `apply` can only ever
# reach staging, so a slip repeats a no-op on a branch rather than writing to live client data.
case "$VERB" in
  verify|apply|confirm)
    VAR=SUPABASE_STAGING_DB_URL; EXPECT_CLUSTER='aws-0-'; LABEL=staging ;;
  verify-production|apply-production|confirm-production)
    VAR=SUPABASE_DB_URL; EXPECT_CLUSTER='aws-1-'; LABEL=PRODUCTION ;;
  *)
    usage; exit 1 ;;
esac

if [ ! -f .env.local ]; then echo ".env.local not found in $REPO_ROOT" >&2; exit 1; fi

# `|| true` on the pipeline: under `set -e` a `grep` that matches nothing exits 1 and the script
# dies HERE, with no output at all — the missing-variable message below would never print, and the
# operator would be told nothing about why their command did nothing.
DSN="$(grep -E "^${VAR}=" .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'' || true)"
if [ -z "$DSN" ]; then
  echo "$VAR is not set in .env.local — cannot reach $LABEL" >&2
  exit 1
fi

# The clusters genuinely differ — staging answers on aws-0, production on aws-1. Refuse outright
# rather than trust that the right variable was read.
case "$DSN" in
  *${EXPECT_CLUSTER}*) : ;;
  *) echo "REFUSING: $VAR does not look like the $LABEL cluster (expected ${EXPECT_CLUSTER})" >&2; exit 1 ;;
esac

HOST="$(echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//')"

# The data discriminator, read BEFORE any write: `feed_idea_cards` is empty on staging and holds
# hundreds of rows on production. Identity is checked against the DATA, not against the variable
# name that was read.
identity() {
  psql "$DSN" -At -c "select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
    || '  client_workspaces=' || (select count(*) from client_workspaces);"
}

case "$VERB" in
  verify|verify-production)
    echo "target: $LABEL @ $HOST"
    echo "migration: $MIGRATION"
    identity
    ;;
  apply|apply-production)
    # Deliberately noisy on production. This writes to a live client database.
    echo "About to apply $MIGRATION to $LABEL @ $HOST"
    identity
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  confirm|confirm-production)
    if [ -z "$CONFIRM_SQL" ]; then
      echo "no confirm sql file given — nothing was checked. Pass one as the third argument." >&2
      exit 1
    fi
    echo "target: $LABEL @ $HOST"
    psql "$DSN" -At -f "$CONFIRM_SQL"
    ;;
esac
