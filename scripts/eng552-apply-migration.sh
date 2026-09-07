#!/usr/bin/env bash
# ENG-552 item 1 — replace the workspace-archive trigger so it spares `publishing`.
#
# The Supabase MCP's apply_migration targets the CONNECTED project, which is production. This script
# exists so the target is named explicitly and verified before anything is written.
#
#   verify   read-only: which cluster, and does the DEPLOYED function already spare `publishing`?
#   apply    run the migration
#   confirm  read the deployed body back, plus the grants CREATE OR REPLACE re-grants
set -euo pipefail

MIGRATION="supabase/migrations/20260907_02_archive_spares_publishing.sql"
FN="client_workspaces_pause_automations_on_archive"

# Production is opt-in by a SEPARATE verb, never a flag on the staging path.
case "${1:-verify}" in
  *-production)
    VAR=SUPABASE_DB_URL; EXPECT_CLUSTER='aws-1-'; LABEL=PRODUCTION ;;
  *)
    VAR=SUPABASE_STAGING_DB_URL; EXPECT_CLUSTER='aws-0-'; LABEL=staging ;;
esac

# `|| true` is load-bearing: `set -euo pipefail` makes a grep that matches nothing kill the script
# before the message below can be printed, so the operator of a PRODUCTION-targeting script would
# get a bare exit 1 and no reason.
DSN="$(grep -E "^${VAR}=" .env.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"'"'"'' || true)"
if [ -z "$DSN" ]; then echo "$VAR not found in .env.local" >&2; exit 1; fi

case "$DSN" in
  *${EXPECT_CLUSTER}*) : ;;
  *) echo "REFUSING: $VAR does not look like the $LABEL cluster (expected ${EXPECT_CLUSTER})" >&2; exit 1 ;;
esac

host() { echo "$DSN" | sed 's/.*@//; s/:[0-9]*\/.*//'; }

identity() {
  echo "target: $LABEL @ $(host)"
  # The data discriminator, plus the one thing this migration changes.
  psql "$DSN" -At -c "select 'feed_idea_cards=' || (select count(*) from feed_idea_cards)
    || '  fn_exists=' || (select count(*) from pg_proc where proname='${FN}')
    || '  already_spares_publishing=' || coalesce((select position('''cancelled'', ''publishing''' in prosrc) > 0
         from pg_proc where proname='${FN}'), false);"
  # ⚠ The probe matches the PREDICATE, not the word. `position('publishing' in prosrc)` answered
  # true for the replacement's own ENG-552 comment block, so a re-run after a partial apply reported
  # the migration as already in place whatever the NOT IN list actually said.
}

confirm() {
  # The predicate itself, read back off the DEPLOYED body rather than the file.
  psql "$DSN" -At -c "select 'spares_publishing=' || (position('''cancelled'', ''publishing''' in prosrc) > 0)
    from pg_proc where proname='${FN}';"
  psql "$DSN" -At -c "select 'security_definer=' || prosecdef || '  config=' || coalesce(array_to_string(proconfig, ','), 'none')
    from pg_proc where proname='${FN}';"
  # CREATE OR REPLACE re-grants on this project, so this is the part that rots.
  psql "$DSN" -At -c "select 'anon=' || has_function_privilege('anon','public.${FN}()','EXECUTE')
    || '  authenticated=' || has_function_privilege('authenticated','public.${FN}()','EXECUTE')
    || '  service_role=' || has_function_privilege('service_role','public.${FN}()','EXECUTE');"
  psql "$DSN" -At -c "select 'triggers=' || count(*) from pg_trigger
    where tgfoid = 'public.${FN}'::regproc and not tgisinternal;"
}

case "${1:-verify}" in
  verify|verify-production) identity ;;
  apply-production)
    echo "About to apply $MIGRATION to $LABEL @ $(host)"
    psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION"
    ;;
  apply) psql "$DSN" -v ON_ERROR_STOP=1 -f "$MIGRATION" ;;
  confirm|confirm-production) confirm ;;
  *) echo "usage: $0 <verify|apply|confirm|verify-production|apply-production|confirm-production>" >&2; exit 1 ;;
esac
