#!/usr/bin/env bash
# ENG-548 — read the constraint receipts a smoke test just produced, from STAGING.
#
# The receipt is stored, not shown on screen, so this is the only way to see the half of the change
# a human tester cannot observe. Read-only; aws-0 guard refuses anything that is not staging.
set -euo pipefail
DSN="$(grep -E '^SUPABASE_STAGING_DB_URL=' .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'')"
case "$DSN" in *aws-0-*) : ;; *) echo "REFUSING: not the staging cluster" >&2; exit 1 ;; esac

psql "$DSN" -x -c "
select co.created_at,
       w.name                                        as workspace,
       co.constraint_receipt ->> 'ok'                as all_arrived,
       co.constraint_receipt -> 'missing'            as missing,
       co.constraint_receipt -> 'overridden'         as overridden,
       (select string_agg(a ->> 'what' || '=' || (a ->> 'status'), '  ')
          from jsonb_array_elements(co.constraint_receipt -> 'arrivals') a) as arrivals,
       (select a ->> 'detail'
          from jsonb_array_elements(co.constraint_receipt -> 'arrivals') a
         where a ->> 'what' = 'article_length')      as length_detail
  from content_outputs co
  join client_workspaces w on w.id = co.client_workspace_id
 where co.constraint_receipt is not null
 order by co.created_at desc
 limit 5;"
